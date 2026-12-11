export const defaultDelivery = {
  weekdays: [],
  from: "00:00",
  until: "23:59",
  notice: 0,
};

export function deliveryPolicy(value, fail) {
  if (value === undefined) return defaultDelivery;
  const { weekdays, from, until, notice } = value ?? {};
  const clock = (input) =>
    typeof input === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input);
  if (
    !Array.isArray(weekdays) ||
    !weekdays.every((day) => Number.isInteger(day) && day >= 0 && day <= 6) ||
    !clock(from) ||
    !clock(until) ||
    from > until ||
    !Number.isInteger(notice) ||
    notice < 0 ||
    notice > 168
  )
    fail("Enter valid delivery days, UTC hours, and 0 to 168 hours of notice.");
  return { weekdays: [...new Set(weekdays)].sort(), from, until, notice };
}

export function deliveryTime({
  at,
  start,
  end,
  policy,
  fail,
  notice = true,
  now = Date.now(),
}) {
  const time = typeof at === "string" ? Date.parse(at) : NaN;
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/.test(at ?? "") ||
    !Number.isFinite(time) ||
    new Date(time).toISOString() !== at.replace("Z", ":00.000Z")
  )
    fail("Choose a valid delivery time.");
  const day = at.slice(0, 10),
    clock = at.slice(11, 16);
  if (
    day < start ||
    day > end ||
    (policy.weekdays.length &&
      !policy.weekdays.includes(new Date(time).getUTCDay())) ||
    clock < policy.from ||
    clock > policy.until
  )
    fail(
      "Delivery must match the owner's service hours and the reserved dates.",
      409,
    );
  if (time <= now || (notice && time - now < policy.notice * 3600000))
    fail("Choose a future delivery time with enough advance notice.", 409);
}

export function createDelivery(db, fail) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS delivery_events(
      id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id),
      state TEXT NOT NULL, recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS delivery_by_booking ON delivery_events(booking_id,id);
  `);
  const events = db.prepare(
    "SELECT state,recorded_at FROM delivery_events WHERE booking_id=? ORDER BY id",
  );
  function status(b, schedule, quote = b.quote ? JSON.parse(b.quote) : null) {
    if (quote?.fulfillment !== "delivery") return null;
    const history = events.all(b.id);
    const state =
      b.status === "cancelled" || b.status === "declined"
        ? b.status
        : b.stage === "completed"
          ? "completed"
          : b.stage === "returned"
            ? "returned"
            : b.stage === "active"
              ? "delivered"
              : (history.at(-1)?.state ??
                (schedule.pickup.confirmed ? "confirmed" : "requested"));
    return { state, requestedAt: quote.deliveryAt ?? "", history };
  }

  function advance(b, role, state, schedule) {
    if (role !== "owner")
      fail("Only the owner can update delivery progress.", 403);
    const current = status(b, schedule);
    const next = {
      confirmed: "preparing",
      preparing: "out_for_delivery",
      out_for_delivery: "delivered",
    };
    if (
      !current ||
      b.stage !== "reserved" ||
      !schedule.pickup.confirmed ||
      !["demo_paid", "stripe_test_paid"].includes(b.payment) ||
      next[current.state] !== state
    )
      fail(
        "Confirm the drop-off and payment before advancing delivery in order.",
        409,
      );
    const day = new Date().toISOString().slice(0, 10);
    if (state !== "preparing" && (day < b.start || day > b.end))
      fail(
        "Delivery dispatch and drop-off must be within the reserved dates.",
        409,
      );
    db.prepare("INSERT INTO delivery_events(booking_id,state) VALUES(?,?)").run(
      b.id,
      state,
    );
  }
  return { status, advance };
}
