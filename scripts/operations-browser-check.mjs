import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { createApp } from "../server.js";

const credentials = {
  email: "lead@browser-ops.test",
  password: "operations-browser-password",
};
const { app, db } = createApp(":memory:", {
  admin: credentials,
  provider: null,
});
const server = app.listen(0);
await new Promise((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox"],
});
const owner = await browser.newPage({
  viewport: { width: 1200, height: 880 },
  timezoneId: "Etc/UTC",
});
const renter = await browser.newPage({
  viewport: { width: 390, height: 820 },
  timezoneId: "Etc/UTC",
});
const staff = await browser.newPage();
const errors = [];
for (const page of [owner, renter, staff]) {
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
}
const day = (offset = 0) =>
  new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const slot = (minutes) =>
  new Date(Date.now() + minutes * 60000).toISOString().slice(0, 16);
const modal = (page) => page.locator("#modal");
const button = (page, name) =>
  modal(page).getByRole("button", { name, exact: true });

async function api(page, endpoint, body, method = body ? "POST" : "GET") {
  const response = await page.request.fetch(base + endpoint, {
    method,
    data: body,
  });
  assert.equal(response.ok(), true, await response.text());
  return response.json();
}

try {
  for (const [name, page] of [
    ["Owner", owner],
    ["Renter", renter],
  ]) {
    await api(page, "/api/auth/register", {
      name,
      email: name + "@browser-ops.test",
      password: "an-isolated-fixture-password",
    });
  }
  await api(staff, "/api/auth/login", credentials);
  const item = await api(owner, "/api/listings", {
    title: "Pilot compact drill",
    area: "North campus",
    category: "Tools & DIY",
    description: "Charged batteries.",
    price: 25,
    delivery_enabled: true,
    delivery_fee: 8,
    delivery_areas: "North campus",
    delivery_policy: { weekdays: [], from: "00:00", until: "23:59", notice: 1 },
  });

  await renter.goto(base);
  await renter.locator('button[data-category="Moving"]').click();
  await renter
    .getByRole("textbox", { name: "Search equipment" })
    .fill("no-matches-for-this-browser-check");
  await renter.getByRole("button", { name: "Search →", exact: true }).click();
  await expect(
    renter.getByRole("heading", { name: "No equipment found." }),
  ).toBeVisible();
  await renter
    .getByLabel("Equipment wanted", { exact: true })
    .selectOption("Dolly");
  await renter
    .getByRole("button", { name: "Record equipment interest" })
    .click();
  await expect(renter.getByRole("status")).toHaveText(
    "Equipment interest recorded.",
  );
  await owner.goto(base + "/#demand");
  await expect(owner.getByText(/Dolly · 1 requests/)).toBeVisible();
  await owner.getByLabel("Available supply area").selectOption("North campus");
  await expect(
    owner.getByRole("heading", { name: "Equipment demand and opportunities" }),
  ).toBeVisible();

  await renter.goto(base + "/listings/" + item.id);
  await button(renter, "Save to shortlist").click();
  await expect(button(renter, "Remove from shortlist")).toBeVisible();
  await renter.goto(base + "/#saved");
  await renter.getByRole("link", { name: /Pilot compact drill/ }).click();
  await modal(renter).getByLabel("Pickup date", { exact: true }).fill(day());
  await modal(renter).getByLabel("Return date", { exact: true }).fill(day(1));
  await modal(renter).getByLabel("Fulfillment").selectOption("delivery");
  await modal(renter)
    .getByLabel("Delivery neighborhood or ZIP")
    .selectOption("North campus");
  const at = slot(180);
  await modal(renter).getByLabel("Requested drop-off (UTC)").fill(at);
  await expect(modal(renter).locator("#estimate")).toContainText(
    "$58.00 total",
  );
  await modal(renter)
    .getByLabel("Message to owner")
    .fill("Operations delivery check");
  await button(renter, "Request to rent →").click();
  const card = (page) =>
    page.locator(".request").filter({ hasText: "Operations delivery check" });
  await expect(card(renter)).toContainText("Delivery · requested");
  const rental = (await api(renter, "/api/dashboard")).bookings[0];
  await api(
    owner,
    `/api/bookings/${rental.id}`,
    { status: "approved" },
    "PATCH",
  );
  const flow = `/api/bookings/${rental.id}/lifecycle`;
  await api(owner, flow, {
    action: "appointment",
    operation: "propose",
    phase: "pickup",
    expectedEvent: null,
    at: at + "Z",
    location: "Library entrance",
  });
  await card(renter).getByRole("button", { name: "Rental record" }).click();
  await button(renter, "Confirm pickup appointment").click();
  await button(renter, "Record demo payment").click();
  await expect(modal(renter).getByText("Status · confirmed")).toBeVisible();
  await owner.goto(base + "/#dashboard");
  await card(owner).getByRole("button", { name: "Rental record" }).click();
  for (const label of [
    "Mark preparing",
    "Mark out for delivery",
    "Mark delivered",
  ])
    await button(owner, label).click();
  await expect(modal(owner).getByText("Status · delivered")).toBeVisible();
  assert.equal(
    await modal(renter).evaluate((el) => el.scrollWidth > el.clientWidth),
    false,
  );

  await api(renter, flow, {
    action: "issue",
    kind: "other",
    notes: "Requesting follow-up from staff.",
  });
  await staff.goto(base + "/#staff");
  await staff
    .getByRole("button", { name: "Claim next unassigned case" })
    .click();
  await expect(
    staff.getByRole("heading", { name: "Case assignment" }),
  ).toBeVisible();
  await staff.getByLabel("Case priority").selectOption("urgent");
  await staff.getByLabel("Escalation deadline (UTC)").fill(slot(-15));
  await staff.getByRole("button", { name: "Save assignment" }).click();
  await expect(staff.getByText("Escalation deadline overdue")).toBeVisible();
  await staff.getByRole("link", { name: "Back to administration" }).click();
  await staff
    .getByRole("link", { name: "Rental Intelligence Dashboard" })
    .click();
  await expect(
    staff.getByRole("heading", { name: "Rental Intelligence Dashboard" }),
  ).toBeVisible();
  await expect(
    staff.getByText("Pilot compact drill · 1 requests"),
  ).toBeVisible();

  await owner.goto(base + "/#analyzer");
  await expect(
    owner.getByRole("heading", { name: "Profitability analyzer" }),
  ).toBeVisible();
  const comparison = owner.locator("#scenario-comparison");
  const before = await comparison.innerText();
  await owner
    .locator('[data-scenario="B"]')
    .getByLabel("Occupancy (%)", { exact: true })
    .fill("90");
  await expect(comparison).not.toHaveText(before);
  assert.deepEqual(errors, []);
  console.log(
    "Operations browser flow passed: recorded demand, private shortlist, timed delivery, staff claim and deadline, intelligence and scenario comparison.",
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  db.close();
}
