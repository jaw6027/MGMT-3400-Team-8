import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { createApp } from "../server.js";

const { app, db } = createApp(":memory:");
const server = app.listen(0);
await new Promise((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox"],
});
const renter = await browser.newPage({ viewport: { width: 390, height: 844 } });
const owner = await browser.newPage({ viewport: { width: 1200, height: 900 } });
const errors = [];
for (const page of [renter, owner]) {
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
}
const day = (offset = 0) =>
  new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const upload = {
  name: "condition.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7ioAAAAASUVORK5CYII=",
    "base64",
  ),
};

const modal = (page) => page.locator("#modal");
const button = (page, name) =>
  modal(page).getByRole("button", { name, exact: true });
const card = (page, message) =>
  page.locator(".request").filter({ hasText: message });
async function signIn(page, role) {
  await page.goto(base);
  await page.locator("#account-button").click();
  await button(page, "Try as " + role).click();
  await expect(page.locator("#account-button")).toHaveText("Sign out");
}
async function reserve(message, date) {
  const dialog = modal(renter);
  await dialog.getByLabel("Pickup date").fill(date);
  await dialog.getByLabel("Return date").fill(date);
  await dialog.getByLabel("Message to owner").fill(message);
  await button(renter, "Request to rent →").click();
  await expect(card(renter, message)).toBeVisible();
}
async function close(page) {
  await button(page, "Close dialog").click();
}
async function refresh(page) {
  const control = button(page, "Refresh record");
  await control.click();
  await expect(control).toBeEnabled();
  await expect(modal(page).locator("[data-rental-error]")).toBeEmpty();
}
async function record(page, message) {
  await card(page, message)
    .getByRole("button", { name: "Rental record" })
    .click();
  await expect(
    modal(page).getByRole("heading", { name: "Cordless drill kit" }),
  ).toBeVisible();
}
async function condition(page, phase, concern = false) {
  const form = modal(page).locator("#condition-form");
  await form
    .getByLabel("Body, casing and visible condition")
    .selectOption("good");
  await form.getByLabel("Operation and controls").selectOption("good");
  await form
    .getByLabel("Accessories, attachments and parts")
    .selectOption(concern ? "issue" : "good");
  await form
    .getByLabel("Condition notes")
    .fill(
      concern
        ? "Battery missing from case."
        : "Inspected the case and contacts.",
    );
  await form.getByLabel("Condition photo (optional)").setInputFiles(upload);
  await button(page, `Save ${phase} condition`).click();
  await expect(
    modal(page).getByAltText(new RegExp(phase + " condition photo")),
  ).toHaveCount(
    (phase === "pickup" ? page === renter : page === owner) ? 1 : 2,
  );
}
async function updateIssue(page, status, notes) {
  const dialog = modal(page);
  await dialog.getByLabel("Update issue").selectOption(status);
  await dialog.getByLabel("Update notes").fill(notes);
  await button(page, "Save issue update").click();
}

try {
  await signIn(renter, "renter");
  await renter
    .getByLabel("Project", { exact: true })
    .selectOption({ label: "Hang shelves or build furniture" });
  await expect(
    renter.getByText("1 item to explore", { exact: true }),
  ).toBeVisible();
  await expect(
    renter.getByText("Check which bits and batteries the owner includes."),
  ).toBeVisible();
  assert.equal(
    await renter.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );

  await renter.getByRole("button", { name: "Fee calculator" }).click();
  const calculator = modal(renter);
  await calculator
    .getByLabel("Delivery charges ($)", { exact: true })
    .fill("10");
  await calculator
    .getByLabel("Protection charges ($)", { exact: true })
    .fill("5");
  await calculator
    .getByLabel("Direct marketplace cost ($)", { exact: true })
    .fill("4");
  const amount = (label) =>
    calculator
      .locator("dl div")
      .filter({ has: renter.getByText(label, { exact: true }) })
      .locator("dd");
  for (const [rate, revenue, contribution, proceeds] of [
    ["10", "$7.00", "$3.00", "$63.00"],
    ["20", "$14.00", "$10.00", "$56.00"],
  ]) {
    await calculator
      .getByLabel("Marketplace commission (%)", { exact: true })
      .fill(rate);
    await expect(amount("Renter transaction total")).toHaveText("$85.00");
    await expect(amount("Marketplace revenue")).toHaveText(revenue);
    await expect(amount("Marketplace contribution")).toHaveText(contribution);
    await expect(amount("Owner proceeds")).toHaveText(proceeds);
  }
  await close(renter);
  await renter.getByRole("button", { name: /Cordless drill kit/ }).click();
  await reserve("Install shelves today", day());
  await record(renter, "Install shelves today");
  await expect(button(renter, "Record demo payment")).toHaveCount(0);
  await close(renter);

  await signIn(owner, "owner");
  await owner.getByRole("link", { name: "My rentals" }).click();
  await card(owner, "Install shelves today")
    .getByRole("button", { name: "Approve", exact: true })
    .click();
  await expect(card(owner, "Install shelves today")).toContainText(
    "Awaiting demo payment",
  );
  await renter.reload();
  await record(renter, "Install shelves today");
  await button(renter, "Record demo payment").click();
  await expect(modal(renter).getByText(/Demo payment recorded/)).toBeVisible();
  await condition(renter, "pickup");

  await record(owner, "Install shelves today");
  await condition(owner, "pickup");
  await button(owner, "Confirm pickup condition").click();
  await expect(modal(owner).getByText(/Owner: confirmed/)).toBeVisible();
  await refresh(renter);
  await button(renter, "Confirm pickup condition").click();
  await expect(modal(renter).getByText(/Active · return due/)).toBeVisible();

  await refresh(owner);
  await condition(owner, "return", true);
  await modal(owner).getByText("Report damage or a missing item").click();
  await modal(owner).getByLabel("Issue type").selectOption("missing_accessory");
  await modal(owner)
    .getByLabel("Issue description")
    .fill("Battery missing from case.");
  await button(owner, "File issue").click();
  await expect(
    modal(owner).getByRole("heading", {
      name: "Missing accessory · Pending review",
    }),
  ).toBeVisible();
  await refresh(renter);
  await condition(renter, "return");
  await button(renter, "Confirm return condition").click();
  await expect(
    modal(renter)
      .getByText(/Renter: confirmed/)
      .last(),
  ).toBeVisible();
  await refresh(owner);
  await button(owner, "Confirm return condition").click();
  await expect(
    modal(owner).getByText(
      "Completion is blocked until all open issues are resolved.",
    ),
  ).toBeVisible();
  await expect(button(owner, "Complete rental")).toHaveCount(0);
  await close(owner);
  await expect(
    card(owner, "Install shelves today").getByText("1 open issue"),
  ).toBeVisible();
  await record(owner, "Install shelves today");

  await refresh(renter);
  await updateIssue(
    renter,
    "disputed",
    "Checking whether the battery is in the car.",
  );
  await expect(
    modal(renter).getByRole("heading", {
      name: "Missing accessory · Disputed",
    }),
  ).toBeVisible();
  await updateIssue(
    renter,
    "propose_resolution",
    "Found the battery and returned it to the owner.",
  );
  await expect(
    modal(renter).getByRole("heading", {
      name: "Missing accessory · Under investigation",
    }),
  ).toBeVisible();
  await refresh(owner);
  await button(owner, "Accept proposed resolution").click();
  await expect(
    modal(owner).getByRole("heading", { name: "Missing accessory · Resolved" }),
  ).toBeVisible();
  await button(owner, "Complete rental").click();
  await expect(modal(owner).getByText(/Completed ·/)).toBeVisible();
  await expect(
    modal(owner)
      .getByText("Found the battery and returned it to the owner.")
      .first(),
  ).toBeVisible();
  await close(owner);
  await expect(
    owner.locator(".timeline-grid summary").filter({ hasText: "Completed" }),
  ).toHaveText("1 Completed");
  await refresh(renter);
  await expect(modal(renter).getByText(/Completed ·/)).toBeVisible();
  await close(renter);

  await renter.goto(base + "/listings/3");
  await reserve("Cancel tomorrow's booking", day(1));
  await owner.reload();
  await card(owner, "Cancel tomorrow's booking")
    .getByRole("button", { name: "Approve", exact: true })
    .click();
  await expect(card(owner, "Cancel tomorrow's booking")).toContainText(
    "Awaiting demo payment",
  );
  await renter.reload();
  await record(renter, "Cancel tomorrow's booking");
  await button(renter, "Record demo payment").click();
  await expect(modal(renter).getByText(/Demo payment recorded/)).toBeVisible();
  await close(renter);
  await card(renter, "Cancel tomorrow's booking")
    .getByRole("button", { name: "Cancel request" })
    .click();
  await expect(card(renter, "Cancel tomorrow's booking")).toContainText(
    "Cancelled",
  );
  await record(renter, "Cancel tomorrow's booking");
  await expect(modal(renter).getByText(/Demo payment voided/)).toBeVisible();
  assert.equal(
    await modal(renter).evaluate((el) => el.scrollWidth > el.clientWidth),
    false,
  );

  assert.deepEqual(errors, []);
  console.log(
    "Rental browser flow passed: project finder, fee scenarios, approval, demo payment, bilateral photo inspections, persistent issue and resolution, completion, cancellation and mobile layout.",
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  db.close();
}
