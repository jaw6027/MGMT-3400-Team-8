import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { createApp } from "../server.js";

const { app, db } = createApp(":memory:");
const server = app.listen(0);
await new Promise((r) => server.once("listening", r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.setDefaultTimeout(10000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const day = (n) =>
  new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
async function login(role) {
  await page.locator("#account-button").click();
  await page.getByRole("button", { name: "Try as " + role }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();
}
async function close() {
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page.locator("#modal").waitFor({ state: "hidden" });
}
try {
  await page.goto(base);
  await login("owner");
  await page.locator("#list-button").click();
  await page.getByLabel("Item name").fill("Pilot camera slider");
  await page.getByLabel("Daily price ($)").fill("18");
  await page.getByLabel("Neighborhood or ZIP").fill("North campus");
  await page
    .getByLabel("Description & pickup details")
    .fill("Includes case and mounting plate. Collect during daylight.");
  await page
    .getByLabel("Equipment care and safety notes (optional)")
    .fill("Return dry and store the mount in its case.");
  await page.getByLabel("Available from", { exact: true }).fill(day(2));
  await page.getByLabel("Available until", { exact: true }).fill(day(10));
  await page.locator("#photo-file").setInputFiles({
    name: "equipment.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7ioAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await page.waitForFunction(() =>
    document.querySelector("#photo-preview").src.startsWith("data:image/png"),
  );
  await page.getByRole("button", { name: "Publish listing →" }).click();
  await page.getByRole("button", { name: /Pilot camera slider/ }).click();
  await page
    .getByRole("button", { name: "Edit listing", exact: true })
    .waitFor();
  const legacyLink = page.url();
  assert.match(legacyLink, /#listing\/\d+$/);
  await page.getByRole("button", { name: "Copy listing link" }).click();
  const link = await page.getByLabel("Public listing link").inputValue();
  assert.match(link, /\/listings\/\d+$/);
  assert.equal(
    await page
      .locator(".detail-art img")
      .evaluate((img) => img.complete && img.naturalWidth === 1),
    true,
  );
  await page.getByRole("button", { name: "Edit listing", exact: true }).click();
  await page.getByLabel("Item name").fill("Pilot project kit");
  await page.getByLabel("Daily price ($)").fill("22");
  await page.getByLabel("Pause new rental requests").check();
  await page.getByRole("button", { name: "Save changes →" }).click();
  await page
    .getByRole("heading", { name: "Your listings", exact: true })
    .waitFor();
  await page.getByRole("button", { name: /Pilot project kit/ }).click();
  await page
    .getByRole("button", { name: "Edit listing", exact: true })
    .waitFor();
  await page.reload();
  await page
    .getByText("Paused · not accepting requests", { exact: true })
    .waitFor();
  await page.getByRole("button", { name: "Edit listing", exact: true }).click();
  await page.getByLabel("Pause new rental requests").uncheck();
  await page.getByRole("button", { name: "Save changes →" }).click();
  await page
    .getByRole("heading", { name: "Your listings", exact: true })
    .waitFor();
  const sharedContext = await browser.newContext();
  try {
    const shared = await sharedContext.newPage();
    await shared.goto(link);
    await shared
      .getByRole("heading", {
        name: "Pilot project kit",
        exact: true,
        level: 2,
      })
      .waitFor();
    await expect(shared.locator(".detail-price strong")).toHaveText("$22.00");
    await expect(
      shared.getByText("Return dry and store the mount in its case.", {
        exact: true,
      }),
    ).toBeVisible();
    await shared
      .getByText(`From ${day(2)} · through ${day(10)}`, { exact: true })
      .waitFor();
    await shared.waitForFunction(() => {
      const img = document.querySelector(".detail-art img");
      return img?.complete && img.naturalWidth === 1;
    });
    await shared
      .getByRole("button", { name: "Sign in to request →" })
      .waitFor();
    await shared.reload();
    await shared
      .getByRole("heading", {
        name: "Pilot project kit",
        exact: true,
        level: 2,
      })
      .waitFor();
    await shared.goto(legacyLink);
    await shared
      .getByRole("heading", {
        name: "Pilot project kit",
        exact: true,
        level: 2,
      })
      .waitFor();
  } finally {
    await sharedContext.close();
  }
  await page.locator("#account-button").click();
  await page.goto(base + "/#browse");
  await page
    .getByRole("textbox", { name: "Search equipment" })
    .fill("Pilot project");
  await page.getByRole("textbox", { name: "Neighborhood / ZIP" }).fill("North");
  await page.getByRole("button", { name: "Search →", exact: true }).click();
  await page.getByText("1 item to explore", { exact: true }).waitFor();
  await page.getByLabel("Max $ / day").fill("20");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await page.getByText("No equipment found.", { exact: true }).waitFor();
  await page.getByLabel("Max $ / day").fill("25");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await page.getByRole("button", { name: /Pilot project kit/ }).waitFor();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await page.getByLabel("Sort by").selectOption("price_asc");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await page.getByRole("button", { name: /Pilot project kit/ }).waitFor();
  await page.getByRole("button", { name: /Pilot project kit/ }).click();
  await page
    .getByRole("heading", { name: "Pilot project kit", level: 2, exact: true })
    .waitFor();
  await close();
  assert.equal(
    await page.getByRole("textbox", { name: "Search equipment" }).inputValue(),
    "Pilot project",
  );
  assert.equal(
    await page
      .getByRole("textbox", { name: "Neighborhood / ZIP" })
      .inputValue(),
    "North",
  );
  await page.goto(link);
  await page
    .getByRole("heading", { name: "Pilot project kit", exact: true, level: 2 })
    .waitFor();
  await page.getByLabel("Pickup date", { exact: true }).last().fill(day(3));
  await page.getByLabel("Return date", { exact: true }).last().fill(day(4));
  await page
    .getByLabel("Message to owner")
    .fill("Please keep my dates after login.");
  await page.getByRole("button", { name: "Sign in to request →" }).click();
  await page.getByRole("button", { name: "Try as renter" }).click();
  await page.getByRole("button", { name: "Request to rent →" }).waitFor();
  assert.equal(
    await page.getByLabel("Message to owner").inputValue(),
    "Please keep my dates after login.",
  );
  await page.getByRole("button", { name: "Request to rent →" }).click();
  await page
    .getByRole("heading", { name: "Your rental requests", exact: true })
    .waitFor();
  await page
    .locator(".request blockquote")
    .filter({ hasText: "Please keep my dates after login." })
    .waitFor();
  await page.locator("#account-button").click();
  await login("owner");
  const request = page
    .locator(".request")
    .filter({ hasText: "Please keep my dates after login." });
  await request.getByRole("button", { name: "Decline", exact: true }).click();
  await request.locator(".status-declined").waitFor();
  await page.getByRole("button", { name: /Pilot project kit/ }).click();
  await page.getByRole("button", { name: "Edit listing", exact: true }).click();
  await page
    .getByLabel("Use category illustration instead of uploaded photo")
    .check();
  await page.getByRole("button", { name: "Save changes →" }).click();
  await page.getByRole("button", { name: /Pilot project kit/ }).click();
  await page
    .getByRole("button", { name: "Remove listing", exact: true })
    .waitFor();
  assert.match(
    await page.locator(".detail-art img").getAttribute("src"),
    /\/images\//,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await page
      .locator("#modal")
      .evaluate((el) => el.scrollWidth > el.clientWidth),
    false,
  );
  await page.screenshot({
    path: "/workspace/artifacts/neighborrent-owner-detail.png",
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Remove listing", exact: true })
    .click();
  await page.getByRole("button", { name: "Keep listing", exact: true }).click();
  await page
    .getByRole("button", { name: "Remove listing", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Confirm removal", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Your listings", exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: /Pilot project kit/ })
    .waitFor({ state: "hidden" });
  assert.equal(
    await page.getByRole("button", { name: /Pilot project kit/ }).count(),
    0,
  );
  await page.goto(link);
  await page
    .getByText("This listing is no longer available.", { exact: true })
    .waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Owner browser flow passed: photo upload, editing, availability, pause/resume, separate-browser canonical and legacy links, filters, login draft recovery, decline, photo removal, mobile dialog, and safe listing removal.",
  );
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
  db.close();
}
