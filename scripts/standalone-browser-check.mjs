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
const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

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
  assert.deepEqual([...new Set(requests)], [origin]);
  assert.deepEqual(errors, []);
  console.log("Standalone Chromium passed: 20 listings and images; combined filters and all sorts; validated, deduplicated requests; calculator, persistent requests and reviews, and mobile layout.");
} finally {
  await context?.close();
  if (server.listening) await new Promise((done) => server.close(done));
  await rm(temporary, { recursive: true, force: true });
}
