import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { createApp } from "../server.js";

const bootstrap = {
  email: "launch-admin@example.test",
  password: "isolated-admin-fixture",
};
const staff = {
  email: "launch-support@example.test",
  password: "isolated-support-fixture",
};
const owner = {
  name: "Launch Owner",
  email: "launch-owner@example.test",
  password: "owner-registration-fixture",
};
const renter = {
  name: "Launch Renter",
  email: "launch-renter@example.test",
  password: "  exact-renter-password  ",
};
const { app, db } = createApp(":memory:", {
  admin: bootstrap,
  seedDemo: false,
  provider: null,
});
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
const shop = await browser.newPage({
  viewport: { width: 390, height: 844 },
  timezoneId: "Etc/UTC",
});
const manage = await browser.newPage({
  viewport: { width: 1280, height: 900 },
  timezoneId: "Etc/UTC",
});
const support = await browser.newPage();
const photo = {
  name: "sample-drill.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7ioAAAAASUVORK5CYII=",
    "base64",
  ),
};
const pages = [shop, manage, support];
const pageErrors = [];
for (const page of pages) {
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => pageErrors.push(error.message));
}
const day = (offset = 0) =>
  new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const time = (minutes) =>
  new Date(Date.now() + minutes * 60000).toISOString().slice(0, 16);
const modal = (page) => page.locator("#modal");
const button = (page, name) =>
  modal(page).getByRole("button", { name, exact: true });
const request = (page) =>
  page.locator(".request").filter({ hasText: "Shelf installation rehearsal" });
async function auth(page, data, register = false) {
  if (register) await button(page, "Create an account").click();
  if (register) await modal(page).getByLabel("Your name").fill(data.name);
  await modal(page).getByLabel("Email", { exact: true }).fill(data.email);
  await modal(page).getByLabel("Password", { exact: true }).fill(data.password);
  await button(page, register ? "Create account →" : "Sign in →").click();
  await expect(page.locator("#account-button")).toHaveText("Sign out");
}
async function register(page, data) {
  await page.locator("#account-button").click();
  await auth(page, data, true);
  await expect(modal(page)).toBeHidden();
}
async function refresh(page) {
  await button(page, "Refresh record").click();
  await expect(button(page, "Refresh record")).toBeEnabled();
}
async function record(page) {
  await request(page).getByRole("button", { name: "Rental record" }).click();
  await expect(modal(page)).toBeVisible();
}
async function inspect(page, phase) {
  const form = modal(page).locator("#condition-form");
  await form
    .getByLabel("Body, casing and visible condition")
    .selectOption("good");
  await form.getByLabel("Operation and controls").selectOption("good");
  await form
    .getByLabel("Accessories, attachments and parts")
    .selectOption("good");
  await form
    .getByLabel("Condition notes")
    .fill("Rehearsal photo and accessory count checked.");
  await form.getByLabel("Condition photo (optional)").setInputFiles(photo);
  await button(page, `Save ${phase} condition`).click();
  await expect(
    modal(page)
      .getByAltText(new RegExp(phase + " condition photo"))
      .first(),
  ).toBeVisible();
}
async function confirmHandoff(phase) {
  await inspect(shop, phase);
  await refresh(manage);
  await inspect(manage, phase);
  await button(manage, `Confirm ${phase} condition`).click();
  await expect(modal(manage).locator("#rental-" + phase)).toContainText(
    "Owner: confirmed",
  );
  await refresh(shop);
  await button(shop, `Confirm ${phase} condition`).click();
  await expect(modal(shop).locator("#rental-" + phase)).toContainText(
    "Renter: confirmed",
  );
  await refresh(manage);
}

try {
  const adminSession = await support.request.post(base + "/api/auth/login", {
    data: bootstrap,
  });
  assert.equal(adminSession.status(), 200);
  const created = await support.request.post(base + "/api/admin/staff", {
    data: { ...staff, name: "Launch support", role: "support" },
  });
  assert.equal(created.status(), 201);
  await support.request.post(base + "/api/logout", { data: {} });

  await manage.goto(base);
  await register(manage, owner);
  await manage.locator("#list-button").click();
  await modal(manage).getByLabel("Item name").fill("Launch audit drill");
  await modal(manage)
    .getByLabel("Category", { exact: true })
    .selectOption("Tools & DIY");
  await modal(manage).getByLabel("Daily price ($)").fill("25");
  await modal(manage).getByLabel("Neighborhood or ZIP").fill("North campus");
  await modal(manage)
    .getByLabel("Description & pickup details")
    .fill("Two batteries and a numbered bit case.");
  await modal(manage)
    .getByLabel("Equipment photo (optional)", { exact: true })
    .setInputFiles(photo);
  await expect(modal(manage).locator("#photo-preview")).toHaveAttribute(
    "src",
    /^data:image\/png/,
  );
  await modal(manage).getByLabel("Available from").fill(day());
  await modal(manage).getByLabel("Available until").fill(day(5));
  await modal(manage).getByLabel("Offer owner delivery").check();
  await modal(manage).getByLabel("Flat delivery fee ($)").fill("8");
  await modal(manage)
    .getByLabel("Delivery neighborhoods or ZIP codes")
    .fill("North campus");
  await button(manage, "Publish listing →").click();
  await expect(
    manage.getByRole("button", { name: /Launch audit drill/ }),
  ).toBeVisible();

  await shop.route(
    "**/api/me",
    (route) =>
      route.fulfill({
        status: 502,
        contentType: "text/html",
        body: "<p>Gateway error fixture</p>",
      }),
    { times: 1 },
  );
  await shop.goto(base);
  await expect(
    shop.getByRole("heading", { name: "Unable to connect" }),
  ).toBeVisible();
  await shop.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    shop.getByRole("heading", { name: /Rent equipment/ }),
  ).toBeVisible();
  await register(shop, renter);
  const search = shop.getByRole("textbox", { name: "Search equipment" });
  await search.fill("Launch audit");
  await shop.getByRole("textbox", { name: "Neighborhood / ZIP" }).fill("North");
  await shop.locator("#filters").getByLabel("Max $ / day").fill("30");
  await shop
    .locator("#filters")
    .getByLabel("Pickup date", { exact: true })
    .fill(day());
  await shop
    .locator("#filters")
    .getByLabel("Return date", { exact: true })
    .fill(day(1));
  await shop.getByRole("button", { name: "Apply filters" }).click();
  await shop.getByRole("button", { name: /Launch audit drill/ }).click();
  await expect(modal(shop).locator(".detail-art img")).toHaveAttribute(
    "src",
    /^data:image\/png/,
  );
  await expect(modal(shop).getByText(/through/)).toBeVisible();
  await expect(
    modal(shop).getByRole("link", { name: owner.name }),
  ).toBeVisible();
  await button(shop, "Save to shortlist").click();
  await expect(button(shop, "Remove from shortlist")).toBeVisible();
  await modal(shop).getByLabel("Pickup date", { exact: true }).fill(day());
  await modal(shop).getByLabel("Return date", { exact: true }).fill(day(1));
  await modal(shop)
    .getByLabel("Message to owner")
    .fill("Shelf installation rehearsal");
  await expect(modal(shop).locator("#estimate")).toContainText("$50.00 total");
  await shop.route("**/api/bookings", (route) => route.abort("failed"), {
    times: 1,
  });
  await button(shop, "Request to rent →").click();
  await expect(modal(shop).getByRole("alert")).toContainText(
    "Check your connection",
  );
  db.prepare(
    "UPDATE sessions SET expires=0 WHERE user_id=(SELECT id FROM users WHERE email=?)",
  ).run(renter.email);
  await button(shop, "Request to rent →").click();
  await expect(
    modal(shop).getByText("Your session expired. Sign in to continue."),
  ).toBeVisible();
  await auth(shop, renter);
  await expect(modal(shop).getByLabel("Message to owner")).toHaveValue(
    "Shelf installation rehearsal",
  );
  await expect(
    modal(shop).getByLabel("Return date", { exact: true }),
  ).toHaveValue(day(1));
  await button(shop, "Request to rent →").click();
  await expect(request(shop)).toContainText("Awaiting owner review");

  await manage.goto(base + "/#dashboard");
  await request(manage)
    .getByRole("button", { name: "Approve", exact: true })
    .click();
  await expect(request(manage)).toContainText("Expected owner proceeds");
  await expect(request(manage)).toContainText("$44.00");
  await shop.reload();
  await record(shop);
  await button(shop, "Record demo payment").click();
  await expect(modal(shop).getByText(/Simulated collected/)).toBeVisible();
  await record(manage);
  await expect(
    modal(manage).getByText(/Demo payment recorded\./),
  ).toBeVisible();
  const coordinate = (page, phase) =>
    modal(page).locator("#" + phase + "-appointment");
  for (const [phase, offset] of [
    ["pickup", 45],
    ["return", 90],
  ]) {
    const section = coordinate(manage, phase);
    const label = phase === "pickup" ? "Pickup" : "Return";
    await section
      .getByText(`Propose ${phase} arrangement`, { exact: true })
      .click();
    await section.getByLabel(`${label} date and time`).fill(time(offset));
    await section.getByLabel(`${label} location`).fill("Main library entrance");
    await button(manage, `Send ${phase} proposal`).click();
    await expect(section.getByText(/awaiting response/)).toBeVisible();
    await refresh(shop);
    await button(shop, `Confirm ${phase} appointment`).click();
    await expect(
      coordinate(shop, phase).getByText("Confirmed", { exact: true }),
    ).toBeVisible();
    await refresh(manage);
  }
  await confirmHandoff("pickup");
  await confirmHandoff("return");

  await modal(shop)
    .getByText("Report a rental problem", { exact: true })
    .click();
  await modal(shop).getByLabel("Issue type").selectOption("other");
  await modal(shop)
    .getByLabel("Issue description")
    .fill("Please clarify the documented accessory count.");
  await modal(shop)
    .getByLabel("Supporting photo or document image (optional)")
    .setInputFiles(photo);
  await button(shop, "File issue").click();
  await expect(
    modal(shop).getByText(
      "Completion is blocked until all open issues are resolved.",
    ),
  ).toBeVisible();
  await expect(button(shop, "Complete rental")).toHaveCount(0);

  await support.goto(base);
  await support.locator("#account-button").click();
  await auth(support, staff);
  await support.getByRole("link", { name: "Staff", exact: true }).click();
  await expect(
    support.getByRole("heading", { name: "Open rental cases" }),
  ).toBeVisible();
  await expect(
    support.getByRole("heading", { name: "Marketplace performance" }),
  ).toHaveCount(0);
  await support
    .getByRole("button", { name: "Claim next unassigned case" })
    .click();
  await expect(support.getByAltText("Submitted case evidence")).toBeVisible();
  await support.getByLabel("Staff notes").fill("Private rehearsal note.");
  await support.getByRole("button", { name: "Save staff update" }).click();
  await expect(
    support.getByText("Private rehearsal note.", { exact: true }),
  ).toBeVisible();

  await refresh(manage);
  await expect(
    modal(manage).getByText("Private rehearsal note.", { exact: true }),
  ).toHaveCount(0);
  await modal(manage)
    .getByLabel("Update issue")
    .selectOption("propose_resolution");
  await modal(manage)
    .getByLabel("Update notes")
    .fill("Both parties verified the accessory count.");
  await button(manage, "Save issue update").click();
  await expect(
    modal(manage)
      .getByText("Both parties verified the accessory count.", { exact: true })
      .first(),
  ).toBeVisible();
  await refresh(shop);
  await button(shop, "Accept proposed resolution").click();
  await button(shop, "Complete rental").click();
  await expect(modal(shop).getByText(/Completed ·/)).toBeVisible();
  await refresh(manage);
  for (const [page, message, stars] of [
    [shop, "Accurate listing and easy pickup.", "5"],
    [manage, "Prompt return and careful handling.", "4"],
  ]) {
    await modal(page).getByLabel("Rating", { exact: true }).selectOption(stars);
    await modal(page).getByLabel("Written review").fill(message);
    await button(page, "Publish review").click();
    await expect(modal(page).getByText(message, { exact: true })).toBeVisible();
  }
  assert.equal(
    await modal(shop).evaluate(
      (dialog) => dialog.scrollWidth > dialog.clientWidth,
    ),
    false,
  );
  assert.deepEqual(pageErrors, []);
  console.log(
    "Launch browser flow passed: first-time owner and renter, recovery, listing search and shortlist, booking and receipt, coordination and handoff, restricted staff case handling, and two-way reviews.",
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  db.close();
}
