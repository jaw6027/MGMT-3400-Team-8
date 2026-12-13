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
const server = createServer((req, res) => {
  const contentType = { "Content-Type": "text/html; charset=utf-8" };
  if (req.url === "/demo.html") res.writeHead(200, contentType).end(output);
  else if (req.url === "/forms-disabled.html") {
    res.writeHead(200, {
      ...contentType,
      "Content-Security-Policy": "sandbox allow-scripts allow-same-origin",
    }).end(output);
  } else res.writeHead(404).end();
});
const startServer = async () => {
  if (!server.listening) {
    await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  }
  return `http://127.0.0.1:${server.address().port}`;
};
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
const rejectWrites = (page) => page.evaluate(() => {
  window.testOriginalSetItem = Storage.prototype.setItem;
  Storage.prototype.setItem = () => { throw new DOMException("Quota exceeded", "QuotaExceededError"); };
});
const allowWrites = (page) => page.evaluate(() => {
  Storage.prototype.setItem = window.testOriginalSetItem;
  delete window.testOriginalSetItem;
});

try {
  context = await open();
  let page = context.pages()[0];
  try {
    await page.goto(origin);
    console.log("Opened generated HTML directly via file://.");
  } catch (error) {
    if (!error.message.includes("ERR_BLOCKED_BY_ADMINISTRATOR")) throw error;
    console.log("Managed Chromium blocks file://. Testing the exact HTML bytes over loopback with external requests blocked.");
    origin = (await startServer()) + "/demo.html";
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
  const location = page.getByLabel("Location", { exact: true });
  const reset = () => page.getByRole("button", { name: "Reset" }).click();
  await query.fill("chairs");
  await max.fill("10");
  await expect.poll(cardIds).toEqual([12]);
  await max.fill("25");
  await expect.poll(cardIds).toEqual([13, 12]);
  await location.fill("Central Bakersfield");
  await expect.poll(cardIds).toEqual([13]);
  await reset();
  await query.fill("lights");
  await expect.poll(cardIds).toEqual([19]);
  await query.fill("Event Decorations");
  await expect.poll(cardIds).toEqual([18, 17, 16, 15]);
  await reset();
  await location.fill("Seven Oaks, CA");
  await sort.selectOption("price_asc");
  await expect.poll(cardIds).toEqual([12, 18, 4, 19, 14]);
  await reset();
  await location.fill("Los Angeles, California");
  await expect.poll(cardIds).toEqual(list(newest).filter((id) => catalog[id - 1].city === "Los Angeles"));
  await location.fill("Echo Park, Los Angeles, CA");
  await expect.poll(cardIds).toEqual([20]);
  await query.fill("Los Angeles projector");
  await expect.poll(cardIds).toEqual([20]);
  await location.fill("Bakersfield, California");
  await expect(page.getByRole("heading", { name: "No equipment matches your filters." })).toBeVisible();
  await query.fill("");
  await expect.poll(cardIds).toEqual(list(newest).filter((id) => catalog[id - 1].city === "Bakersfield"));
  await location.fill("Kern County, California");
  await expect.poll(cardIds).toEqual(list(newest).filter((id) => catalog[id - 1].county === "Kern"));
  await location.fill("93311");
  await expect.poll(cardIds).toEqual([19, 18, 14, 12, 4]);
  await location.fill("California");
  await expect(cards).toHaveCount(20);
  await location.fill("Ten Sle");
  await expect(page.locator('#location-suggestions option[value="Ten Sleep, WY"]')).toHaveCount(1);
  for (const query of ["San Diego, California", "New York, New York", "Houston, Texas", "Miami, Florida",
    "Ten Sleep, Wyoming", "90210", "00501", "Alaska", "Orleans Parish, Louisiana"]) {
    await location.fill(query);
    await expect(page.locator("#location-feedback")).toContainText("Location found:");
    await expect(page.getByRole("heading", { name: "No demo listings in this location." })).toBeVisible();
    await expect(cards).toHaveCount(0);
  }
  await location.fill("99999");
  await expect(page.getByRole("heading", { name: "Location not found in the offline directory." })).toBeVisible();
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
  await expect(dialog.getByRole("status")).toHaveText("Rental request saved. Order NR-DEMO-0001.");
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
  const calculator = dialog.locator("#calculator-result");
  await expect(calculator).toContainText("$70.00");
  await expect(calculator.locator("dd").last()).toHaveText("$104.56");
  await dialog.getByLabel("Quantity").fill("2");
  await dialog.getByLabel("Return date").fill(day(2));
  await dialog.getByLabel("Late days to estimate").fill("2");
  await expect(calculator.locator("dd").last()).toHaveText("$288.69");
  await expect(calculator.locator("p").filter({ hasText: "Potential late fee:" })).toContainText("$210.00 for 2 late days");
  await expect(calculator.locator("dl > div > dt")).toHaveCount(5);
  await expect(calculator.locator("dl > div > dd")).toHaveText(["$210.00", "$10.50", "$18.19", "$50.00", "$288.69"]);
  assert.equal(await calculator.evaluate((element) =>
    [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim())), false);
  await close();
  // Prepare a cart with a single-instance tool and a set with multiple units.
  await page.getByRole("button", { name: "Add Outdoor café string light kit to cart" }).click();
  await page.getByRole("button", { name: "Add Padded outdoor folding chair to cart" }).click();
  await page.getByRole("button", { name: "Add Electric pressure washer to cart" }).click();
  await page.getByRole("button", { name: "Add Padded outdoor folding chair to cart" }).click();
  await expect(page.locator("#cart-count")).toHaveText("3");
  await page.getByRole("button", { name: /Cart 3/ }).click();
  const urlBeforeCheckout = page.url();
  await rejectWrites(page);
  await dialog.getByRole("button", { name: "Proceed to checkout" }).click();
  const draftCheckout = page.locator("#checkout-page");
  await expect(draftCheckout.getByRole("heading", { name: "Review rental request" })).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(draftCheckout.getByRole("heading", { name: "Review rental request" })).toBeFocused();
  await expect(draftCheckout.getByRole("heading", { name: "Review rental request" })).toBeInViewport();
  assert.equal(page.url(), urlBeforeCheckout);
  await allowWrites(page);
  await expect(draftCheckout.locator("[data-cart-line]")).toHaveCount(3);
  await draftCheckout.getByRole("button", { name: "Place rental request" }).click();
  await expect(draftCheckout.getByRole("alert")).toContainText("Choose valid pickup");
  const firstDraft = draftCheckout.getByRole("group", { name: "Outdoor café string light kit" });
  await firstDraft.getByLabel("Pickup date").fill(day(4));
  await firstDraft.getByLabel("Return date").fill(day(5));
  await expect(firstDraft.locator(".cart-price")).toContainText("$44.00 total");
  await draftCheckout.getByRole("button", { name: "Back to cart" }).click();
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
  await draftCheckout.getByRole("button", { name: "Place rental request" }).click();
  await expect(draftCheckout.getByRole("alert")).toContainText("overlap");
  await draftCheckout.getByRole("button", { name: "Back to cart" }).click();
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
  await close();
  await page.getByRole("button", { name: "Add Portable 1080p projector to cart" }).click();
  await page.getByRole("button", { name: /Cart 4/ }).click();
  const projector = dialog.getByRole("group", { name: "Portable 1080p projector" });
  await projector.getByLabel("Pickup date").fill(day(6));
  // Some browser date pickers commit on submission without an input event.
  await projector.getByLabel("Return date").evaluate((input, date) => { input.value = date; }, day(6));
  await dialog.getByRole("button", { name: "Proceed to checkout" }).click();
  const checkout = page.locator("#checkout-page");
  await expect(checkout.getByRole("heading", { name: "Review rental request" })).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(checkout.getByText(/Qty 1 · 2 days × \$22.00 = \$44.00 total/)).toBeVisible();
  await expect(checkout.getByText(/Qty 2 · 1 day × \$8.00 × 2 units or sets = \$16.00 total/)).toBeVisible();
  await expect(checkout.locator("dl > div > dt")).toHaveText([
    "Equipment subtotal", "Demo service fee (5%)", "Demo sales tax (8.25%)",
    "Refundable security deposit", "Estimated total",
  ]);
  await expect(checkout.locator("dl > div > dd")).toHaveText(["$98.00", "$4.90", "$8.49", "$25.00", "$136.39"]);
  await expect(checkout.locator("p").filter({ hasText: "Potential late fee:" })).toContainText("$114.00 for 1 late day");
  await expect(checkout.getByRole("radio")).toHaveCount(4);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await checkout.getByRole("button", { name: "Place rental request" }).click();
  await expect(checkout).toBeVisible();
  await checkout.getByRole("button", { name: "Back to cart" }).click();
  await expect(projector.getByLabel("Return date")).toHaveValue(day(6));
  await dialog.getByRole("button", { name: "Proceed to checkout" }).click();
  await checkout.getByRole("radio", { name: "Credit or debit card" }).check();
  await rejectWrites(page);
  await checkout.getByRole("button", { name: "Place rental request" }).click();
  await expect(checkout.getByRole("alert")).toContainText("The request was not saved.");
  await expect(page.locator("#cart-count")).toHaveText("4");
  await expect(dialog).toBeHidden();
  await allowWrites(page);
  await checkout.getByRole("button", { name: "Place rental request" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Rental request saved. Order NR-DEMO-0002.");
  await expect(dialog.getByText("Request total $136.39 · Submitted")).toBeVisible();
  await expect(dialog.locator("details[open] p").filter({ hasText: "Simulated payment method: Credit or debit card" })).toBeVisible();
  await expect(dialog.locator(".request-items li")).toHaveCount(3);
  await expect(page.locator("#cart-count")).toHaveText("0");
  await page.reload();
  await page.getByRole("button", { name: "My demo rentals" }).click();
  await expect(dialog.getByText("Order NR-DEMO-0002 · Submitted")).toBeVisible();
  await expect(dialog.getByText("Request total $136.39 · Submitted")).toBeVisible();
  await dialog.getByText("Payment and price breakdown", { exact: true }).click();
  await expect(dialog.locator("dl > div > dd").last()).toHaveText("$136.39");
  await close();

  for (const [index, method] of ["Apple Pay", "Google Pay", "PayPal"].entries()) {
    await page.getByRole("button", { name: "Add Portable 1080p projector to cart" }).click();
    await page.getByRole("button", { name: /Cart 1/ }).click();
    await projector.getByLabel("Pickup date").fill(day(7 + index));
    await projector.getByLabel("Return date").fill(day(7 + index));
    await dialog.getByRole("button", { name: "Proceed to checkout" }).click();
    await checkout.getByRole("radio", { name: method }).check();
    await checkout.getByRole("button", { name: "Place rental request" }).click();
    await expect(dialog.getByRole("status")).toHaveText(`Rental request saved. Order NR-DEMO-000${index + 3}.`);
    await expect(dialog.locator("details[open] p").filter({ hasText: `Simulated payment method: ${method}. No charge was made.` })).toBeVisible();
    await close();
  }
  await page.getByRole("button", { name: /Cart 0/ }).click();
  await expect(dialog.getByText(/Your cart is empty/)).toBeVisible();
  await close();
  await page.getByRole("button", { name: "Fee calculator" }).click();
  await expect(dialog.locator("#calculator-result dd").last()).toHaveText("$104.56");
  assert.equal(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth), true);

  assert.deepEqual([...new Set(requests)], [origin]);
  assert.deepEqual(errors, []);
  const restrictedUrl = (await startServer()) + "/forms-disabled.html";
  const restrictedErrors = [];
  async function openRestricted(context) {
    const restricted = await context.newPage();
    restricted.on("pageerror", (error) => restrictedErrors.push(error.message));
    restricted.on("console", (message) => {
      if (message.type() === "error") restrictedErrors.push(message.text());
    });
    await restricted.route("**/*", (route) =>
      route.request().url() === restrictedUrl ? route.continue() : route.abort());
    await restricted.goto(restrictedUrl);
    return restricted;
  }
  let restricted = await openRestricted(context);
  await restricted.getByRole("button", { name: "Add Portable 1080p projector to cart" }).click();
  await restricted.getByRole("button", { name: "Add Padded outdoor folding chair to cart" }).click();
  await restricted.getByRole("button", { name: /Cart 2/ }).click();
  await restricted.getByRole("button", { name: "Proceed to checkout" }).click();
  const restrictedCheckout = restricted.locator("#checkout-page");
  const place = restrictedCheckout.getByRole("button", { name: "Place rental request" });
  await expect(restrictedCheckout.getByRole("heading", { name: "Review rental request" })).toBeVisible();
  await expect(restricted.getByRole("dialog")).toBeHidden();
  const projectorDates = restrictedCheckout.getByRole("group", { name: "Portable 1080p projector" });
  const chairDates = restrictedCheckout.getByRole("group", { name: "Padded outdoor folding chair" });
  await expect(projectorDates.getByLabel("Pickup date")).toHaveValue("");
  await expect(projectorDates.getByLabel("Return date")).toBeEditable();
  await place.click();
  await expect(restrictedCheckout.getByRole("alert")).toContainText("Choose valid pickup and return dates");
  await projectorDates.getByLabel("Pickup date").fill(day(11));
  await projectorDates.getByLabel("Return date").fill(day(11));
  await chairDates.getByLabel("Pickup date").fill(day(11));
  await chairDates.getByLabel("Return date").fill(day(12));
  await chairDates.getByLabel("Quantity").selectOption("2");
  await place.click();
  await expect(restrictedCheckout.getByRole("alert")).toHaveText("Choose a simulated payment method.");
  await restrictedCheckout.getByRole("radio", { name: "PayPal" }).check();
  await place.click();
  const confirmation = restricted.getByRole("dialog");
  const status = confirmation.getByRole("status");
  await expect(status).toHaveText(/Rental request saved\. Order NR-DEMO-\d+\./);
  const order = (await status.textContent()).match(/NR-DEMO-\d+/)[0];
  const receipt = confirmation.locator(".demo-rental-list > li").filter({ hasText: order });
  await expect(receipt.locator(".request-items > li")).toHaveText([
    new RegExp(`Portable 1080p projector.*${day(11)} to ${day(11)}.*Qty 1`, "s"),
    new RegExp(`Padded outdoor folding chair.*${day(11)} to ${day(12)}.*Qty 2`, "s"),
  ]);
  await expect(receipt.locator("details[open]")).toContainText("Simulated payment method: PayPal");
  await expect(receipt.locator("dt")).toHaveText([
    "Equipment subtotal", "Demo service fee (5%)", "Demo sales tax (8.25%)",
    "Refundable security deposit", "Demo request total",
  ]);
  await expect(receipt.locator("dd")).toHaveText(["$70.00", "$3.50", "$6.06", "$25.00", "$104.56"]);
  await expect(restricted.locator("#cart-count")).toHaveText("0");
  await restricted.reload();
  await restricted.getByRole("button", { name: "My demo rentals" }).click();
  await expect(receipt.locator(".demo-order-number")).toContainText(order);
  await expect(restricted.locator("#cart-count")).toHaveText("0");
  await context.close();
  context = await open();
  restricted = await openRestricted(context);
  await restricted.getByRole("button", { name: "My demo rentals" }).click();
  await expect(restricted.getByText(`Order ${order} · Submitted`, { exact: true })).toBeVisible();
  await expect(restricted.locator("#cart-count")).toHaveText("0");
  assert.deepEqual(restrictedErrors, []);
  await restricted.close();
  console.log("Checkout and Place Rental Request worked with browser form submission disabled. The saved receipt survived reload and browser restart.");
  console.log("Standalone Chromium passed: 20 listings and images; combined neighborhood, price, keyword and sort filters; validated requests and reviews; persistent cart, nationwide city, county and ZIP search, itemized fees, four simulated payment methods, saved order numbers and mobile checkout.");
} finally {
  await context?.close();
  if (server.listening) await new Promise((done) => server.close(done));
  await rm(temporary, { recursive: true, force: true });
}
