import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server.js";

const date = (offset = 0) =>
  new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const future = (minutes) =>
  new Date(Date.now() + minutes * 60000).toISOString().slice(0, 16) + "Z";
const checklist = { body: "good", operation: "good", accessories: "good" };
const evidence =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7ioAAAAASUVORK5CYII=";

async function fixture(t) {
  const { app, db } = createApp(":memory:");
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  function client() {
    let cookie = "";
    return async (path, body, method = body ? "POST" : "GET") => {
      const res = await fetch(base + path, {
        method,
        headers: { "Content-Type": "application/json", cookie },
        body: body ? JSON.stringify(body) : undefined,
      });
      cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie;
      return { status: res.status, data: await res.json() };
    };
  }
  const renter = client(),
    owner = client(),
    outsider = client();
  for (const [actor, role] of [
    [renter, "renter"],
    [owner, "owner"],
    [outsider, "outsider"],
  ]) {
    const result = await actor("/api/auth/register", {
      name: role,
      email: `${role}@trial.test`,
      password: "a-test-password",
    });
    assert.equal(result.status, 201);
  }
  const listing = await owner("/api/listings", {
    title: "Campus dolly",
    category: "Moving",
    price: 16,
    area: "North campus",
    description: "Dolly and two straps",
    care_notes: "Return dry with both straps.",
  });
  assert.equal(listing.status, 201);
  const listingId = listing.data.id;
  const result = await renter("/api/bookings", {
    start: date(),
    end: date(2),
    message: "Move boxes",
    listingId,
  });
  assert.equal(result.status, 201);
  const bookingId = result.data.id;
  const booking = `/api/bookings/${bookingId}`;
  const record = booking + "/lifecycle";
  return { renter, owner, outsider, booking, record, listingId, bookingId, db };
}

const proposal = (phase, at, expectedEvent = null) => ({
  action: "appointment",
  operation: "propose",
  phase,
  expectedEvent,
  at,
  location: "North loading entrance",
  notes: "Bring the straps",
});

function response(phase, expectedEvent, operation = "confirm", notes = "") {
  return { action: "appointment", operation, phase, expectedEvent, notes };
}

test("bilateral scheduling keeps confirmed plans through change requests and preserves booking rules", async (t) => {
  const { renter, owner, outsider, booking, record, listingId } =
    await fixture(t);
  const initial = proposal("pickup", future(40));
  assert.equal((await renter(record, initial)).status, 409);
  assert.equal(
    (await owner(booking, { status: "approved" }, "PATCH")).status,
    200,
  );
  assert.equal((await outsider(record, initial)).status, 404);
  assert.equal(
    (await renter(record, proposal("pickup", future(60 * 96)))).status,
    409,
  );
  assert.equal(
    (await renter(record, proposal("pickup", future(-5)))).status,
    409,
  );
  assert.equal(
    (await renter(record, proposal("pickup", `${date()}T24:00Z`))).status,
    400,
  );

  const pickup = (await renter(record, initial)).data.schedule.pickup;
  const first = pickup.proposal.id;
  assert.equal((await renter(record, response("pickup", first))).status, 409);
  assert.equal((await owner(record, response("pickup", null))).status, 409);
  assert.equal(
    (await owner(record, response("pickup", first))).data.schedule.pickup
      .confirmed.appointment_at,
    initial.at,
  );
  const accepted = (await renter(record)).data.schedule.pickup;
  assert.equal(accepted.confirmed.location, "North loading entrance");

  const next = (
    await owner(record, proposal("pickup", future(65), accepted.lastEvent))
  ).data.schedule.pickup;
  const changes = (
    await renter(
      record,
      response(
        "pickup",
        next.lastEvent,
        "request_changes",
        "Meet 20 minutes later.",
      ),
    )
  ).data.schedule.pickup;
  assert.equal(changes.confirmed.id, first);
  assert.equal(changes.status, "request_changes");
  const revised = (
    await owner(record, proposal("pickup", future(85), changes.lastEvent))
  ).data.schedule.pickup;
  assert.equal(
    (await renter(record, response("pickup", next.proposal.id))).status,
    409,
  );
  assert.equal(
    (await renter(record, response("pickup", revised.lastEvent))).status,
    200,
  );
  assert.equal(
    (await owner(record, proposal("return", future(30)))).status,
    409,
  );
  const appointment = (await owner(record, proposal("return", future(120))))
    .data.schedule.return;
  assert.equal(
    (await renter(record, response("return", appointment.lastEvent))).status,
    200,
  );
  const ownerSchedule = (await owner(record)).data.schedule;
  assert.deepEqual(ownerSchedule, (await renter(record)).data.schedule);
  assert.deepEqual(
    ownerSchedule.pickup.history.map((event) => event.action),
    ["propose", "confirm", "propose", "request_changes", "propose", "confirm"],
  );
  assert.equal(
    (await outsider("/api/listings/" + listingId)).data.care_notes,
    "Return dry with both straps.",
  );
  assert.equal(
    (await outsider("/api/listings/" + listingId)).data.schedule,
    undefined,
  );
  assert.equal((await renter(record, { action: "pay" })).status, 200);
  const caseBeforeCancellation = await renter(record, {
    action: "issue",
    kind: "other",
    notes: "The handoff directions were misleading.",
  });
  assert.equal(caseBeforeCancellation.status, 200);
  assert.equal(
    (await renter(booking, { status: "cancelled" }, "PATCH")).status,
    200,
  );
  assert.equal((await renter(record)).data.payment, "demo_void");
  const openCase = (await owner("/api/support")).data[0];
  assert.equal(openCase.status, "pending_review");
  assert.equal(
    (
      await owner(record, {
        action: "issue_update",
        issueId: openCase.id,
        status: "under_investigation",
        notes: "Checking the directions.",
      })
    ).status,
    200,
  );

  assert.equal(
    (
      await renter(
        record,
        proposal("return", future(130), ownerSchedule.return.lastEvent),
      )
    ).status,
    409,
  );
  assert.equal(
    (await outsider("/api/listings/" + listingId)).data.reserved.length,
    0,
  );
});

test("task reminders and support history stay private and open disputes block closure", async (t) => {
  const { renter, owner, outsider, booking, record, bookingId, db } =
    await fixture(t);
  const inbox = (actor) =>
    actor("/api/notifications").then((result) => result.data);
  const notice = async (actor, task, label) =>
    (await inbox(actor)).find(
      (item) => item.task === task && item.label === label,
    );
  assert.ok(await notice(owner, "overview", "Review booking request"));
  assert.equal((await inbox(outsider)).length, 0);
  await owner(booking, { status: "approved" }, "PATCH");
  assert.ok(await notice(renter, "overview", "Reservation approved"));
  assert.ok(await notice(renter, "payment", "Demo payment pending"));
  assert.ok(await notice(owner, "payment", "Awaiting renter demo payment"));
  assert.equal(
    await notice(owner, "overview", "Review booking request"),
    undefined,
  );
  const pickup = (await owner(record, proposal("pickup", future(25)))).data
    .schedule.pickup;
  const unread = await notice(renter, "coordination", "Review pickup proposal");
  assert.equal(unread.read, false);
  assert.equal(
    (await outsider("/api/notifications/read", { key: unread.key })).status,
    404,
  );
  assert.equal(
    (await renter("/api/notifications/read", { key: unread.key })).status,
    200,
  );
  assert.equal(
    (await notice(renter, "coordination", "Review pickup proposal")).read,
    true,
  );
  await renter(record, response("pickup", pickup.lastEvent));
  assert.ok(await notice(owner, "coordination", "Pickup within 24 hours"));
  const returned = (await renter(record, proposal("return", future(120)))).data
    .schedule.return;
  await owner(record, response("return", returned.lastEvent));
  assert.ok(await notice(renter, "coordination", "Return due within 24 hours"));
  await renter(record, { action: "pay" });
  assert.equal(
    await notice(renter, "payment", "Demo payment pending"),
    undefined,
  );
  assert.ok(await notice(renter, "pickup", "Finish pickup condition checks"));

  async function handoff(phase) {
    for (const actor of [owner, renter])
      assert.equal(
        (await actor(record, { action: "report", phase, checklist })).status,
        200,
      );
    const expectedVersion = (await renter(record)).data[phase].version;
    for (const actor of [owner, renter])
      assert.equal(
        (await actor(record, { action: "confirm", phase, expectedVersion }))
          .status,
        200,
      );
  }
  await handoff("pickup");
  assert.ok(await notice(owner, "return", "Finish return condition checks"));
  // Move the confirmed return into the past without waiting for the clock.
  db.prepare("UPDATE appointment_events SET appointment_at=? WHERE id=?").run(
    future(-1),
    returned.proposal.id,
  );
  assert.ok(await notice(owner, "return", "Equipment return is overdue"));
  const filed = await renter(record, {
    action: "issue",
    kind: "handoff_disagreement",
    notes: "Pickup details differed.",
    evidence,
  });
  assert.equal(filed.status, 200);
  const issue = filed.data.issues[0];
  assert.equal(issue.evidence, evidence);
  assert.equal(issue.status, "pending_review");
  assert.ok(issue.created_at);
  assert.equal((await outsider("/api/support")).data.length, 0);
  const queue = (await owner("/api/support")).data;
  assert.equal(queue[0].booking_id, bookingId);
  assert.equal(queue[0].reporter, "renter");
  assert.equal(queue[0].evidence, undefined);
  assert.ok(await notice(owner, "support", "1 unresolved support case"));
  await handoff("return");
  assert.equal(
    await notice(owner, "return", "Equipment return is overdue"),
    undefined,
  );

  const dispute = await owner(record, {
    action: "issue_update",
    issueId: issue.id,
    status: "disputed",
    notes: "Reviewing the meeting location.",
  });
  assert.equal(dispute.data.issues[0].status, "disputed");
  assert.equal((await renter(record, { action: "complete" })).status, 409);
  const resolution = "Both parties confirmed the actual meeting location.";
  const proposed = await renter(record, {
    action: "issue_update",
    issueId: issue.id,
    status: "propose_resolution",
    notes: resolution,
  });
  assert.equal(proposed.data.issues[0].status, "under_investigation");
  assert.equal((await renter(record, { action: "complete" })).status, 409);
  const resolved = await owner(record, {
    action: "issue_update",
    issueId: issue.id,
    status: "resolved",
    expectedResolution: resolution,
  });
  assert.equal(resolved.data.issues[0].status, "resolved");
  assert.equal(resolved.data.issues[0].history.length, 4);
  assert.equal(
    (await owner(record, { action: "complete" })).data.stage,
    "completed",
  );
  assert.equal((await renter("/api/support")).data[0].status, "resolved");
  assert.equal(
    await notice(owner, "support", "1 unresolved support case"),
    undefined,
  );
});
