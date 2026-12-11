import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export function stripeSandbox(env = process.env) {
  const key = env.NEIGHBORRENT_STRIPE_TEST_KEY;
  const secret = env.NEIGHBORRENT_STRIPE_WEBHOOK_SECRET;
  const origin = env.NEIGHBORRENT_PAYMENT_ORIGIN;
  if (!key && !secret && !origin) return null;
  if (!/^sk_test_/.test(key) || !/^whsec_/.test(secret) || !origin)
    throw new Error(
      "Stripe sandbox requires a test secret key, webhook signing secret, and application origin.",
    );
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname)
      ))
  )
    throw new Error(
      "Configure a canonical HTTPS payment origin, or a localhost origin for tests.",
    );
  const accounts = JSON.parse(
    env.NEIGHBORRENT_STRIPE_TEST_OWNER_ACCOUNTS || "{}",
  );
  if (
    !accounts ||
    Array.isArray(accounts) ||
    typeof accounts !== "object" ||
    Object.entries(accounts).some(
      ([id, account]) =>
        !/^\d+$/.test(id) || !/^acct_[A-Za-z0-9]+$/.test(account),
    )
  )
    throw new Error(
      "Configure test owner accounts as a JSON object mapping user IDs to Stripe account IDs.",
    );
  return {
    secret,
    origin,
    accounts,
    async request(path, { fields, idempotency } = {}) {
      let response;
      try {
        response = await fetch("https://api.stripe.com/v1/" + path, {
          method: fields ? "POST" : "GET",
          headers: {
            Authorization: "Bearer " + key,
            ...(idempotency ? { "Idempotency-Key": idempotency } : {}),
            ...(fields
              ? { "Content-Type": "application/x-www-form-urlencoded" }
              : {}),
          },
          body: fields ? new URLSearchParams(fields) : undefined,
          signal: AbortSignal.timeout(12000),
        });
      } catch {
        throw Object.assign(
          new Error(
            "Stripe test request could not be confirmed. Retry safely.",
          ),
          { status: 502 },
        );
      }
      if (!response.ok)
        throw Object.assign(
          new Error(
            "Stripe test request did not complete. Check the provider dashboard before retrying.",
          ),
          { status: 502 },
        );
      return response.json();
    },
  };
}

export function verifyStripeEvent(raw, header, secret, now = Date.now()) {
  if (!Buffer.isBuffer(raw) || typeof header !== "string") return null;
  const fields = header.split(",").map((entry) => entry.trim().split("="));
  const timestamp = fields.find(([key]) => key === "t")?.[1];
  if (
    !/^\d+$/.test(timestamp ?? "") ||
    Math.abs(now / 1000 - Number(timestamp)) > 300
  )
    return null;
  const digest = createHmac("sha256", secret)
    .update(timestamp + ".")
    .update(raw)
    .digest();
  if (
    !fields.some(
      ([key, value]) =>
        key === "v1" &&
        /^[a-f0-9]{64}$/.test(value ?? "") &&
        timingSafeEqual(digest, Buffer.from(value, "hex")),
    )
  )
    return null;
  try {
    const event = JSON.parse(raw.toString());
    return event.livemode === false && typeof event.id === "string"
      ? event
      : null;
  } catch {
    return null;
  }
}

const reservationDeadline = (end) => Date.parse(end + "T00:00:00Z") + 86400000;
const checkoutExpiry = (created, end) =>
  Math.floor(Math.min(reservationDeadline(end), created + 23 * 3600000) / 1000);

export function createPayments(db, { provider, fail, today, onLateCharge }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS checkout_attempts(
      ref TEXT PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id),
      session_id TEXT UNIQUE, url TEXT, state TEXT NOT NULL DEFAULT 'initiated',
      intent_id TEXT UNIQUE, refund_id TEXT UNIQUE, refund_state TEXT,
      fee INTEGER, created INTEGER NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS checkout_by_booking ON checkout_attempts(booking_id,created);
    CREATE TABLE IF NOT EXISTS owner_transfers(
      ref TEXT PRIMARY KEY REFERENCES checkout_attempts(ref), destination TEXT NOT NULL, source TEXT NOT NULL,
      amount INTEGER NOT NULL, transfer_id TEXT UNIQUE, state TEXT NOT NULL DEFAULT 'queued',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS provider_events(
      id TEXT PRIMARY KEY, type TEXT NOT NULL, ref TEXT, received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  for (const [table, column] of [
    ["checkout_attempts", "refund_started"],
    ["owner_transfers", "started"],
  ]) {
    if (
      !db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .some((entry) => entry.name === column)
    )
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER`);
  }
  const retryWindow = 23 * 3600000;
  function retryDeadline(started) {
    if (started !== null && Date.now() - started >= retryWindow)
      fail(
        "The provider retry window ended. Reconcile the transaction before any retry.",
        409,
      );
  }
  const newest = db.prepare(
    "SELECT * FROM checkout_attempts WHERE booking_id=? ORDER BY rowid DESC LIMIT 1",
  );
  const byRef = db.prepare("SELECT * FROM checkout_attempts WHERE ref=?");
  const transferFor = db.prepare("SELECT * FROM owner_transfers WHERE ref=?");
  const active = (row) =>
    row && ["initiated", "open", "failed"].includes(row.state);
  function atomic(action) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = action();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  function record(b) {
    const a = newest.get(b.id);
    if (!a && !provider) return null;
    // Provider URLs are returned only by the authenticated renter's checkout endpoint.
    return {
      enabled: Boolean(provider),
      state: a?.state ?? null,
      refund: a?.refund_state ?? null,
      fee: a?.fee ?? null,
      charged: a?.state === "paid" ? b.total : 0,
      refunded: a?.refund_state === "succeeded" ? b.total : 0,
      payout:
        (a && transferFor.get(a.ref)?.state) ??
        (b.payment === "stripe_test_paid" && b.stage === "completed"
          ? "eligible_test"
          : "not_eligible"),
      history: a
        ? db
            .prepare(
              `SELECT a.state,a.refund_state,a.updated_at,
        (SELECT COUNT(*) FROM provider_events e WHERE e.ref=a.ref) AS verified_events
        FROM checkout_attempts a WHERE a.booking_id=? ORDER BY a.rowid DESC`,
            )
            .all(b.id)
        : [],
    };
  }

  function ensureProvider() {
    if (!provider)
      fail("Stripe test checkout is disabled in this environment.", 503);
  }
  async function checkout(id, actorId) {
    ensureProvider();
    const { a, b } = atomic(() => {
      const b = db
        .prepare("SELECT * FROM bookings WHERE id=? AND renter_id=?")
        .get(id, actorId);
      if (!b) fail("Rental not found.", 404);
      if (
        b.status !== "approved" ||
        b.stage !== "reserved" ||
        b.payment !== "unpaid" ||
        b.end < today()
      )
        fail("This reservation is not eligible for checkout.", 409);
      let a = newest.get(b.id);
      if (!active(a)) {
        const created = Date.now();
        if (checkoutExpiry(created, b.end) * 1000 - created < 31 * 60000)
          fail(
            "Too little time remains in this reservation for Stripe test checkout.",
            409,
          );
        const ref = randomUUID();
        db.prepare(
          "INSERT INTO checkout_attempts(ref,booking_id,created) VALUES(?,?,?)",
        ).run(ref, b.id, created);
        a = byRef.get(ref);
      } else if (!a.session_id && Date.now() - a.created >= retryWindow) {
        fail("Checkout requires staff reconciliation before retry.", 409);
      }
      return { a, b };
    });

    if (a.url) return { url: a.url };
    const back = provider.origin + "/#rental/" + b.id + "/payment";
    const session = await provider.request("checkout/sessions", {
      idempotency: "nr-checkout-" + a.ref,
      fields: {
        mode: "payment",
        expires_at: String(checkoutExpiry(a.created, b.end)),
        success_url: back,
        cancel_url: back,
        "payment_method_types[0]": "card",
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": "usd",
        "line_items[0][price_data][unit_amount]": String(b.total),
        "line_items[0][price_data][product_data][name]":
          "NeighborRent reservation #" + b.id,
        "metadata[nr_ref]": a.ref,
        "payment_intent_data[metadata][nr_ref]": a.ref,
      },
    });
    if (
      !/^cs_test_/.test(session.id ?? "") ||
      !/^https:\/\/checkout\.stripe\.com\//.test(session.url ?? "")
    )
      fail("Unexpected Stripe test checkout response.", 502);
    db.prepare(
      `UPDATE checkout_attempts SET session_id=COALESCE(session_id,?),url=?,
      state=CASE WHEN state='initiated' THEN 'open' ELSE state END WHERE ref=?`,
    ).run(session.id, session.url, a.ref);
    return { url: session.url };
  }

  async function expire(id, actorId) {
    ensureProvider();
    const b = db
      .prepare("SELECT id FROM bookings WHERE id=? AND renter_id=?")
      .get(id, actorId);
    const a = b && newest.get(id);
    if (!a?.session_id || !active(a))
      fail("No open checkout session can be expired.", 409);
    await provider.request(
      "checkout/sessions/" + encodeURIComponent(a.session_id) + "/expire",
      { fields: {}, idempotency: "nr-expire-" + a.ref },
    );
  }

  function webhook(raw, signature) {
    ensureProvider();
    const event = verifyStripeEvent(raw, signature, provider.secret);
    if (!event) fail("Invalid Stripe test webhook signature or mode.", 400);
    return atomic(() => {
      const object = event.data?.object;
      const ref = object?.metadata?.nr_ref;
      const fresh = db
        .prepare(
          "INSERT OR IGNORE INTO provider_events(id,type,ref) VALUES(?,?,?)",
        )
        .run(
          event.id,
          event.type ?? "unknown",
          typeof ref === "string" ? ref : null,
        );
      if (!fresh.changes || typeof ref !== "string") return;
      const a = byRef.get(ref);
      if (!a) return;
      const b = db
        .prepare("SELECT * FROM bookings WHERE id=?")
        .get(a.booking_id);
      const sessionMatches =
        /^cs_test_/.test(object.id ?? "") &&
        (!a.session_id || a.session_id === object.id);
      if (
        event.type === "checkout.session.completed" &&
        sessionMatches &&
        active(a) &&
        b.status === "approved" &&
        b.payment === "unpaid" &&
        Number.isSafeInteger(event.created) &&
        event.created > 0 &&
        object.payment_status === "paid" &&
        object.amount_total === b.total &&
        object.currency === "usd" &&
        /^pi_/.test(object.payment_intent ?? "")
      ) {
        db.prepare(
          `UPDATE checkout_attempts SET session_id=?,intent_id=?,state='paid',updated_at=CURRENT_TIMESTAMP WHERE ref=?`,
        ).run(object.id, object.payment_intent, a.ref);
        if (event.created * 1000 >= reservationDeadline(b.end)) {
          db.prepare(
            "UPDATE checkout_attempts SET refund_state='queued' WHERE ref=?",
          ).run(a.ref);
          db.prepare(
            "UPDATE bookings SET status='cancelled',payment='stripe_test_refund_pending' WHERE id=?",
          ).run(b.id);
          onLateCharge(b);
        } else {
          db.prepare(
            "UPDATE bookings SET payment='stripe_test_paid' WHERE id=?",
          ).run(b.id);
        }
      } else if (
        event.type === "checkout.session.expired" &&
        sessionMatches &&
        active(a)
      ) {
        db.prepare(
          "UPDATE checkout_attempts SET state='expired',updated_at=CURRENT_TIMESTAMP WHERE ref=?",
        ).run(a.ref);
      } else if (event.type === "payment_intent.payment_failed" && active(a)) {
        db.prepare(
          "UPDATE checkout_attempts SET state='failed',updated_at=CURRENT_TIMESTAMP WHERE ref=?",
        ).run(a.ref);
      } else if (
        ["transfer.created", "transfer.reversed"].includes(event.type)
      ) {
        const pending = transferFor.get(ref);
        if (
          pending &&
          pending.destination === object.destination &&
          pending.source === object.source_transaction &&
          pending.amount === object.amount &&
          object.currency === "usd" &&
          /^tr_/.test(object.id ?? "") &&
          (!pending.transfer_id || pending.transfer_id === object.id)
        ) {
          const state =
            event.type === "transfer.reversed"
              ? object.reversed
                ? "reversed"
                : "partially_reversed"
              : "confirmed";
          if (
            pending.state !== "reversed" &&
            (pending.state !== "partially_reversed" || state !== "confirmed")
          )
            db.prepare(
              "UPDATE owner_transfers SET state=?,transfer_id=?,updated_at=CURRENT_TIMESTAMP WHERE ref=?",
            ).run(state, object.id, ref);
        }
      } else if (
        ["refund.created", "refund.updated", "refund.failed"].includes(
          event.type,
        ) &&
        a.state === "paid" &&
        a.refund_state &&
        b.status === "cancelled" &&
        object.payment_intent === a.intent_id &&
        object.amount === b.total &&
        object.currency === "usd" &&
        /^re_/.test(object.id ?? "") &&
        (!a.refund_id || object.id === a.refund_id) &&
        [
          "pending",
          "succeeded",
          "failed",
          "canceled",
          "requires_action",
        ].includes(object.status) &&
        !["succeeded", "failed", "canceled"].includes(a.refund_state)
      ) {
        db.prepare(
          `UPDATE checkout_attempts SET refund_id=?,refund_state=?,updated_at=CURRENT_TIMESTAMP WHERE ref=?`,
        ).run(object.id, object.status, a.ref);
        if (object.status === "succeeded")
          db.prepare(
            "UPDATE bookings SET payment='stripe_test_refunded' WHERE id=?",
          ).run(b.id);
      }
    });
  }

  function beforeCancel(b) {
    const a = newest.get(b.id);
    if (active(a))
      fail(
        "Close the Stripe test checkout and wait for its expiry confirmation before cancelling.",
        409,
      );
    if (a?.state === "paid")
      db.prepare(
        "UPDATE checkout_attempts SET refund_state='queued',updated_at=CURRENT_TIMESTAMP WHERE ref=? AND refund_state IS NULL",
      ).run(a.ref);
  }

  async function refund(id) {
    ensureProvider();
    const a = newest.get(id);
    const b = db.prepare("SELECT * FROM bookings WHERE id=?").get(id);
    if (
      !a ||
      b?.status !== "cancelled" ||
      !["queued", "submitted"].includes(a.refund_state)
    )
      fail("No eligible test refund is queued.", 409);
    retryDeadline(a.refund_started);
    db.prepare(
      "UPDATE checkout_attempts SET refund_started=COALESCE(refund_started,?) WHERE ref=?",
    ).run(Date.now(), a.ref);
    const response = await provider.request("refunds", {
      idempotency: "nr-refund-" + a.ref,
      fields: {
        payment_intent: a.intent_id,
        amount: String(b.total),
        "metadata[nr_ref]": a.ref,
      },
    });
    db.prepare(
      `UPDATE checkout_attempts SET refund_state='submitted',refund_id=COALESCE(refund_id,?),updated_at=CURRENT_TIMESTAMP
      WHERE ref=? AND refund_state='queued'`,
    ).run(/^re_/.test(response.id ?? "") ? response.id : null, a.ref);
  }

  async function reconcile(id) {
    ensureProvider();
    const a = newest.get(id);
    if (!a?.session_id) fail("No Stripe test session to reconcile.", 404);
    const session = await provider.request(
      "checkout/sessions/" + encodeURIComponent(a.session_id),
    );
    const { total } = db
      .prepare("SELECT total FROM bookings WHERE id=?")
      .get(id);
    const sessionMatches =
      session.id === a.session_id &&
      session.metadata?.nr_ref === a.ref &&
      session.currency === "usd" &&
      session.amount_total === total &&
      (!a.intent_id || session.payment_intent === a.intent_id);
    let fee = null;
    if (a.intent_id && sessionMatches) {
      const intent = await provider.request(
        "payment_intents/" +
          encodeURIComponent(a.intent_id) +
          "?expand%5B%5D=latest_charge.balance_transaction",
      );
      const balance = intent.latest_charge?.balance_transaction;
      if (
        intent.id === a.intent_id &&
        balance?.currency === "usd" &&
        Number.isSafeInteger(balance.fee)
      ) {
        fee = balance.fee;
        db.prepare("UPDATE checkout_attempts SET fee=? WHERE ref=?").run(
          fee,
          a.ref,
        );
      }
    }
    const providerPaid = session.payment_status === "paid";
    const localPaid = a.state === "paid";
    const refund = a.refund_id
      ? await provider.request("refunds/" + encodeURIComponent(a.refund_id))
      : null;
    const transfer = transferFor.get(a.ref);
    const remoteTransfer = transfer?.transfer_id
      ? await provider.request(
          "transfers/" + encodeURIComponent(transfer.transfer_id),
        )
      : null;
    const transferMatches = remoteTransfer
      ? remoteTransfer.id === transfer.transfer_id &&
        remoteTransfer.destination === transfer.destination &&
        remoteTransfer.source_transaction === transfer.source &&
        remoteTransfer.amount === transfer.amount &&
        remoteTransfer.currency === "usd" &&
        (remoteTransfer.reversed
          ? "reversed"
          : remoteTransfer.amount_reversed
            ? "partially_reversed"
            : "confirmed") === transfer.state
      : !transfer;
    return {
      local: a.state,
      provider: session.status,
      providerPaid,
      matches:
        sessionMatches &&
        providerPaid === localPaid &&
        (session.status !== "expired" || a.state === "expired") &&
        (refund
          ? refund.id === a.refund_id &&
            refund.status === a.refund_state &&
            refund.payment_intent === a.intent_id &&
            refund.amount === total &&
            refund.currency === "usd"
          : !a.refund_state) &&
        transferMatches,
      fee,
    };
  }

  async function transfer(id) {
    ensureProvider();
    const a = newest.get(id);
    const b = db
      .prepare(
        `SELECT b.*,l.owner_id FROM bookings b JOIN listings l ON l.id=b.listing_id WHERE b.id=?`,
      )
      .get(id);
    if (
      !a ||
      b?.status !== "approved" ||
      b.stage !== "completed" ||
      b.payment !== "stripe_test_paid" ||
      a.refund_state
    )
      fail("This rental is not eligible for a Stripe test transfer.", 409);
    const amount = b.quote ? JSON.parse(b.quote).ownerProceeds : null;
    const destination = provider.accounts?.[b.owner_id];
    if (!destination || !Number.isSafeInteger(amount) || amount <= 0)
      fail(
        "A configured owner test account and positive itemized proceeds are required.",
        409,
      );

    let pending = transferFor.get(a.ref);
    if (!pending) {
      const intent = await provider.request(
        "payment_intents/" + encodeURIComponent(a.intent_id),
      );
      if (
        intent.id !== a.intent_id ||
        intent.status !== "succeeded" ||
        !/^ch_/.test(intent.latest_charge ?? "")
      )
        fail(
          "Reconcile the provider charge before releasing a test transfer.",
          409,
        );
      db.prepare(
        "INSERT OR IGNORE INTO owner_transfers(ref,destination,source,amount) VALUES(?,?,?,?)",
      ).run(a.ref, destination, intent.latest_charge, amount);
      pending = transferFor.get(a.ref);
    }
    if (!["queued", "submitted"].includes(pending.state))
      fail("The test transfer has already been confirmed or reversed.", 409);
    retryDeadline(pending.started);
    db.prepare(
      "UPDATE owner_transfers SET started=COALESCE(started,?) WHERE ref=?",
    ).run(Date.now(), a.ref);
    const response = await provider.request("transfers", {
      idempotency: "nr-transfer-" + a.ref,
      fields: {
        amount: String(pending.amount),
        currency: "usd",
        destination: pending.destination,
        source_transaction: pending.source,
        "metadata[nr_ref]": a.ref,
      },
    });
    db.prepare(
      "UPDATE owner_transfers SET state='submitted',transfer_id=COALESCE(transfer_id,?),updated_at=CURRENT_TIMESTAMP WHERE ref=? AND state='queued'",
    ).run(/^tr_/.test(response.id ?? "") ? response.id : null, a.ref);
  }

  function queue() {
    return db
      .prepare(
        `SELECT a.booking_id,a.session_id,a.state,a.refund_state,a.fee,a.updated_at,b.total,b.stage,b.status,b.payment,l.owner_id,t.state AS transfer_state
      FROM checkout_attempts a JOIN bookings b ON b.id=a.booking_id JOIN listings l ON l.id=b.listing_id
      LEFT JOIN owner_transfers t ON t.ref=a.ref
      WHERE a.rowid=(SELECT MAX(c.rowid) FROM checkout_attempts c WHERE c.booking_id=a.booking_id)
      ORDER BY a.rowid DESC LIMIT 100`,
      )
      .all()
      .map(({ owner_id, ...row }) => ({
        ...row,
        canTransfer:
          Boolean(provider?.accounts?.[owner_id]) &&
          row.stage === "completed" &&
          row.status === "approved" &&
          row.payment === "stripe_test_paid" &&
          !row.refund_state &&
          [null, "queued", "submitted"].includes(row.transfer_state),
      }));
  }

  return {
    record,
    checkout,
    expire,
    webhook,
    beforeCancel,
    refund,
    reconcile,
    transfer,
    queue,
    blocksDemo: (id) => Boolean(active(newest.get(id))),
  };
}
