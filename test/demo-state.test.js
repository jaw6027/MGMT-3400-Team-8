import assert from "node:assert/strict";
import { test } from "node:test";
import { makeDemoRequest, readDemoState, writeDemoState } from "../docs/rental-state.js";

test("standalone storage keeps legacy requests and commits cart checkout in one write", (t) => {
  const storage = new Map();
  const writes = [];
  let dropWrites = false;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        if (dropWrites) return;
        storage.set(key, value);
        writes.push(value);
      },
    },
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else delete globalThis.localStorage;
  });
  const a = { listingId: 3, start: "2030-01-01", end: "2030-01-02", total: 2400 };
  const b = { listingId: 4, start: "2030-01-03", end: "2030-01-03", quantity: 1, total: 2000 };
  const c = { listingId: 12, start: "2030-01-04", end: "2030-01-04", quantity: 2, total: 1600 };

  writeDemoState([{ ...a, id: "old-request" }]);
  const state = readDemoState();
  assert.deepEqual(state.requests[0].items[0], { ...a, id: "old-request", quantity: 1 });
  assert.throws(() => makeDemoRequest(state, [a, b]), /already submitted/);
  const request = makeDemoRequest(state, [b, c]);
  assert.equal(request.total, 3600);
  assert.equal(request.status, "Submitted");
  assert.equal(makeDemoRequest(state, [c, b]).id, request.id);
  writeDemoState({ ...state, cart: [b, c] });
  const current = readDemoState();
  const checkedOut = { requests: [...current.requests, request], cart: [] };
  dropWrites = true;
  assert.throws(() => writeDemoState(checkedOut), /could not confirm/);
  assert.deepEqual(readDemoState(), current);
  dropWrites = false;
  const before = writes.length;
  writeDemoState(checkedOut);
  assert.equal(writes.length, before + 1);
  assert.deepEqual(readDemoState(), checkedOut);
  assert.throws(() => makeDemoRequest(readDemoState(), [c]), /already submitted/);
});

test("checkout uses the same itemized demo rates for equipment, fees, tax, deposit and late estimates", async () => {
  const { checkoutPricing } = await import("../docs/pricing.js");
  const quote = checkoutPricing([
    { dailyRate: 2200, quantity: 1, days: 2 },
    { dailyRate: 800, quantity: 2, days: 1 },
    { dailyRate: 3800, quantity: 1, days: 1 },
  ]);
  assert.deepEqual(quote, {
    equipment: 9800, service: 490, delivery: 0, protection: 0, tax: 849,
    deposit: 2500, lateDays: 1, lateFee: 11400, serviceBps: 500, taxBps: 825,
    lateRateBps: 15000, estimatedTotal: 13639, ownerCommission: 1176,
    ownerProceeds: 8624,
  });
  const request = makeDemoRequest({ requests: [], nextOrderNumber: 17 }, [
    { listingId: 1, start: "2030-01-01", end: "2030-01-02", total: 9800 },
  ], { pricing: quote, paymentMethod: "apple" });
  assert.equal(request.orderNumber, "NR-DEMO-0017");
  assert.equal(request.total, quote.estimatedTotal);
  assert.equal(request.paymentMethod, "apple");
  assert.equal(request.pricing.lateFee, 11400);
});
