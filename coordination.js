import { defaultDelivery, deliveryTime } from "./delivery.js";
const phases = ["pickup", "return"];
const reminderHours = 24;

export function createCoordination(db, { fail, text }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS appointment_events(
      id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id),
      phase TEXT NOT NULL, role TEXT NOT NULL, action TEXT NOT NULL,
      proposal_id INTEGER REFERENCES appointment_events(id),
      appointment_at TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS appointments_by_booking ON appointment_events(booking_id, id);
    CREATE TABLE IF NOT EXISTS notification_reads(
      user_id INTEGER NOT NULL REFERENCES users(id), notification_key TEXT NOT NULL,
      PRIMARY KEY(user_id, notification_key)
    );
  `);
  const history = db.prepare(
    "SELECT * FROM appointment_events WHERE booking_id=? ORDER BY id",
  );
  const insert = db.prepare(`INSERT INTO appointment_events
    (booking_id,phase,role,action,proposal_id,appointment_at,location,notes) VALUES(?,?,?,?,?,?,?,?)`);

  function schedule(id, includeHistory = false) {
    const records = history.all(id);
    return Object.fromEntries(
      phases.map((phase) => {
        const events = records.filter((event) => event.phase === phase);
        const latest = events.at(-1);
        const lastAcceptance = events.findLast(
          (event) => event.action === "confirm",
        );
        return [
          phase,
          {
            confirmed: lastAcceptance
              ? events.find((event) => event.id === lastAcceptance.proposal_id)
              : null,
            proposal: latest?.action === "propose" ? latest : null,
            status: latest?.action ?? "unscheduled",
            lastEvent: latest?.id ?? null,
            changesRequestedBy:
              latest?.action === "request_changes" ? latest.role : null,
            ...(includeHistory ? { history: events } : {}),
          },
        ];
      }),
    );
  }

  // Called inside the booking transaction so a stale approval/cancellation,
  // schedule change or completed handoff cannot race an appointment update.
  function change(b, role, body) {
    const { phase, operation } = body;
    if (
      !phases.includes(phase) ||
      !["propose", "confirm", "request_changes"].includes(operation)
    )
      fail("Choose a valid appointment action.");
    if (
      phase === "pickup"
        ? b.stage !== "reserved"
        : !["reserved", "active"].includes(b.stage)
    )
      fail("This handoff can no longer be rescheduled.", 409);
    const state = schedule(b.id);
    const current = state[phase];
    if (body.expectedEvent !== current.lastEvent)
      fail(
        "The schedule changed. Refresh and review the latest arrangement.",
        409,
      );

    if (operation === "propose") {
      const { at } = body;
      validateTime(b, phase, at, state);
      const quote = b.quote ? JSON.parse(b.quote) : null;
      if (phase === "pickup" && quote?.fulfillment === "delivery")
        deliveryTime({
          at,
          start: b.start,
          end: b.end,
          policy: quote.deliveryPolicy ?? defaultDelivery,
          fail,
        });
      const location = text(body.location, "Handoff location", 250);
      const notes = body.notes
        ? text(body.notes, "Handoff instructions", 1000)
        : "";
      insert.run(b.id, phase, role, operation, null, at, location, notes);
      return;
    }

    const proposal = current.proposal;
    if (!proposal || proposal.role === role)
      fail("Only the other party can respond to the current proposal.", 409);
    if (operation === "confirm")
      validateTime(b, phase, proposal.appointment_at, state);
    const notes =
      operation === "request_changes"
        ? text(body.notes, "Requested changes", 1000)
        : "";
    insert.run(b.id, phase, role, operation, proposal.id, "", "", notes);
  }

  function validateTime(b, phase, at, state) {
    if (
      typeof at !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(at) ||
      !Number.isFinite(Date.parse(at)) ||
      new Date(at).toISOString() !== at.replace("Z", ":00.000Z")
    )
      fail("Enter a valid date and time in UTC.");
    const date = at.slice(0, 10);
    if (date < b.start || date > b.end)
      fail("Choose a time within the approved reservation dates.", 409);
    if (Date.parse(at) <= Date.now())
      fail("Choose an appointment in the future.", 409);
    const quote = b.quote ? JSON.parse(b.quote) : null;
    if (phase === "pickup" && quote?.fulfillment === "delivery")
      deliveryTime({
        at,
        start: b.start,
        end: b.end,
        policy: quote.deliveryPolicy ?? defaultDelivery,
        fail,
        notice: false,
      });
    const counterpart =
      state[phase === "pickup" ? "return" : "pickup"].confirmed?.appointment_at;
    if (
      counterpart &&
      (phase === "pickup" ? at >= counterpart : at <= counterpart)
    )
      fail(
        "Pickup must be before the confirmed return. Adjust the other appointment first if needed.",
        409,
      );
  }

  function notifications(userId, bookings, now = Date.now()) {
    const output = [];
    const reads = new Set(
      db
        .prepare(
          "SELECT notification_key FROM notification_reads WHERE user_id=?",
        )
        .all(userId)
        .map((entry) => entry.notification_key),
    );
    for (const b of bookings) {
      const owner = b.owner_id === userId;
      const role = owner ? "owner" : "renter";
      const add = (
        kind,
        label,
        task,
        priority = 2,
        instance = "",
        detail = "",
      ) => {
        const key = `${b.id}:${kind}:${instance}`;
        output.push({
          key,
          bookingId: b.id,
          title: b.title,
          label,
          detail,
          task,
          priority,
          read: reads.has(key),
        });
      };
      if (b.openIssues)
        add(
          "support",
          `${b.openIssues} unresolved support ${b.openIssues === 1 ? "case" : "cases"}`,
          "support",
          0,
          b.supportRevision,
        );
      if (
        b.status === "pending" &&
        owner &&
        b.start >= new Date(now).toISOString().slice(0, 10)
      )
        add("review", "Review booking request", "overview", 1);
      if (b.status !== "approved") continue;
      if (!owner && b.approved_at)
        add("approved", "Reservation approved", "overview", 4, b.approved_at);
      if (b.stage === "completed") continue;
      const nowDay = new Date(now).toISOString().slice(0, 10);
      if (b.stage === "reserved" && b.payment === "unpaid" && b.end >= nowDay)
        add(
          "payment",
          owner ? "Awaiting renter demo payment" : "Demo payment pending",
          "payment",
          owner ? 3 : 1,
        );
      for (const phase of phases) {
        if (phase === "pickup" && b.stage !== "reserved") continue;
        if (phase === "return" && !["reserved", "active"].includes(b.stage))
          continue;
        const slot = b.schedule[phase];
        const deadline = slot.confirmed?.appointment_at;
        if (
          slot.proposal &&
          slot.proposal.role !== role &&
          Date.parse(slot.proposal.appointment_at) > now
        )
          add(
            phase + "-proposal",
            `Review ${phase} proposal`,
            "coordination",
            1,
            slot.proposal.id,
            slot.proposal.appointment_at,
          );
        if (
          slot.changesRequestedBy &&
          slot.changesRequestedBy !== role &&
          b.end >= nowDay
        )
          add(
            phase + "-changes",
            `Review ${phase} change request`,
            "coordination",
            2,
            slot.lastEvent,
          );
        if (!deadline) continue;
        const hours = (Date.parse(deadline) - now) / 3600000;
        if (hours >= 0 && hours <= reminderHours)
          add(
            phase + "-soon",
            phase === "pickup"
              ? "Pickup within 24 hours"
              : "Return due within 24 hours",
            "coordination",
            1,
            slot.confirmed.id,
            deadline,
          );
      }
      if (
        b.stage === "reserved" &&
        ["demo_paid", "stripe_test_paid"].includes(b.payment) &&
        b.start <= nowDay &&
        b.end >= nowDay &&
        b.inspections.pickup.confirmed < 2
      )
        add(
          "pickup-check",
          "Finish pickup condition checks",
          "pickup",
          1,
          b.inspections.pickup.revision,
        );
      if (b.stage === "active") {
        const confirmed = b.schedule.return.confirmed;
        if (
          confirmed
            ? Date.parse(confirmed.appointment_at) < now
            : b.end < nowDay
        )
          add(
            "overdue",
            "Equipment return is overdue",
            "return",
            0,
            confirmed?.id ?? b.end,
          );
        add(
          "return-check",
          "Finish return condition checks",
          "return",
          2,
          b.inspections.return.revision,
        );
      }
    }
    return output.sort(
      (a, b) =>
        Number(a.read) - Number(b.read) ||
        a.priority - b.priority ||
        b.bookingId - a.bookingId,
    );
  }

  function read(userId, key) {
    db.prepare("INSERT OR IGNORE INTO notification_reads VALUES(?,?)").run(
      userId,
      key,
    );
  }

  return { schedule, change, notifications, read };
}
