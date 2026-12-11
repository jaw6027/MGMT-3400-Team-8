import { defaultDelivery, deliveryPolicy, deliveryTime } from "./delivery.js";
import { rentalPricing, demoProtectionFee } from "./public/pricing.js";

const sum = (rows, value) => rows.reduce((total, row) => total + value(row), 0);

export function deliveryFields(body, fail, text) {
  if (
    body.delivery_enabled !== undefined &&
    typeof body.delivery_enabled !== "boolean"
  )
    fail("Choose whether this listing offers delivery.");
  if (!body.delivery_enabled)
    return [0, 0, "", JSON.stringify(defaultDelivery)];
  const amount = Number(body.delivery_fee);
  if (
    body.delivery_fee === "" ||
    body.delivery_fee == null ||
    !Number.isFinite(amount) ||
    amount < 0 ||
    amount > 1000
  )
    fail("Enter a delivery fee from $0 to $1,000.");
  const areas = text(body.delivery_areas, "Delivery areas", 300)
    .split(",")
    .map((area) => area.trim())
    .filter(Boolean);
  if (!areas.length || areas.length > 10)
    fail("Enter up to 10 neighborhoods or ZIP codes separated by commas.");
  return [
    1,
    Math.round(amount * 100),
    areas.join(", "),
    JSON.stringify(deliveryPolicy(body.delivery_policy, fail)),
  ];
}

export function bookingQuote(listing, body, days, commissionBps, fail) {
  const fulfillment = body.fulfillment ?? "pickup";
  if (!["pickup", "delivery"].includes(fulfillment))
    fail("Choose pickup or delivery.");
  if (body.protection !== undefined && typeof body.protection !== "boolean")
    fail("Choose a valid protection option.");
  const deliveryArea =
    fulfillment === "delivery" && typeof body.deliveryArea === "string"
      ? listing.delivery_areas
          .split(", ")
          .find(
            (area) =>
              area.toLowerCase() === body.deliveryArea.trim().toLowerCase(),
          )
      : "";
  if (
    fulfillment === "delivery" &&
    (!listing.delivery_enabled || !deliveryArea)
  )
    fail("Choose a neighborhood or ZIP code served by this owner.", 409);
  const policy =
    fulfillment === "delivery" && listing.delivery_policy
      ? JSON.parse(listing.delivery_policy)
      : defaultDelivery;
  const deliveryAt = fulfillment === "delivery" ? body.deliveryAt || "" : "";
  if (fulfillment === "delivery") {
    if (
      !deliveryAt &&
      (policy.weekdays.length ||
        policy.notice ||
        policy.from !== "00:00" ||
        policy.until !== "23:59")
    )
      fail("Choose a requested delivery time that fits this listing.", 409);
    if (deliveryAt)
      deliveryTime({
        at: deliveryAt,
        start: body.start,
        end: body.end,
        policy,
        fail,
      });
  }
  return {
    ...rentalPricing({
      equipment: listing.price * days,
      commissionBps,
      delivery: fulfillment === "delivery" ? listing.delivery_fee : 0,
      deliveryToOwner: fulfillment === "delivery" ? listing.delivery_fee : 0,
      protection: body.protection ? demoProtectionFee : 0,
    }),
    fulfillment,
    deliveryArea,
    deliveryAt,
    deliveryPolicy: policy,
    protectionSelected: Boolean(body.protection),
  };
}

export function createCommerce(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS payment_events(
      booking_id INTEGER NOT NULL REFERENCES bookings(id),
      kind TEXT NOT NULL CHECK(kind IN ('charge','refund','cancel','earnings')),
      amount INTEGER,
      recorded_at TEXT,
      reconstructed INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(booking_id,kind)
    );
    INSERT OR IGNORE INTO payment_events SELECT id,'charge',total,NULL,1
      FROM bookings WHERE payment IN ('demo_paid','demo_void');
    INSERT OR IGNORE INTO payment_events SELECT id,'refund',total,NULL,1
      FROM bookings WHERE payment='demo_void';
    INSERT OR IGNORE INTO payment_events SELECT id,'cancel',0,NULL,1
      FROM bookings WHERE status='cancelled';
    INSERT OR IGNORE INTO payment_events SELECT id,'earnings',
      CASE WHEN quote IS NOT NULL THEN json_extract(quote,'$.ownerProceeds') ELSE NULL END,NULL,1
      FROM bookings WHERE stage='completed' AND status='approved' AND payment='demo_paid';
  `);
  const add =
    db.prepare(`INSERT OR IGNORE INTO payment_events(booking_id,kind,amount,recorded_at)
    VALUES(?,?,?,CURRENT_TIMESTAMP)`);
  const eventList = db.prepare(`SELECT kind,amount,recorded_at,reconstructed
    FROM payment_events WHERE booking_id=? ORDER BY rowid`);

  function transaction(b) {
    const events = eventList.all(b.id);
    const pricing = b.quote ? JSON.parse(b.quote) : null;
    const charge = events.find((e) => e.kind === "charge");
    const refund = events.find((e) => e.kind === "refund");
    const earnings = events.find((e) => e.kind === "earnings");
    let payout = b.status === "approved" ? "awaiting_completion" : "none";
    if (earnings)
      payout = earnings.amount === null ? "unitemized" : "eligible_demo";
    return {
      reference: `NR-DEMO-${b.id}`,
      mode: "simulation",
      events,
      charged: charge?.amount ?? 0,
      refunded: refund?.amount ?? 0,
      netCollected: (charge?.amount ?? 0) - (refund?.amount ?? 0),
      expectedOwner:
        pricing && b.status === "approved" && !refund
          ? pricing.ownerProceeds
          : null,
      ownerEarned: earnings?.amount ?? null,
      payout,
      completedAt: earnings?.recorded_at ?? null,
    };
  }

  function cancel(b) {
    add.run(b.id, "cancel", 0);
    if (b.payment === "demo_paid") add.run(b.id, "refund", b.total);
  }

  const rentalRows = `SELECT b.*,l.owner_id,l.title AS title
    FROM bookings b JOIN listings l ON l.id=b.listing_id`;
  function combined(b) {
    return {
      id: b.id,
      listing_id: b.listing_id,
      title: b.title,
      start: b.start,
      end: b.end,
      status: b.status,
      stage: b.stage,
      payment: b.payment,
      total: b.total,
      pricing: b.quote ? JSON.parse(b.quote) : null,
      transaction: transaction(b),
    };
  }

  function ownerView(userId, commissionBps, firstDate) {
    const records = db
      .prepare(
        rentalRows + " WHERE b.renter_id=? OR l.owner_id=? ORDER BY b.id DESC",
      )
      .all(userId, userId);
    const history = records.map((b) => ({
      ...combined(b),
      role: b.owner_id === userId ? "owner" : "renter",
    }));
    const owner = history.filter((b) => b.role === "owner");
    const completed = owner.filter(
      (b) => b.stage === "completed" && b.status === "approved",
    );
    const upcoming = owner.filter(
      (b) =>
        b.stage === "reserved" && b.status === "approved" && b.end >= firstDate,
    );
    const trend = new Map(),
      popular = new Map();
    for (const b of completed) {
      const count = popular.get(b.listing_id)?.count ?? 0;
      popular.set(b.listing_id, { title: b.title, count: count + 1 });
      if (!b.transaction.completedAt) continue;
      const month = b.transaction.completedAt.slice(0, 7);
      const previous = trend.get(month) ?? { month, count: 0, earnings: 0 };
      previous.count += 1;
      previous.earnings += b.transaction.ownerEarned ?? 0;
      trend.set(month, previous);
    }

    const listings = db
      .prepare(
        `SELECT id,title,price,paused,available_from,available_until
      FROM listings WHERE owner_id=? AND archived=0 ORDER BY title`,
      )
      .all(userId);
    const forecast = listings.map((listing) => {
      const bookings = records.filter(
        (b) => b.listing_id === listing.id && b.status === "approved",
      );
      const overdue = bookings.some(
        (b) => b.stage === "active" && b.end < firstDate,
      );
      let freeDays = 0;
      for (
        let offset = 0;
        offset < 30 && !listing.paused && !overdue;
        offset++
      ) {
        const day = new Date(Date.parse(firstDate) + offset * 86400000)
          .toISOString()
          .slice(0, 10);
        if (listing.available_from && day < listing.available_from) continue;
        if (listing.available_until && day > listing.available_until) continue;
        if (!bookings.some((b) => b.start <= day && b.end >= day)) freeDays++;
      }
      return {
        id: listing.id,
        title: listing.title,
        price: listing.price,
        freeDays,
      };
    });

    return {
      history,
      commissionBps,
      forecast,
      owner: {
        completed: completed.length,
        upcoming: upcoming.length,
        rentalValue: sum(completed, (b) =>
          b.transaction.netCollected ? (b.pricing?.equipment ?? 0) : 0,
        ),
        commission: sum(completed, (b) =>
          b.transaction.ownerEarned !== null ? (b.pricing?.commission ?? 0) : 0,
        ),
        earned: sum(completed, (b) => b.transaction.ownerEarned ?? 0),
        expected: sum(owner, (b) =>
          b.stage !== "completed" &&
          (b.stage !== "reserved" || b.end >= firstDate)
            ? (b.transaction.expectedOwner ?? 0)
            : 0,
        ),
        unitemized: completed.filter((b) => b.transaction.ownerEarned === null)
          .length,
        popular: [...popular.values()].sort(
          (a, b) => b.count - a.count || a.title.localeCompare(b.title),
        ),
        trend: [...trend.values()].sort((a, b) =>
          b.month.localeCompare(a.month),
        ),
      },
    };
  }

  function business() {
    const raw = db.prepare(rentalRows + " ORDER BY b.id DESC").all();
    const records = raw.map((b) => ({ ...combined(b), renterId: b.renter_id }));
    const completed = records.filter(
      (b) => b.status === "approved" && b.stage === "completed",
    );
    const itemized = completed.filter(
      (b) => b.pricing && b.transaction.netCollected > 0,
    );
    const renters = new Map();
    for (const b of completed)
      renters.set(b.renterId, (renters.get(b.renterId) ?? 0) + 1);
    return {
      completed: completed.length,
      transactionValue: sum(completed, (b) => b.transaction.netCollected),
      commission: sum(itemized, (b) => b.pricing.revenue),
      contribution: sum(itemized, (b) => b.pricing.contribution),
      passThrough: sum(
        itemized,
        (b) => b.pricing.delivery + b.pricing.protection + b.pricing.other,
      ),
      ownerEarned: sum(itemized, (b) => b.transaction.ownerEarned ?? 0),
      charges: sum(records, (b) => b.transaction.charged),
      refunds: sum(records, (b) => b.transaction.refunded),
      inProgress: sum(records, (b) =>
        b.stage !== "completed" ? b.transaction.netCollected : 0,
      ),
      repeatRenters: [...renters.values()].filter((count) => count > 1).length,
      repeatBookings: sum([...renters.values()], (count) =>
        Math.max(0, count - 1),
      ),
      unitemized:
        completed.filter((b) => b.payment === "demo_paid").length -
        itemized.length,
    };
  }

  return {
    transaction,
    cancel,
    ownerView,
    business,
    charge: (b) => add.run(b.id, "charge", b.total),
    earn: (b) =>
      add.run(
        b.id,
        "earnings",
        b.quote ? JSON.parse(b.quote).ownerProceeds : null,
      ),
  };
}
