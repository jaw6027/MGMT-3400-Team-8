import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "../server.js";
import { rentalPricing } from "../public/pricing.js";

const admin = {
  email: "staff@marketplace.test",
  password: "staff-test-password-123",
};
const date = (offset = 0) =>
  new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const condition = { body: "good", operation: "good", accessories: "good" };
const evidence =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7ioAAAAASUVORK5CYII=";

async function fixture(t) {
  const { app, db } = createApp(":memory:", { admin });
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  function client() {
    let cookie = "";
    return async (path, body, method = body ? "POST" : "GET") => {
      const response = await fetch(origin + path, {
        method,
        headers: { "Content-Type": "application/json", cookie },
        body: body ? JSON.stringify(body) : undefined,
      });
      cookie = response.headers.get("set-cookie")?.split(";")[0] || cookie;
      return { status: response.status, data: await response.json() };
    };
  }

  const owner = client(),
    renter = client(),
    other = client(),
    staff = client(),
    guest = client();
  const members = {};
  for (const [role, actor] of Object.entries({ owner, renter, other })) {
    const response = await actor("/api/auth/register", {
      name: role,
      email: role + "@real.test",
      password: "a-fixture-secret",
    });
    assert.equal(response.status, 201);
    members[role] = response.data.user.id;
  }
  assert.equal((await staff("/api/auth/login", admin)).data.isAdmin, true);
  const item = {
    title: "Moving dolly",
    category: "Moving",
    area: "North",
    description: "Includes straps",
    price: 25,
    delivery_enabled: true,
    delivery_fee: 8,
    delivery_areas: "North, East",
  };
  const listing = await owner("/api/listings", item);
  assert.equal(listing.status, 201);
  const listingId = listing.data.id;
  const reserve = (body = {}, actor = renter) =>
    actor("/api/bookings", {
      listingId,
      start: date(),
      end: date(),
      message: "Moving day",
      ...body,
    });
  return {
    owner,
    renter,
    other,
    staff,
    guest,
    members,
    item,
    listingId,
    reserve,
  };
}

async function approve(owner, id) {
  assert.equal(
    (await owner(`/api/bookings/${id}`, { status: "approved" }, "PATCH"))
      .status,
    200,
  );
}

async function handoff(owner, renter, flow, phase) {
  for (const actor of [owner, renter])
    assert.equal(
      (await actor(flow, { action: "report", phase, checklist: condition }))
        .status,
      200,
    );
  const expectedVersion = (await renter(flow)).data[phase].version;
  for (const actor of [owner, renter])
    assert.equal(
      (await actor(flow, { action: "confirm", phase, expectedVersion })).status,
      200,
    );
}

test("delivery and protection are server-priced, quotes persist, and cancellation records one net-zero demo refund", async (t) => {
  const { owner, renter, other, staff, guest, item, listingId, reserve } =
    await fixture(t);
  assert.equal(
    (await reserve({ fulfillment: "delivery", deliveryArea: "Elsewhere" }))
      .status,
    409,
  );
  assert.equal((await reserve({ protection: "true" })).status, 400);
  assert.equal((await reserve({ expectedTotal: 1 })).status, 409);
  const booking = await reserve({
    fulfillment: "delivery",
    deliveryArea: "east",
    protection: true,
    expectedTotal: 3600,
  });
  assert.equal(booking.status, 201);
  const q = booking.data.pricing;
  assert.equal(q.deliveryArea, "East");
  assert.equal(q.total, 3600);
  assert.equal(q.delivery, 800);
  assert.equal(q.protection, 300);
  assert.equal(q.ownerProceeds, 3300 - q.commission);

  const id = booking.data.id,
    flow = `/api/bookings/${id}/lifecycle`;
  assert.equal((await renter(flow, { action: "pay" })).status, 409);
  await approve(owner, id);
  assert.equal(
    (
      await owner(
        "/api/listings/" + listingId,
        { delivery_fee: 35, price: 40 },
        "PATCH",
      )
    ).status,
    200,
  );
  for (let times = 0; times < 2; times++) {
    const record = (await renter(flow, { action: "pay" })).data;
    assert.deepEqual(record.pricing, q);
    assert.equal(record.transaction.charged, 3600);
    assert.equal(record.transaction.events.length, 1);
  }
  const history = (await owner("/api/finances")).data;
  assert.equal(history.owner.expected, q.ownerProceeds);
  assert.equal(history.owner.upcoming, 1);
  assert.equal(history.forecast[0].freeDays, 29);
  assert.equal((await other("/api/finances")).data.history.length, 0);

  assert.equal(
    (await renter(`/api/bookings/${id}`, { status: "cancelled" }, "PATCH"))
      .status,
    200,
  );
  assert.equal(
    (await renter(`/api/bookings/${id}`, { status: "cancelled" }, "PATCH"))
      .status,
    400,
  );
  const final = (await owner(flow)).data;
  assert.equal(final.payment, "demo_void");
  assert.equal(final.transaction.refunded, 3600);
  assert.equal(final.transaction.netCollected, 0);
  assert.equal(final.transaction.expectedOwner, null);
  assert.deepEqual(
    final.transaction.events.map((e) => e.kind),
    ["charge", "cancel", "refund"],
  );
  assert.equal((await owner("/api/finances")).data.forecast[0].freeDays, 30);

  const unpaid = await reserve({ start: date(2), end: date(2) });
  assert.equal(
    (
      await renter(
        `/api/bookings/${unpaid.data.id}`,
        { status: "cancelled" },
        "PATCH",
      )
    ).status,
    200,
  );
  assert.deepEqual(
    (
      await renter(`/api/bookings/${unpaid.data.id}/lifecycle`)
    ).data.transaction.events.map((e) => e.kind),
    ["cancel"],
  );
  const comparable = await other("/api/listings", {
    ...item,
    title: "Another dolly",
    price: 30,
  });
  assert.equal(comparable.status, 201);
  const matches = await guest(`/api/listings/${listingId}/comparable`);
  assert.equal(matches.data.count, 1);
  assert.equal(matches.data.median, 3000);
  assert.equal(matches.data.matches[0].title, "Another dolly");
  const business = (await staff("/api/admin/overview")).data.business;
  assert.equal(business.transactionValue, 0);
  assert.equal(business.charges, 3600);
  assert.equal(business.refunds, 3600);
  const low = rentalPricing({
    equipment: 2500,
    commissionBps: 1000,
    delivery: 800,
    deliveryToOwner: 800,
    protection: 300,
  });
  const high = rentalPricing({
    equipment: 2500,
    commissionBps: 2000,
    delivery: 800,
    deliveryToOwner: 800,
    protection: 300,
  });
  assert.equal(low.total, high.total);
  assert.equal(low.revenue, 250);
  assert.equal(high.revenue, 500);
  assert.equal(high.ownerProceeds, 2800);
});

test("staff case review leaves financial and closure rules intact, and reviews require completed rentals", async (t) => {
  const { owner, renter, other, guest, staff, members, listingId, reserve } =
    await fixture(t);
  assert.equal((await guest("/api/admin/overview")).status, 401);
  assert.equal((await renter("/api/admin/overview")).status, 403);
  const booking = await reserve({ protection: true });
  const id = booking.data.id,
    flow = `/api/bookings/${id}/lifecycle`,
    review = `/api/bookings/${id}/review`,
    listing = `/api/listings/${listingId}`;
  assert.equal((await renter(listing)).data.reviewableRental, null);
  assert.equal(
    (await renter(review, { stars: 5, body: "Too soon" })).status,
    409,
  );
  assert.equal(
    (await other(review, { stars: 5, body: "No booking" })).status,
    404,
  );
  await approve(owner, id);
  await renter(flow, { action: "pay" });
  await handoff(owner, renter, flow, "pickup");
  const filed = await renter(flow, {
    action: "issue",
    kind: "handoff_disagreement",
    notes: "Disagreed on pickup",
    evidence,
  });
  const caseId = filed.data.issues[0].id;
  assert.equal((await renter(`/api/admin/cases/${caseId}`)).status, 403);
  const pending = (await staff("/api/admin/overview")).data;
  assert.equal(pending.cases[0].id, caseId);
  assert.equal(pending.business.inProgress, 2800);
  const endpoint = `/api/admin/cases/${caseId}`;
  assert.equal((await staff(endpoint)).data.evidence, evidence);
  assert.equal((await staff(endpoint)).data.inspections.length, 2);
  for (const [action, notes] of [
    ["note", "Evidence reviewed."],
    ["proposal", "Discuss the agreed handoff."],
    ["escalated", "Needs a second look."],
  ])
    assert.equal((await staff(endpoint, { action, notes })).status, 200);
  assert.equal(
    (await staff("/api/admin/overview")).data.cases[0].escalation,
    "escalated",
  );
  const privateRecord = (await renter(flow)).data;
  assert.equal(privateRecord.issues[0].staff, undefined);
  assert.equal(privateRecord.issues[0].status, "pending_review");
  await handoff(owner, renter, flow, "return");
  assert.equal((await renter(flow, { action: "complete" })).status, 409);
  assert.equal(
    (await owner(review, { stars: 5, body: "Still open" })).status,
    409,
  );

  await owner(flow, {
    action: "issue_update",
    issueId: caseId,
    status: "propose_resolution",
    notes: "Handoff clarified.",
  });
  await renter(flow, {
    action: "issue_update",
    issueId: caseId,
    status: "resolved",
    expectedResolution: "Handoff clarified.",
  });
  const completed = await owner(flow, { action: "complete" });
  assert.equal(completed.data.transaction.payout, "eligible_demo");
  assert.equal(
    completed.data.transaction.ownerEarned,
    booking.data.pricing.ownerProceeds,
  );
  assert.equal(completed.data.transaction.events.at(-1).kind, "earnings");
  assert.equal(
    (await renter(review, { stars: 6, body: "Invalid rating" })).status,
    400,
  );
  assert.equal((await renter(listing)).data.reviewableRental, id);
  assert.equal((await other(listing)).data.reviewableRental, null);
  const published = await renter(review, {
    stars: 5,
    body: "Well maintained dolly.",
  });
  assert.equal(published.status, 201);
  assert.equal(
    (await renter(review, { stars: 4, body: "Duplicate" })).status,
    409,
  );
  assert.equal(
    (await owner(review, { stars: 4, body: "Returned promptly." })).status,
    201,
  );
  assert.equal(
    (
      await owner(
        "/api/profile",
        { bio: "I rent out my moving equipment." },
        "PATCH",
      )
    ).status,
    200,
  );
  const profile = (await guest(`/api/profiles/${members.owner}`)).data;
  assert.equal(profile.bio, "I rent out my moving equipment.");
  assert.equal(profile.owned, 1);
  assert.equal(profile.average, 5);
  assert.equal(profile.reviews[0].verified, 1);
  const equipment = (await guest(listing)).data;
  assert.equal(equipment.review_count, 1);
  assert.equal(equipment.review_average, 5);
  assert.deepEqual(equipment.equipmentReviews.map(({ body }) => body), ["Well maintained dolly."]);
  assert.equal((await renter(listing)).data.reviewableRental, null);
  assert.equal(profile.email, undefined);
  assert.equal((await guest(`/api/profiles/${members.renter}`)).data.rented, 1);
  assert.equal(
    (
      await owner(`/api/reviews/${published.data.id}/report`, {
        notes: "Please check the review.",
      })
    ).status,
    201,
  );
  assert.equal(
    (
      await owner(`/api/reviews/${published.data.id}/report`, {
        notes: "Duplicate",
      })
    ).status,
    409,
  );

  const overview = (await staff("/api/admin/overview")).data;
  assert.equal(overview.cases.length, 0);
  assert.equal(overview.business.transactionValue, 2800);
  assert.equal(overview.business.commission, booking.data.pricing.commission);
  assert.equal(overview.business.passThrough, 300);
  assert.equal(overview.business.completed, 1);
  assert.equal((await owner("/api/finances")).data.owner.trend[0].count, 1);
  assert.equal(
    (
      await staff(`/api/admin/review-reports/${overview.reviewReports[0].id}`, {
        action: "hide",
        notes: "Test moderation decision.",
      })
    ).status,
    200,
  );
  const moderated = (await guest(`/api/profiles/${members.owner}`)).data;
  assert.equal(moderated.reviews.length, 0);
  assert.deepEqual((await guest(listing)).data.equipmentReviews, []);
  assert.equal((await guest(listing)).data.review_count, 0);
  assert.equal(moderated.owned, 1);

  const secondListing = (
    await owner("/api/listings", {
      title: "Second dolly",
      category: "Moving",
      area: "North",
      price: 20,
      description: "Two-wheel dolly.",
    })
  ).data.id;
  const repeat = (await reserve({ listingId: secondListing })).data.id;
  await approve(owner, repeat);
  const repeatFlow = `/api/bookings/${repeat}/lifecycle`;
  await renter(repeatFlow, { action: "pay" });
  await handoff(owner, renter, repeatFlow, "pickup");
  await handoff(owner, renter, repeatFlow, "return");
  assert.equal((await owner(repeatFlow, { action: "complete" })).status, 200);
  const repeatMetrics = (await staff("/api/admin/overview")).data.business;
  assert.equal(repeatMetrics.completed, 2);
  assert.equal(repeatMetrics.repeatRenters, 1);
  assert.equal(repeatMetrics.repeatBookings, 1);
});

test("legacy refunds and earnings are imported idempotently without invented dates or fee splits", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "neighborrent-ledger-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filename = path.join(dir, "legacy.sqlite");
  const legacy = new DatabaseSync(filename);
  legacy.exec(`
    CREATE TABLE bookings(id INTEGER PRIMARY KEY,listing_id INTEGER,renter_id INTEGER,
      start TEXT,end TEXT,total INTEGER,message TEXT,status TEXT,created TEXT,quote TEXT,payment TEXT,stage TEXT);
    INSERT INTO bookings VALUES(11,1,2,'2025-01-01','2025-01-01',1500,'Legacy rental','approved',
      '2024-12-15',NULL,'demo_paid','completed');
    INSERT INTO bookings VALUES(12,2,2,'2025-01-02','2025-01-02',2500,'Legacy refund','cancelled',
      '2024-12-15',NULL,'demo_void','reserved');
  `);
  legacy.close();
  for (let attempt = 0; attempt < 2; attempt++) {
    const { db } = createApp(filename, { admin: {} });
    try {
      const events = db
        .prepare(
          "SELECT booking_id,kind,amount,recorded_at,reconstructed FROM payment_events ORDER BY booking_id,kind",
        )
        .all();
      assert.equal(events.length, 5);
      assert.ok(
        events.every(
          (event) => event.recorded_at === null && event.reconstructed,
        ),
      );
      assert.equal(
        events.find((event) => event.kind === "earnings").amount,
        null,
      );
      assert.equal(
        events.find((event) => event.kind === "refund").amount,
        2500,
      );
    } finally {
      db.close();
    }
  }
});
