import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createApp } from "../server.js";
import { profitability } from "../public/insights.js";

const admin = {
  email: "staff@operations.test",
  password: "staff-password-fixture-39",
};
const day = (offset = 0) =>
  new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const future = (minutes) =>
  new Date(Date.now() + minutes * 60000).toISOString().slice(0, 16) + "Z";
const checklist = { body: "good", operation: "good", accessories: "good" };

async function fixture(t, provider = null) {
  const { app, db } = createApp(":memory:", { admin, provider });
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  function client() {
    let cookie = "";
    return async (route, body, method = body ? "POST" : "GET") => {
      const response = await fetch(origin + route, {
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
    staff = client(),
    other = client();
  const identities = {};
  for (const [role, actor] of Object.entries({ owner, renter, other })) {
    const result = await actor("/api/auth/register", {
      name: role,
      email: role + "@operations.test",
      password: "demo-testing-password",
    });
    assert.equal(result.status, 201);
    identities[role] = result.data.user.id;
  }
  assert.equal(
    (await staff("/api/auth/login", admin)).data.staffRole,
    "administrator",
  );
  const listing = {
    title: "Operations drill",
    price: 25,
    description: "Battery and bits",
    category: "Tools & DIY",
    area: "North",
    delivery_enabled: true,
    delivery_fee: 8,
    delivery_areas: "North",
  };
  const addListing = (changes = {}) =>
    owner("/api/listings", { ...listing, ...changes });
  const id = (await addListing()).data.id;
  const reserve = (body = {}) =>
    renter("/api/bookings", {
      listingId: id,
      start: day(),
      end: day(1),
      message: "Operations test",
      ...body,
    });
  const approve = (bookingId) =>
    owner(`/api/bookings/${bookingId}`, { status: "approved" }, "PATCH");
  const record = (bookingId) => `/api/bookings/${bookingId}/lifecycle`;
  async function completeHandoff(bookingId, phase) {
    const route = record(bookingId);
    for (const actor of [owner, renter])
      assert.equal(
        (await actor(route, { action: "report", phase, checklist })).status,
        200,
      );
    const expectedVersion = (await renter(route)).data[phase].version;
    for (const actor of [owner, renter])
      assert.equal(
        (await actor(route, { action: "confirm", phase, expectedVersion }))
          .status,
        200,
      );
  }
  return {
    owner,
    renter,
    other,
    staff,
    client,
    db,
    origin,
    id,
    identities,
    reserve,
    approve,
    record,
    addListing,
    completeHandoff,
  };
}

test("Stripe test checkout uses signed idempotent events, refund confirmation, reconciliation and owner transfers", async (t) => {
  const calls = [];
  let hostedSnapshot;
  const provider = {
    secret: "fixture-signed-stripe-key",
    origin: "http://localhost:3000",
    accounts: {},
    async request(path, options = {}) {
      calls.push({ path, ...options });
      if (path === "checkout/sessions") {
        const ref = options.fields["metadata[nr_ref]"];
        return {
          id: "cs_test_" + ref,
          url: "https://checkout.stripe.com/test",
        };
      }
      if (path.startsWith("checkout/sessions/")) return hostedSnapshot;
      if (path.startsWith("payment_intents/")) {
        const id = path.slice(16).split("?")[0];
        return {
          id,
          status: "succeeded",
          latest_charge: path.includes("?")
            ? { balance_transaction: { fee: 80, currency: "usd" } }
            : "ch_fixture",
        };
      }
      return {};
    },
  };
  const {
    owner,
    renter,
    other,
    staff,
    origin,
    db,
    identities,
    reserve,
    approve,
    record,
    completeHandoff,
  } = await fixture(t, provider);
  provider.accounts[identities.owner] = "acct_testOwner";
  let sequence = 0;
  const event = (type, object, id = `evt_test_${++sequence}`) => ({
    livemode: false,
    created: Math.floor(Date.now() / 1000),
    id,
    type,
    data: { object },
  });
  async function webhook(payload, valid = true, offset = 0) {
    const raw = JSON.stringify(payload);
    const timestamp = Math.floor(Date.now() / 1000) + offset;
    const signature = createHmac("sha256", provider.secret)
      .update(timestamp + "." + raw)
      .digest("hex");
    return fetch(origin + "/api/payments/stripe/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Stripe-Signature": `t=${timestamp},v1=${valid ? signature : "0".repeat(64)}`,
      },
      body: raw,
    });
  }
  async function pay(booking, intent) {
    const route = `/api/bookings/${booking.id}/checkout`;
    assert.equal((await other(route, {})).status, 404);
    assert.equal((await renter(route, {})).status, 200);
    assert.equal((await renter(route, {})).status, 200);
    const ref = calls.findLast((call) => call.path === "checkout/sessions")
      .fields["metadata[nr_ref]"];
    const unpaid = (await renter(record(booking.id))).data;
    assert.equal(unpaid.payment, "unpaid");
    assert.equal(
      (await renter(record(booking.id), { action: "pay" })).status,
      409,
    );
    const fields = {
      id: "cs_test_" + ref,
      metadata: { nr_ref: ref },
      payment_status: "paid",
      amount_total: booking.total,
      currency: "usd",
      payment_intent: intent,
    };
    assert.equal(
      (await webhook(event("payment_intent.payment_failed", fields), false))
        .status,
      400,
    );
    assert.equal(
      (
        await webhook(
          event("payment_intent.payment_failed", fields),
          true,
          -600,
        )
      ).status,
      400,
    );
    await webhook(event("payment_intent.payment_failed", fields));
    assert.equal(
      (await renter(record(booking.id))).data.providerPayment.state,
      "failed",
    );
    assert.equal((await renter(route, {})).status, 200);
    assert.equal(
      (
        await webhook({
          ...event("checkout.session.completed", fields),
          livemode: true,
        })
      ).status,
      400,
    );
    await webhook(
      event("checkout.session.completed", {
        ...fields,
        payment_status: "unpaid",
      }),
    );
    assert.equal((await renter(record(booking.id))).data.payment, "unpaid");
    await webhook(
      event("checkout.session.completed", { ...fields, amount_total: 1 }),
    );
    assert.equal((await renter(record(booking.id))).data.payment, "unpaid");
    hostedSnapshot = { ...fields, status: "complete" };
    const success = event("checkout.session.completed", fields);
    assert.equal((await webhook(success)).status, 200);
    assert.equal((await webhook(success)).status, 200);
    await webhook(event("checkout.session.expired", fields));
    assert.equal(
      (await renter(record(booking.id))).data.payment,
      "stripe_test_paid",
    );
    return ref;
  }
  const booked = (await reserve()).data;
  assert.equal(
    (await renter(`/api/bookings/${booked.id}/checkout`, {})).status,
    409,
  );
  await approve(booked.id);
  const ref = await pay(booked, "pi_first");
  assert.equal(
    calls.filter((call) => call.path === "checkout/sessions").length,
    1,
  );
  const expiry = Number(
    calls.find((call) => call.path === "checkout/sessions").fields.expires_at,
  );
  assert.ok(expiry * 1000 <= Date.parse(day(2) + "T00:00:00Z"));
  const reconcile = `/api/admin/payments/${booked.id}/reconcile`;
  hostedSnapshot.currency = "eur";
  assert.equal((await staff(reconcile)).data.matches, false);
  hostedSnapshot.currency = "usd";
  const matched = (await staff(reconcile)).data;
  assert.equal(matched.matches, true);
  assert.equal(matched.fee, 80);
  assert.equal(
    (
      await renter(
        `/api/bookings/${booked.id}`,
        { status: "cancelled" },
        "PATCH",
      )
    ).status,
    200,
  );
  assert.equal(
    (await renter(record(booked.id))).data.providerPayment.refund,
    "queued",
  );
  const refundPath = `/api/admin/payments/${booked.id}/refund`;
  assert.equal((await staff(refundPath, {})).status, 200);
  assert.equal((await staff(refundPath, {})).status, 200);
  assert.equal(
    new Set(
      calls
        .filter((call) => call.path === "refunds")
        .map((call) => call.idempotency),
    ).size,
    1,
  );
  db.prepare("UPDATE checkout_attempts SET refund_started=? WHERE ref=?").run(
    Date.now() - 86400000,
    ref,
  );
  assert.equal((await staff(refundPath, {})).status, 409);
  const confirmation = event("refund.updated", {
    id: "re_first",
    metadata: { nr_ref: ref },
    payment_intent: "pi_first",
    status: "succeeded",
    amount: booked.total,
    currency: "usd",
  });
  await webhook(confirmation);
  await webhook(confirmation);
  assert.equal(
    (await renter(record(booked.id))).data.payment,
    "stripe_test_refunded",
  );
  assert.equal((await staff(refundPath, {})).status, 409);

  const again = (await reserve()).data;
  await approve(again.id);
  const nextRef = await pay(again, "pi_second");
  const endpoint = `/api/admin/payments/${again.id}/transfer`;
  assert.equal((await staff(endpoint, {})).status, 409);
  await completeHandoff(again.id, "pickup");
  await completeHandoff(again.id, "return");
  assert.equal(
    (await owner(record(again.id), { action: "complete" })).status,
    200,
  );
  assert.equal((await staff(endpoint, {})).status, 200);
  assert.equal((await staff(endpoint, {})).status, 200);
  assert.equal(
    new Set(
      calls
        .filter((call) => call.path === "transfers")
        .map((call) => call.idempotency),
    ).size,
    1,
  );
  db.prepare("UPDATE owner_transfers SET started=? WHERE ref=?").run(
    Date.now() - 86400000,
    nextRef,
  );
  assert.equal((await staff(endpoint, {})).status, 409);
  await webhook(
    event("transfer.created", {
      id: "tr_fixture",
      metadata: { nr_ref: nextRef },
      destination: "acct_testOwner",
      source_transaction: "ch_fixture",
      currency: "usd",
      amount: again.pricing.ownerProceeds,
    }),
  );
  assert.equal(
    (await owner(record(again.id))).data.providerPayment.payout,
    "confirmed",
  );
  assert.equal((await staff(endpoint, {})).status, 409);

  const late = (await reserve({ start: day(4), end: day(4) })).data;
  await approve(late.id);
  assert.equal(
    (await renter(`/api/bookings/${late.id}/checkout`, {})).status,
    200,
  );
  const lateRef = calls.findLast((call) => call.path === "checkout/sessions")
    .fields["metadata[nr_ref]"];
  db.prepare(
    "UPDATE bookings SET start='2020-01-01',end='2020-01-02' WHERE id=?",
  ).run(late.id);
  const lateEvent = event("checkout.session.completed", {
    id: "cs_test_" + lateRef,
    metadata: { nr_ref: lateRef },
    payment_status: "paid",
    amount_total: late.total,
    currency: "usd",
    payment_intent: "pi_late",
  });
  await webhook(lateEvent);
  await webhook(lateEvent);
  for (const participant of [renter, owner]) {
    const result = (await participant(record(late.id))).data;
    assert.equal(result.status, "cancelled");
    assert.equal(result.payment, "stripe_test_refund_pending");
    assert.equal(result.providerPayment.refund, "queued");
  }
  assert.equal((await renter(record(late.id), { action: "pay" })).status, 409);

  const abandoned = (await reserve({ start: day(5), end: day(5) })).data;
  await approve(abandoned.id);
  const abandonedPath = `/api/bookings/${abandoned.id}`;
  assert.equal((await renter(abandonedPath + "/checkout", {})).status, 200);
  const abandonedRef = calls.findLast(
    (call) => call.path === "checkout/sessions",
  ).fields["metadata[nr_ref]"];
  const cancel = () => renter(abandonedPath, { status: "cancelled" }, "PATCH");
  assert.equal((await cancel()).status, 409);
  assert.equal(
    (await renter(abandonedPath + "/checkout/expire", {})).status,
    200,
  );
  assert.equal((await cancel()).status, 409);
  await webhook(
    event("checkout.session.expired", {
      id: "cs_test_" + abandonedRef,
      metadata: { nr_ref: abandonedRef },
    }),
  );
  assert.equal((await cancel()).status, 200);
  const cancelled = (await renter(record(abandoned.id))).data;
  assert.equal(cancelled.providerPayment.charged, 0);
  assert.equal(cancelled.providerPayment.refunded, 0);
});

test("staff permissions, case triage, claim order and suspension are enforced on the server", async (t) => {
  const { renter, staff, client, reserve, approve, record } = await fixture(t);
  const accounts = {};
  for (const role of ["support", "dispute_specialist", "finance_manager"]) {
    const email = role + "@operations.test";
    const password = "staff-role-fixture-54";
    const result = await staff("/api/admin/staff", {
      role,
      email,
      password,
      name: role,
    });
    assert.equal(result.status, 201);
    const actor = client();
    assert.equal(
      (await actor("/api/auth/login", { email, password })).data.staffRole,
      role,
    );
    accounts[role] = { actor, id: result.data.id, email, password };
  }
  const {
    support,
    finance_manager: finance,
    dispute_specialist: specialist,
  } = accounts;
  assert.equal((await renter("/api/admin/overview")).status, 403);
  assert.equal((await support.actor("/api/admin/staff", {})).status, 403);
  assert.equal((await support.actor("/api/admin/intelligence")).status, 403);
  assert.ok((await finance.actor("/api/admin/intelligence")).status === 200);
  assert.equal(
    (await specialist.actor("/api/admin/review-reports/1", {})).status,
    403,
  );
  const id = (await reserve()).data.id;
  await approve(id);
  const issue = (
    await renter(record(id), {
      action: "issue",
      kind: "other",
      notes: "Needs staff follow-up",
    })
  ).data.issues[0].id;
  const casePath = `/api/admin/cases/${issue}`;
  assert.equal((await finance.actor(casePath)).status, 403);
  assert.equal(
    (
      await support.actor(
        casePath + "/triage",
        { priority: "urgent", assignedTo: finance.id },
        "PATCH",
      )
    ).status,
    400,
  );
  const triage = await support.actor(
    casePath + "/triage",
    { priority: "urgent", deadline: future(-10) },
    "PATCH",
  );
  assert.equal(triage.data.triage.overdue, 1);
  assert.equal((await specialist.actor("/api/admin/claim", {})).data.id, issue);
  assert.equal((await support.actor("/api/admin/claim", {})).status, 404);
  const queue = (await support.actor("/api/admin/overview")).data;
  assert.equal(queue.business, null);
  assert.equal(
    queue.workload.find((row) => row.id === specialist.id).overdue,
    1,
  );
  assert.equal((await renter(record(id))).data.issues[0].triage, undefined);
  await staff(
    `/api/admin/staff/${specialist.id}`,
    { role: "dispute_specialist", active: false },
    "PATCH",
  );
  assert.equal((await specialist.actor(casePath)).status, 401);
  assert.equal(
    (await specialist.actor("/api/auth/login", specialist)).status,
    401,
  );
  assert.equal((await support.actor(casePath)).data.triage.assigned_to, null);
});

test("delivery windows, demand signals, and shortlist use existing reservation and privacy rules", async (t) => {
  const {
    owner,
    renter,
    other,
    staff,
    id,
    reserve,
    approve,
    record,
    addListing,
  } = await fixture(t);
  const strict = (
    await addListing({
      delivery_policy: {
        weekdays: [],
        from: "00:00",
        until: "23:59",
        notice: 2,
      },
    })
  ).data.id;
  const request = {
    listingId: strict,
    fulfillment: "delivery",
    deliveryArea: "North",
  };
  assert.equal((await reserve(request)).status, 409);
  assert.equal(
    (await reserve({ ...request, deliveryAt: future(15) })).status,
    409,
  );
  const booked = (await reserve({ ...request, deliveryAt: future(180) })).data;
  assert.equal(booked.pricing.delivery, 800);
  assert.equal((await approve(booked.id)).status, 200);
  const route = record(booked.id);
  assert.equal((await owner(route)).data.delivery.state, "requested");
  assert.equal(
    (await owner(route, { action: "delivery", state: "preparing" })).status,
    409,
  );
  const proposed = await owner(route, {
    action: "appointment",
    operation: "propose",
    phase: "pickup",
    expectedEvent: null,
    at: booked.pricing.deliveryAt,
    location: "North loading area",
  });
  assert.equal(proposed.status, 200);
  assert.equal(
    (
      await renter(route, {
        action: "appointment",
        operation: "confirm",
        phase: "pickup",
        expectedEvent: proposed.data.schedule.pickup.lastEvent,
      })
    ).data.delivery.state,
    "confirmed",
  );
  await renter(route, { action: "pay" });
  assert.equal(
    (await renter(route, { action: "delivery", state: "preparing" })).status,
    403,
  );
  assert.equal(
    (await owner(route, { action: "delivery", state: "delivered" })).status,
    409,
  );
  for (const state of ["preparing", "out_for_delivery", "delivered"])
    assert.equal(
      (await owner(route, { action: "delivery", state })).data.delivery.state,
      state,
    );
  assert.equal((await renter(route)).data.delivery.history.length, 3);

  await renter("/api/listings?category=Moving&q=private-search-value");
  await renter("/api/listings?category=Moving");
  await renter("/api/demand", { category: "Moving", item: "Dolly" });
  await renter("/api/demand", { category: "Moving", item: "Dolly" });
  const demand = (await owner("/api/demand")).data.find(
    (row) => row.category === "Moving",
  );
  assert.equal(demand.searches, 1);
  assert.deepEqual(demand.requests, [
    { item: "Dolly", count: 1, unlisted: true },
  ]);
  assert.equal(JSON.stringify(demand).includes("private-search-value"), false);
  assert.equal((await staff("/api/admin/intelligence")).data.totalRentals, 1);
  await renter(`/api/saved/${id}`, { saved: true }, "PATCH");
  assert.equal((await renter("/api/saved")).data[0].id, id);
  assert.equal((await other("/api/saved")).data.length, 0);
});

test("profitability compares prices, occupancy and owner costs in cents", () => {
  const base = {
    price: 25,
    days: 20,
    occupancy: 50,
    commission: 10,
    deliveries: 3,
    deliveryFee: 8,
    deliveryCost: 4,
    otherCosts: 20,
  };
  assert.deepEqual(profitability(base), {
    days: 10,
    deliveries: 3,
    gross: 25000,
    commission: 2500,
    delivery: 2400,
    costs: 3200,
    proceeds: 21700,
  });
  assert.equal(
    profitability({ ...base, occupancy: 75, price: 30 }).proceeds,
    39700,
  );
  assert.equal(profitability({ ...base, commission: 101 }), null);
});
