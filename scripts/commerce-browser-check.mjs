import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { createApp } from "../server.js";

const admin = {
  email: "staff@browser.test",
  password: "browser-only-staff-password",
};
const { app, db } = createApp(":memory:", { admin });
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
const staff = await browser.newPage({ viewport: { width: 1100, height: 900 } });
const errors = [];
for (const page of [renter, owner, staff]) {
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
}
const modal = (page) => page.locator("#modal");
const button = (page, name) =>
  modal(page).getByRole("button", { name, exact: true });
const day = (offset = 0) =>
  new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const checklist = { body: "good", operation: "good", accessories: "good" };
const bookingCard = (page, message) =>
  page.locator(".request").filter({ hasText: message });
const metric = (root, value) =>
  root
    .locator(".commerce-metrics div")
    .filter({ has: root.page().getByText(value, { exact: true }) })
    .locator("dd");
const photo = {
  name: "receipt-case.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7ioAAAAASUVORK5CYII=",
    "base64",
  ),
};

async function signIn(page, role) {
  await page.goto(base);
  await page.locator("#account-button").click();
  if (role === "staff") {
    await modal(page).getByLabel("Email", { exact: true }).fill(admin.email);
    await modal(page)
      .getByLabel("Password", { exact: true })
      .fill(admin.password);
    await button(page, "Sign in →").click();
  } else {
    await button(page, "Try as " + role).click();
  }
  await expect(page.locator("#account-button")).toHaveText("Sign out");
}
async function api(page, path, body, method) {
  const response = body
    ? await page.request.fetch(base + path, {
        method: method ?? "POST",
        data: body,
      })
    : await page.request.get(base + path);
  assert.equal(response.ok(), true, await response.text());
  return response.json();
}
async function handoff(id, phase) {
  const route = `/api/bookings/${id}/lifecycle`;
  for (const party of [owner, renter])
    await api(party, route, { action: "report", phase, checklist });
  const record = await api(renter, route);
  for (const party of [owner, renter])
    await api(party, route, {
      action: "confirm",
      phase,
      expectedVersion: record[phase].version,
    });
}

try {
  await signIn(owner, "owner");
  await owner.goto(base + "/listings/3");
  await button(owner, "Edit listing").click();
  await modal(owner).getByLabel("Offer owner delivery").check();
  await modal(owner).getByLabel("Flat delivery fee ($)").fill("8");
  await modal(owner)
    .getByLabel("Delivery neighborhoods or ZIP codes")
    .fill("Bakersfield, North");
  await button(owner, "Save changes →").click();
  await expect(
    owner.getByRole("heading", { name: "Your listings" }),
  ).toBeVisible();
  const comparable = await api(owner, "/api/listings", {
    title: "Second drill",
    area: "Central Bakersfield",
    category: "Tools and Equipment",
    price: 16,
    description: "Includes screwdriver bits.",
  });
  assert.ok(comparable.id);

  await signIn(renter, "renter");
  await renter.goto(base + "/listings/3");
  await modal(renter)
    .getByText("Compare local daily prices", { exact: true })
    .click();
  await expect(
    modal(renter).getByText(/Median of \d+ matching listing/),
  ).toBeVisible();
  await expect(
    modal(renter).getByRole("link", { name: "Second drill" }),
  ).toBeVisible();
  await modal(renter).getByLabel("Pickup date", { exact: true }).fill(day());
  await modal(renter).getByLabel("Return date", { exact: true }).fill(day());
  await modal(renter).getByLabel("Fulfillment").selectOption("delivery");
  await modal(renter)
    .getByLabel("Delivery neighborhood or ZIP")
    .selectOption("Bakersfield");
  await modal(renter)
    .getByLabel(/Demo protection option/)
    .check();
  await expect(modal(renter).locator("#estimate")).toContainText(
    "$23.00 total",
  );
  await modal(renter)
    .getByLabel("Message to owner")
    .fill("Delivery and protection check");
  await button(renter, "Request to rent →").click();
  await expect(
    bookingCard(renter, "Delivery and protection check"),
  ).toBeVisible();
  await bookingCard(renter, "Delivery and protection check")
    .getByRole("button", { name: "Rental record" })
    .click();
  await expect(button(renter, "Publish review")).toHaveCount(0);
  await button(renter, "Close dialog").click();

  await owner.reload();
  await bookingCard(owner, "Delivery and protection check")
    .getByRole("button", { name: "Approve", exact: true })
    .click();
  await expect(
    bookingCard(owner, "Delivery and protection check"),
  ).toContainText("Expected owner proceeds");
  await owner.getByRole("link", { name: "Transactions and earnings" }).click();
  const finances = owner.locator("main");
  await expect(
    finances.getByRole("heading", { name: "30-day earnings forecast" }),
  ).toBeVisible();
  await finances
    .getByLabel("Listing", { exact: true })
    .selectOption({ label: "Cordless drill kit" });
  await finances
    .getByLabel("Assumed occupancy (%)", { exact: true })
    .fill("100");
  await expect(metric(finances, "Available days")).toHaveText("29");

  await renter.reload();
  await bookingCard(renter, "Delivery and protection check")
    .getByRole("button", { name: "Rental record" })
    .click();
  await button(renter, "Record demo payment").click();
  await expect(
    modal(renter).getByRole("heading", { name: /Demo receipt/ }),
  ).toBeVisible();
  await expect(metric(modal(renter), "Simulated collected")).toHaveText(
    "$23.00",
  );
  const price = modal(renter).getByRole("region", {
    name: "Financial breakdown",
  });
  await modal(renter)
    .getByText("Price breakdown · $23.00", { exact: true })
    .click();
  await expect(price).toContainText("Delivery charges$8.00");
  await expect(price).toContainText("Protection charges$3.00");
  await expect(modal(renter).locator("#rental-coordination")).toContainText(
    "Owner delivery · Bakersfield",
  );
  const booked = (await api(renter, "/api/dashboard")).bookings.find(
    (item) => item.message === "Delivery and protection check",
  );
  const flow = `/api/bookings/${booked.id}/lifecycle`;

  await handoff(booked.id, "pickup");
  await button(renter, "Refresh record").click();
  await expect(modal(renter).getByText(/Active · return due/)).toBeVisible();
  await modal(renter).getByText("Report a rental problem").click();
  await modal(renter)
    .getByLabel("Issue type")
    .selectOption("handoff_disagreement");
  await modal(renter)
    .getByLabel("Issue description")
    .fill("The drop-off instructions differed.");
  await modal(renter)
    .getByLabel("Supporting photo or document image (optional)")
    .setInputFiles(photo);
  await button(renter, "File issue").click();
  await expect(
    modal(renter).getByRole("heading", {
      name: "Pickup or return disagreement · Pending review",
    }),
  ).toBeVisible();

  await signIn(staff, "staff");
  await staff.getByRole("link", { name: "Staff" }).click();
  await expect(
    staff.getByRole("heading", { name: "Marketplace performance" }),
  ).toBeVisible();
  await expect(
    metric(staff.locator("main"), "Net simulated collections on open rentals"),
  ).toHaveText("$23.00");
  await staff
    .getByRole("link", {
      name: /Pickup or return disagreement · Pending review/,
    })
    .click();
  await expect(staff.getByAltText("Submitted case evidence")).toBeVisible();
  const adminForm = staff.locator("#staff-case-form");
  await adminForm.getByLabel("Staff action").selectOption("escalated");
  await adminForm
    .getByLabel("Staff notes")
    .fill("Compare notes with the documented handoff.");
  await adminForm.getByRole("button", { name: "Save staff update" }).click();
  await expect(
    staff.getByText("Compare notes with the documented handoff.", {
      exact: true,
    }),
  ).toBeVisible();

  await handoff(booked.id, "return");
  await button(renter, "Refresh record").click();
  await expect(
    modal(renter).getByText(
      "Completion is blocked until all open issues are resolved.",
    ),
  ).toBeVisible();
  const caseId = (await api(renter, flow)).issues[0].id;
  await api(owner, flow, {
    action: "issue_update",
    status: "propose_resolution",
    issueId: caseId,
    notes: "Both agree on the drop-off record.",
  });
  await button(renter, "Refresh record").click();
  await button(renter, "Accept proposed resolution").click();
  await button(renter, "Complete rental").click();
  await expect(metric(modal(renter), "Owner payout")).toHaveText(
    "Eligible in demo",
  );
  await modal(renter).getByLabel("Rating", { exact: true }).selectOption("5");
  await modal(renter)
    .getByLabel("Written review")
    .fill("Good drill and helpful return instructions.");
  await button(renter, "Publish review").click();
  await expect(
    modal(renter).getByText("Your review · 5 / 5 stars"),
  ).toBeVisible();
  await modal(renter)
    .getByRole("link", { name: "View the other participant’s profile" })
    .click();
  await expect(
    renter.getByRole("heading", { name: "Verified rental reviews" }),
  ).toBeVisible();
  await expect(
    renter
      .locator("main")
      .getByText("Good drill and helpful return instructions."),
  ).toBeVisible();

  await owner.reload();
  await expect(metric(finances, "Completed rentals")).toHaveText("1");
  const ownerShare = "$" + (booked.pricing.ownerProceeds / 100).toFixed(2);
  await expect(metric(finances, "Estimated net proceeds earned")).toHaveText(
    ownerShare,
  );
  const later = await api(renter, "/api/bookings", {
    listingId: 3,
    start: day(2),
    end: day(2),
    message: "Cancel follow-up",
  });
  await api(
    owner,
    `/api/bookings/${later.id}`,
    { status: "approved" },
    "PATCH",
  );
  await api(renter, `/api/bookings/${later.id}/lifecycle`, { action: "pay" });
  await api(
    renter,
    `/api/bookings/${later.id}`,
    { status: "cancelled" },
    "PATCH",
  );
  await renter.goto(base + "/#finances");
  await renter
    .getByRole("link", {
      name: new RegExp(`NR-DEMO-${later.id}.*refunded in demo`),
    })
    .click();
  await expect(metric(modal(renter), "Simulated refunded")).toHaveText(
    "$12.00",
  );
  assert.equal(
    await modal(renter).evaluate(
      (dialog) => dialog.scrollWidth > dialog.clientWidth,
    ),
    false,
  );
  assert.deepEqual(errors, []);
  console.log(
    "Commerce browser flow passed: delivery, protection, price comparison, receipts, earnings, forecast, review, staff escalation and refund history.",
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  db.close();
}
