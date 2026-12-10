import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server.js";
import { rentalPricing } from "../public/pricing.js";

const day = (offset = 0) =>
  new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const condition = { body: "good", operation: "good", accessories: "good" };
const photo =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7ioAAAAASUVORK5CYII=";

async function fixture(t) {
  const { app, db } = createApp(":memory:");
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
    guest = client();
  for (const [actor, role] of [
    [owner, "owner"],
    [renter, "renter"],
    [other, "other"],
  ]) {
    const result = await actor("/api/auth/register", {
      name: role,
      email: `${role}@example.test`,
      password: "a-test-password",
    });
    assert.equal(result.status, 201);
  }
  const result = await owner("/api/listings", {
    title: "Test drill",
    area: "Campus",
    description: "Case and charger included",
    price: 35,
    category: "Tools & DIY",
  });
  assert.equal(result.status, 201);
  return { owner, renter, other, guest, listingId: result.data.id, db };
}

test("commission changes revenue, owner proceeds and contribution independently of the renter total", () => {
  const low = rentalPricing({
    equipment: 7001,
    commissionBps: 1000,
    delivery: 900,
    protection: 300,
    other: 25,
    directCost: 350,
  });
  const high = rentalPricing({ ...low, commissionBps: 2000 });
  assert.equal(low.total, 8226);
  assert.equal(high.total, low.total);
  assert.equal(low.commission, 700);
  assert.equal(low.ownerProceeds, 6301);
  assert.equal(low.contribution, 350);
  assert.equal(high.revenue, 1400);
  assert.equal(high.ownerProceeds, 5601);
  assert.equal(high.contribution, 1050);
  assert.equal(
    rentalPricing({ equipment: 100, commissionBps: 0, directCost: 50 })
      .contribution,
    -50,
  );
  assert.equal(
    rentalPricing({ equipment: 100, commissionBps: 10000 }).ownerProceeds,
    0,
  );
});

test("demo payment follows approval, cannot be recorded by the owner, and voids on cancellation", async (t) => {
  const { owner, renter, other, listingId } = await fixture(t);
  const request = {
    listingId,
    start: day(2),
    end: day(3),
    message: "Weekend project",
    commissionBps: 0,
    total: 1,
  };
  const first = await renter("/api/bookings", request);
  assert.equal(first.status, 201);
  assert.equal(first.data.total, 7000);
  const settings = await renter("/api/me");
  assert.equal(first.data.pricing.commissionBps, settings.data.commissionBps);
  const booking = "/api/bookings/" + first.data.id;
  const flow = booking + "/lifecycle";
  assert.equal((await renter(flow, { action: "pay" })).status, 409);
  const competing = await other("/api/bookings", request);
  assert.equal(competing.status, 201);
  assert.equal(
    (await owner(booking, { status: "approved" }, "PATCH")).status,
    200,
  );
  assert.equal(
    (await other("/api/bookings/" + competing.data.id + "/lifecycle")).data
      .status,
    "declined",
  );
  assert.equal((await other("/api/bookings", request)).status, 409);
  assert.equal((await owner(flow, { action: "pay" })).status, 403);
  assert.equal(
    (await owner("/api/listings/" + listingId, { price: 60 }, "PATCH")).status,
    200,
  );
  for (let attempt = 0; attempt < 2; attempt++) {
    const paid = await renter(flow, { action: "pay" });
    assert.equal(paid.status, 200);
    assert.equal(paid.data.payment, "demo_paid");
    assert.equal(paid.data.stage, "reserved");
    assert.deepEqual(paid.data.pricing, first.data.pricing);
  }
  assert.equal(
    (
      await renter(flow, {
        action: "report",
        phase: "pickup",
        checklist: condition,
      })
    ).status,
    409,
  );
  assert.equal(
    (await renter(booking, { status: "cancelled" }, "PATCH")).status,
    200,
  );
  assert.equal((await owner(flow)).data.payment, "demo_void");
  assert.equal((await renter(flow, { action: "pay" })).status, 409);
  assert.equal((await other("/api/bookings", request)).status, 201);
});

test("bilateral condition records and resolution gate completion and remain private", async (t) => {
  const { owner, renter, other, guest, listingId, db } = await fixture(t);
  const request = await renter("/api/bookings", {
    listingId,
    start: day(),
    end: day(),
    message: "Today",
  });
  assert.equal(request.status, 201);
  const booking = "/api/bookings/" + request.data.id,
    flow = booking + "/lifecycle";
  assert.equal((await guest(flow)).status, 401);
  assert.equal((await other(flow)).status, 404);
  await owner(booking, { status: "approved" }, "PATCH");
  const report = {
    action: "report",
    phase: "pickup",
    checklist: condition,
    notes: "Case included",
    photo,
  };
  assert.equal((await owner(flow, report)).status, 409);
  await renter(flow, { action: "pay" });
  assert.equal(
    (await owner(flow, { ...report, photo: "data:image/png;base64,YWJjZA==" }))
      .status,
    400,
  );
  assert.equal((await owner(flow, report)).status, 200);
  assert.equal(
    (await owner(flow, { action: "confirm", phase: "pickup" })).status,
    409,
  );
  const previous = (await renter(flow, report)).data.pickup.version;
  await owner(flow, { ...report, notes: "Case and charger included" });
  assert.equal(
    (
      await renter(flow, {
        action: "confirm",
        phase: "pickup",
        expectedVersion: previous,
      })
    ).status,
    409,
  );
  const confirm = async (actor, phase) => {
    const current = await actor(flow);
    return actor(flow, {
      action: "confirm",
      phase,
      expectedVersion: current.data[phase].version,
    });
  };
  assert.equal((await confirm(renter, "pickup")).data.stage, "reserved");
  const revised = await owner(flow, {
    ...report,
    notes: "Case, charger, and two batteries included",
  });
  assert.deepEqual(revised.data.pickup.confirmations, []);
  assert.equal((await confirm(owner, "pickup")).data.stage, "reserved");
  assert.equal((await confirm(renter, "pickup")).data.stage, "active");
  assert.equal((await owner(flow, report)).status, 409);
  assert.equal(
    (await renter(booking, { status: "cancelled" }, "PATCH")).status,
    400,
  );
  // Simulate passing the due date so a physical hold cannot be bypassed.
  db.prepare("UPDATE bookings SET end=? WHERE id=?").run(
    "2000-01-01",
    request.data.id,
  );
  assert.equal((await guest("/api/listings/" + listingId)).data.overdue, true);
  const available = await guest(`/api/listings?start=${day(1)}&end=${day(1)}`);
  assert.equal(
    available.data.some((listing) => listing.id === listingId),
    false,
  );
  assert.equal(
    (
      await other("/api/bookings", {
        listingId,
        start: day(1),
        end: day(1),
        message: "Tomorrow",
      })
    ).status,
    409,
  );
  const returned = {
    ...report,
    phase: "return",
    checklist: { ...condition, accessories: "issue" },
    notes: "Charger missing",
  };
  assert.equal((await owner(flow, returned)).status, 200);
  assert.equal(
    (await renter(flow, { ...returned, checklist: condition, notes: "" }))
      .status,
    200,
  );
  assert.equal((await confirm(owner, "return")).data.stage, "active");
  assert.equal((await confirm(renter, "return")).data.stage, "returned");
  assert.equal((await owner(flow, { action: "complete" })).status, 409);
  const reported = await owner(flow, {
    action: "issue",
    kind: "missing_accessory",
    notes: "Charger missing",
  });
  assert.equal(reported.data.return.reports[0].photo, photo);
  const issueId = reported.data.issues[0].id;
  const issue = (actor, status, data = {}) =>
    actor(flow, { action: "issue_update", issueId, status, ...data });
  assert.equal((await renter("/api/dashboard")).data.bookings[0].openIssues, 1);
  assert.equal((await renter(flow)).data.issues[0].status, "pending_review");
  assert.equal(
    (
      await issue(renter, "disputed", {
        notes: "I will check the transport bag",
      })
    ).data.issues[0].status,
    "disputed",
  );
  assert.equal((await renter(flow, { action: "complete" })).status, 409);
  assert.equal(
    (
      await issue(renter, "under_investigation", {
        notes: "Checking the garage",
      })
    ).data.issues[0].status,
    "under_investigation",
  );
  const resolution = "Charger found and returned";
  assert.equal(
    (await issue(renter, "propose_resolution", { notes: resolution })).status,
    200,
  );
  assert.equal(
    (await issue(renter, "resolved", { expectedResolution: resolution }))
      .status,
    409,
  );
  assert.equal(
    (await issue(owner, "resolved", { expectedResolution: "Old proposal" }))
      .status,
    409,
  );
  assert.equal(
    (await issue(owner, "resolved", { expectedResolution: resolution })).data
      .issues[0].status,
    "resolved",
  );
  const complete = await owner(flow, { action: "complete" });
  assert.equal(complete.data.stage, "completed");
  assert.equal(complete.data.issues[0].history.length, 5);
  assert.equal((await renter(flow)).data.issues[0].resolution, resolution);
  assert.equal(
    (
      await renter(flow, {
        action: "issue",
        kind: "damage",
        notes: "Late issue",
      })
    ).status,
    409,
  );
});
