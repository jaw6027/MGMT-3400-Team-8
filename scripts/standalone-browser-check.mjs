import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import catalog from "../docs/catalog.json" with { type: "json" };

const temporary = await mkdtemp(join(tmpdir(), "neighborrent-standalone-"));
const file = process.argv[2]
  ? resolve(process.argv[2])
  : join(temporary, "NeighborRent-Interactive-Demo.html");
if (!process.argv[2]) execFileSync(process.execPath, ["scripts/build-standalone-demo.mjs", file]);
const output = await readFile(file);
const server = createServer((req, res) => req.url === "/demo.html"
  ? res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(output)
  : res.writeHead(404).end());
const profile = join(temporary, "chrome");
const open = () => chromium.launchPersistentContext(profile, {
  executablePath: "/usr/bin/chromium",
  headless: true,
  viewport: { width: 1280, height: 900 },
});
let context;
let origin = pathToFileURL(file).href;
const errors = [];
const requests = [];
function watch(page) {
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (entry) => {
    if (entry.type() === "error") errors.push(entry.text());
  });
  page.on("request", (request) => requests.push(request.url()));
}
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const tomorrow = day(1);

try {
  context = await open();
  let page = context.pages()[0];
  try {
    await page.goto(origin);
    console.log("Opened generated HTML directly via file://.");
  } catch (error) {
    if (!error.message.includes("ERR_BLOCKED_BY_ADMINISTRATOR")) throw error;
    console.log("Managed Chromium blocks file://. Testing the exact HTML bytes over loopback with external requests blocked.");
    await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    origin = `http://127.0.0.1:${server.address().port}/demo.html`;
  }
  async function prepare(page) {
    watch(page);
    await page.route("**/*", (route) =>
      route.request().url() === origin ? route.continue() : route.abort());
    await page.goto(origin);
  }
  await prepare(page);
  const cards = page.locator(".item-card");
  const cardIds = () => cards.evaluateAll((nodes) =>
    nodes.map((node) => Number(node.hash.split("/")[1])));
  const list = (compare) => [...catalog].sort(compare).map(({ id }) => id);
  const newest = (a, b) => b.id - a.id;
  const sort = page.getByLabel("Sort by");
  let dialog = page.getByRole("dialog");
  const close = () => page.getByRole("button", { name: "Close dialog" }).click();
  await expect(cards).toHaveCount(20);
  await expect(page.locator("#categories button")).toHaveCount(5);
  await expect.poll(cardIds).toEqual(list(newest));
  for (const [value, compare] of [
    ["price_asc", (a, b) => a.price - b.price || newest(a, b)],
    ["price_desc", (a, b) => b.price - a.price || newest(a, b)],
    ["oldest", (a, b) => a.id - b.id],
    ["newest", newest],
  ]) {
    await sort.selectOption(value);
    await expect(sort).toHaveValue(value);
    await expect.poll(cardIds).toEqual(list(compare));
  }
  for (const category of new Set(catalog.map((item) => item.category))) {
    await page.locator("#categories").getByRole("button", { name: new RegExp(category) }).click();
    await expect.poll(cardIds).toEqual(list(newest).filter((id) => catalog[id - 1].category === category));
  }
  await page.locator("#categories").getByRole("button", { name: "All equipment" }).click();
  await page.getByRole("combobox", { name: "Project" }).selectOption({ label: "Hang shelves or build furniture" });
  await expect.poll(cardIds).toEqual([3]);
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(cards).toHaveCount(20);
  await page.locator("#categories").getByRole("button", { name: /Tables and Seating/ }).click();
  await page.getByRole("textbox", { name: "Search equipment" }).fill("folding");
  await page.getByRole("button", { name: "Search →" }).click();
  await sort.selectOption("price_asc");
  await expect.poll(cardIds).toEqual([12, 13, 4, 14]);
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(cards).toHaveCount(20);
  const query = page.getByRole("textbox", { name: "Search equipment" });
  const max = page.getByLabel("Max $ / day");
  const area = page.getByLabel("Neighborhood");
  const reset = () => page.getByRole("button", { name: "Reset" }).click();
  await query.fill("chairs");
  await max.fill("10");
  await expect.poll(cardIds).toEqual([12]);
  await max.fill("25");
  await expect.poll(cardIds).toEqual([13, 12]);
  await area.selectOption("Bakersfield");
  await expect.poll(cardIds).toEqual([13]);
  await reset();
  await query.fill("lights");
  await expect.poll(cardIds).toEqual([19]);
  await query.fill("Event Decorations");
  await expect.poll(cardIds).toEqual([18, 17, 16, 15]);
  await reset();
  await area.selectOption("Seven Oaks");
  await sort.selectOption("price_asc");
  await expect.poll(cardIds).toEqual([12, 18, 4, 19, 14]);
  await reset();
  await max.fill("25");
  await expect.poll(cardIds).toEqual(list(newest).filter((id) => catalog[id - 1].price <= 2500));
  await reset();
  await expect(cards).toHaveCount(20);
  await expect(page.getByRole("button", { name: /^Add .+ to cart$/ })).toHaveCount(20);
  await expect(page.locator("#catalog-form input[type=date]")).toHaveCount(0);
  await expect(page.locator(".item-card .equipment-rating")).toHaveCount(20);
  for (const item of catalog) {
    await page.locator(`.item-card[href="#listing/${item.id}"]`).click();
    await expect(dialog.getByRole("heading", { name: item.title, exact: true })).toBeVisible();
    await expect(dialog.getByText(item.sampleReview.body, { exact: true })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Availability" })).toBeVisible();
    await expect.poll(() => dialog.locator("img").evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
    await close();
  }
  const drill = () => page.locator('.item-card[href="#listing/3"]').click();
  await drill();
  await dialog.getByRole("button", { name: "Save demo request" }).click();
  await expect(dialog.getByRole("heading", { name: "Cordless drill kit" })).toBeVisible();
  const dates = async () => {
    await dialog.getByLabel("Pickup date").fill(tomorrow);
    await dialog.getByLabel("Return date").fill(tomorrow);
  };
  await dates();
  await expect(dialog.locator("#estimate")).toContainText("$12.00 total");
  await dialog.getByRole("button", { name: "Save demo request" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Demo rental request submitted and saved.");
  await expect(dialog.getByText(/\$12.00 · Submitted/)).toBeVisible();
  await dialog.getByRole("link", {name:"View listing and review"}).click();
  await dates();
  await dialog.getByRole("button", { name: "Save demo request" }).click();
  await expect(dialog.locator("#booking-form [role=alert]")).toContainText("already submitted");
  await dialog.getByLabel("Star rating").selectOption("3");
  await dialog.getByLabel("Written review").fill("The drill worked well; one battery needed charging.");
  await dialog.getByRole("button", { name: "Save practice review" }).click();
  await expect(dialog.locator(".equipment-rating")).toContainText("4.0 / 5 · 2 demo reviews");
  await expect(dialog.locator("#equipment-reviews li").first()).toContainText("Browser practice review");
  await expect(dialog.getByRole("button", { name: "Save practice review" })).toHaveCount(0);
  await page.reload();
  await expect(dialog.getByText("The drill worked well; one battery needed charging.")).toBeVisible();
  await close();
  await page.getByRole("button", { name: "Fee calculator" }).click();
  await expect(dialog.locator("#calculator-result")).toContainText("$70.00");
  await close();
  // Prepare a cart with a single-instance tool and a set with multiple units.
  await page.getByRole("button", { name: "Add Outdoor café string light kit to cart" }).click();
  await page.getByRole("button", { name: "Add Padded outdoor folding chair to cart" }).click();
  await page.getByRole("button", { name: "Add Electric pressure washer to cart" }).click();
  await page.getByRole("button", { name: "Add Padded outdoor folding chair to cart" }).click();
  await expect(page.locator("#cart-count")).toHaveText("3");
  await page.getByRole("button", { name: /Cart 3/ }).click();
  await dialog.getByRole("button", { name: "Proceed to checkout" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Choose valid pickup");
  const light = dialog.getByRole("group", { name: "Outdoor café string light kit" });
  await light.getByLabel("Pickup date").fill(day(4));
  await light.getByLabel("Return date").fill(day(5));
  const chair = dialog.getByRole("group", { name: "Padded outdoor folding chair" });
  await chair.getByLabel("Quantity").selectOption("2");
  await chair.getByLabel("Pickup date").fill(day(6));
  await chair.getByLabel("Return date").fill(day(6));
  const washer = dialog.getByRole("group", { name: "Electric pressure washer" });
  await washer.getByLabel("Pickup date").fill(day(2));
  await washer.getByLabel("Return date").fill(day(3));
  await expect(washer.locator(".cart-price")).toContainText("overlap");
  await expect(washer.getByLabel("Quantity")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Proceed to checkout" }).click();
  await expect(dialog.getByRole("alert")).toContainText("overlap");
  await washer.getByRole("button", { name: "Remove item" }).click();
  await expect(dialog.locator("#cart-total")).toHaveText("Combined rental total: $60.00");
  await expect(page.locator("#cart-count")).toHaveText("3");
  await close();
  await page.reload();
  await expect(page.locator("#cart-count")).toHaveText("3");
  await context.close();
  context = await open();
  page = context.pages()[0];
  await page.setViewportSize({ width: 360, height: 800 });
  await prepare(page);
  dialog = page.getByRole("dialog");
  await expect(page.locator(".item-card")).toHaveCount(20);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.getByRole("button", { name: "My demo rentals" }).click();
  await expect(dialog.getByText(/\$12.00 · Submitted/)).toBeVisible();
  await dialog.getByRole("link", { name: "View listing and review" }).click();
  await expect(dialog.getByText("The drill worked well; one battery needed charging.")).toBeVisible();
  await close();
  await page.getByRole("button", { name: "My demo rentals" }).click();
  await dialog.getByRole("button", { name: "Remove demo request" }).click();
  await expect(dialog.getByText("No demo requests yet.", { exact: false })).toBeVisible();
  await close();
  await page.getByRole("button", { name: /Cart 3/ }).click();
  await expect(dialog.getByRole("group", { name: "Padded outdoor folding chair" }).getByLabel("Quantity")).toHaveValue("2");
  await expect(dialog.getByRole("group", { name: "Outdoor café string light kit" }).getByLabel("Return date")).toHaveValue(day(5));
  await expect(dialog.locator("#cart-total")).toHaveText("Combined rental total: $60.00");
  await dialog.getByRole("button", { name: "Proceed to checkout" }).click();
  await expect(dialog.getByText("2 days × $22.00 = $44.00 total", { exact: false })).toBeVisible();
  await expect(dialog.getByText("$8.00 × 2 units or sets = $16.00 total", { exact: false })).toBeVisible();
  await dialog.getByRole("button", { name: "Submit combined request" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Combined demo rental request submitted and saved.");
  await expect(dialog.getByText("Request total $60.00 · Submitted")).toBeVisible();
  await expect(dialog.locator(".request-items li")).toHaveCount(2);
  await expect(page.locator("#cart-count")).toHaveText("0");
  await page.reload();
  await page.getByRole("button", { name: "My demo rentals" }).click();
  await expect(dialog.getByText("Request total $60.00 · Submitted")).toBeVisible();
  await expect(dialog.locator(".request-items li")).toHaveCount(2);
  await expect(dialog.getByRole("button", { name: "Remove demo request" })).toHaveCount(1);
  await close();
  await page.getByRole("button", { name: /Cart 0/ }).click();
  await expect(dialog.getByText(/Your cart is empty/)).toBeVisible();

  assert.deepEqual([...new Set(requests)], [origin]);
  assert.deepEqual(errors, []);
  console.log("Standalone Chromium passed: 20 listings and images; combined neighborhood, price, keyword and sort filters; validated requests and reviews; persistent cart, quantities, dates, totals, combined checkout, and mobile layout.");
} finally {
  await context?.close();
  if (server.listening) await new Promise((done) => server.close(done));
  await rm(temporary, { recursive: true, force: true });
}
