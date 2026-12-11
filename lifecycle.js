import { createDelivery } from "./delivery.js";
import { createPayments } from "./payments.js";
import { createHash } from "node:crypto";
import { createCoordination } from "./coordination.js";
import { createCommerce } from "./commerce.js";

const conditionItems = ["body", "operation", "accessories"];
const itemStates = ["good", "issue", "not_applicable"];

export function createLifecycle(
  db,
  { fail, text, today, validatePhoto, provider },
) {
  const columns = new Set(
    db
      .prepare("PRAGMA table_info(bookings)")
      .all()
      .map((c) => c.name),
  );
  for (const [name, definition] of [
    ["quote", "TEXT"],
    ["approved_at", "TEXT"],
    ["payment", "TEXT NOT NULL DEFAULT 'unpaid'"],
    ["stage", "TEXT NOT NULL DEFAULT 'reserved'"],
  ]) {
    if (!columns.has(name))
      db.exec(`ALTER TABLE bookings ADD COLUMN ${name} ${definition}`);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS condition_reports(
      booking_id INTEGER NOT NULL REFERENCES bookings(id),
      phase TEXT NOT NULL, role TEXT NOT NULL, checklist TEXT NOT NULL,
      notes TEXT NOT NULL, photo TEXT NOT NULL, recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(booking_id,phase,role)
    );
    CREATE TABLE IF NOT EXISTS condition_confirmations(
      booking_id INTEGER NOT NULL REFERENCES bookings(id),
      phase TEXT NOT NULL, role TEXT NOT NULL, confirmed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(booking_id,phase,role)
    );
    CREATE TABLE IF NOT EXISTS damage_issues(
      id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id),
      reporter TEXT NOT NULL, kind TEXT NOT NULL, notes TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending_review', resolution TEXT NOT NULL DEFAULT '',
      proposed_by TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS damage_events(
      id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL REFERENCES damage_issues(id),
      role TEXT NOT NULL, status TEXT NOT NULL, notes TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const issueColumns = db.prepare("PRAGMA table_info(damage_issues)").all();
  if (!issueColumns.some((column) => column.name === "evidence"))
    db.exec(
      "ALTER TABLE damage_issues ADD COLUMN evidence TEXT NOT NULL DEFAULT ''",
    );
  if (!issueColumns.some((column) => column.name === "report_phase"))
    db.exec(
      "ALTER TABLE damage_issues ADD COLUMN report_phase TEXT NOT NULL DEFAULT 'return'",
    );
  db.exec(`
    CREATE INDEX IF NOT EXISTS issues_by_booking ON damage_issues(booking_id);
    CREATE INDEX IF NOT EXISTS events_by_issue ON damage_events(issue_id,id);
  `);
  const coordination = createCoordination(db, { fail, text });
  const commerce = createCommerce(db);
  const payments = createPayments(db, {
    provider,
    fail,
    today,
    onLateCharge: commerce.cancel,
  });
  const delivery = createDelivery(db, fail);
  const issueKinds = [
    "damage",
    "missing_accessory",
    "missing_equipment",
    "late_return",
    "listing_description",
    "handoff_disagreement",
    "other",
  ];

  function inspectionSummary(id, phase) {
    const checked = db
      .prepare(
        "SELECT COUNT(*) AS total FROM condition_reports WHERE booking_id=? AND phase=?",
      )
      .get(id, phase).total;
    const confirmed = confirmations(id, phase).length;
    return { checked, confirmed, revision: `${checked}-${confirmed}` };
  }
  function summary(b) {
    const supportRevision = db
      .prepare(
        `SELECT MAX(e.id) AS revision FROM damage_events e
      JOIN damage_issues i ON i.id=e.issue_id WHERE i.booking_id=? AND i.status<>'resolved'`,
      )
      .get(b.id).revision;
    return {
      ...serialize(b),
      openIssues: openIssueCount(b.id),
      supportRevision,
      schedule: coordination.schedule(b.id),
      delivery: delivery.status(b, coordination.schedule(b.id)),
      inspections: {
        pickup: inspectionSummary(b.id, "pickup"),
        return: inspectionSummary(b.id, "return"),
      },
    };
  }
  function supportQueue(userId) {
    return db
      .prepare(
        `SELECT i.id,i.booking_id,i.reporter,i.kind,i.status,i.created_at,l.title,
      CASE WHEN l.owner_id=? THEN 'owner' ELSE 'renter' END AS viewer_role
      FROM damage_issues i JOIN bookings b ON b.id=i.booking_id JOIN listings l ON l.id=b.listing_id
      WHERE b.renter_id=? OR l.owner_id=? ORDER BY (i.status='resolved'),i.id DESC`,
      )
      .all(userId, userId, userId);
  }
  function reports(id, phase) {
    return db
      .prepare(
        "SELECT role,checklist,notes,photo,recorded_at FROM condition_reports WHERE booking_id=? AND phase=? ORDER BY role",
      )
      .all(id, phase)
      .map((r) => ({ ...r, checklist: JSON.parse(r.checklist) }));
  }
  function confirmations(id, phase) {
    return db
      .prepare(
        "SELECT role,confirmed_at FROM condition_confirmations WHERE booking_id=? AND phase=? ORDER BY role",
      )
      .all(id, phase);
  }
  function reviewVersion(records) {
    return createHash("sha256").update(JSON.stringify(records)).digest("hex");
  }
  function inspection(id, phase) {
    const records = reports(id, phase);
    return {
      reports: records,
      confirmations: confirmations(id, phase),
      version: reviewVersion(records),
    };
  }
  function openIssueCount(id) {
    return db
      .prepare(
        "SELECT COUNT(*) AS total FROM damage_issues WHERE booking_id=? AND status<>'resolved'",
      )
      .get(id).total;
  }
  function issues(id) {
    return db
      .prepare("SELECT * FROM damage_issues WHERE booking_id=? ORDER BY id")
      .all(id);
  }
  function serialize(b) {
    const { quote: snapshot, ...booking } = b;
    return { ...booking, pricing: snapshot ? JSON.parse(snapshot) : null };
  }
  function lookup(id, userId) {
    const b = db
      .prepare(
        `SELECT b.*,l.owner_id,l.title,l.archived,l.care_notes,r.email AS renter_email,o.email AS owner_email
        FROM bookings b JOIN listings l ON l.id=b.listing_id JOIN users r ON r.id=b.renter_id
        JOIN users o ON o.id=l.owner_id WHERE b.id=?`,
      )
      .get(Number(id));
    if (!b || ![b.owner_id, b.renter_id].includes(userId))
      fail("Rental not found.", 404);
    return b;
  }
  function details(b, userId) {
    const { renter_email, owner_email, ...record } = b;
    const approved = b.status === "approved";
    return {
      ...serialize(record),
      transaction: commerce.transaction(b),
      providerPayment: payments.record(b),
      contact:
        approved && renter_email && owner_email
          ? { owner: owner_email, renter: renter_email }
          : null,
      schedule: coordination.schedule(b.id, true),
      delivery: delivery.status(b, coordination.schedule(b.id)),
      role: b.owner_id === userId ? "owner" : "renter",
      pickup: inspection(b.id, "pickup"),
      return: inspection(b.id, "return"),
      issues: issues(b.id).map((issue) => ({
        ...issue,
        history: db
          .prepare(
            "SELECT id,role,status,notes,created_at FROM damage_events WHERE issue_id=? ORDER BY id",
          )
          .all(issue.id),
      })),
    };
  }

  // A BEGIN IMMEDIATE transaction makes authorization, state checks and writes
  // atomic, including the completion check against newly submitted damage reports.
  function mutate(id, userId, body) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const b = lookup(id, userId);
      const role = b.owner_id === userId ? "owner" : "renter";
      if (
        body.action !== "issue_update" &&
        (b.status !== "approved" || b.stage === "completed")
      )
        fail("This rental is closed to updates.", 409);
      switch (body.action) {
        case "pay": {
          if (role !== "renter")
            fail("Only the renter can record demo payment.", 403);
          if (b.stage !== "reserved" || b.end < today())
            fail("This reservation cannot be paid now.", 409);
          if (payments.blocksDemo(b.id))
            fail(
              "Close the Stripe test checkout before using a demo payment.",
              409,
            );
          if (!["unpaid", "demo_paid"].includes(b.payment))
            fail("This rental already uses Stripe test checkout.", 409);
          db.prepare(
            "UPDATE bookings SET payment='demo_paid' WHERE id=? AND payment='unpaid'",
          ).run(b.id);
          commerce.charge(b);
          break;
        }
        case "report": {
          const phase = body.phase;
          checkPhase(b, phase);
          const checklist = body.checklist;
          if (
            !checklist ||
            !conditionItems.every((key) => itemStates.includes(checklist[key]))
          )
            fail("Complete all condition checks.");
          const notes =
            body.notes === "" || body.notes === undefined
              ? ""
              : text(body.notes, "Condition notes", 1000);
          const photo = validatePhoto(body.photo ?? "");
          if (
            conditionItems.some((key) => checklist[key] === "issue") &&
            !notes
          )
            fail("Describe the equipment issue in the notes.");
          const snapshot = Object.fromEntries(
            conditionItems.map((key) => [key, checklist[key]]),
          );
          db.prepare(
            `INSERT INTO condition_reports(booking_id,phase,role,checklist,notes,photo)
            VALUES(?,?,?,?,?,?) ON CONFLICT(booking_id,phase,role)
            DO UPDATE SET checklist=excluded.checklist,notes=excluded.notes,photo=excluded.photo,recorded_at=CURRENT_TIMESTAMP`,
          ).run(b.id, phase, role, JSON.stringify(snapshot), notes, photo);
          db.prepare(
            "DELETE FROM condition_confirmations WHERE booking_id=? AND phase=?",
          ).run(b.id, phase);
          break;
        }
        case "confirm": {
          const phase = body.phase;
          checkPhase(b, phase);
          const records = reports(b.id, phase);
          if (records.length !== 2)
            fail(
              "Both condition records are required before confirmation.",
              409,
            );
          if (body.expectedVersion !== reviewVersion(records))
            fail(
              "Condition records changed. Refresh and review both records before confirming.",
              409,
            );
          if (
            phase === "pickup" &&
            db
              .prepare(
                "SELECT id FROM bookings WHERE listing_id=? AND id<>? AND stage='active'",
              )
              .get(b.listing_id, b.id)
          )
            fail("This equipment is still out on another rental.", 409);
          db.prepare(
            "INSERT OR IGNORE INTO condition_confirmations(booking_id,phase,role) VALUES(?,?,?)",
          ).run(b.id, phase, role);
          if (confirmations(b.id, phase).length === 2)
            db.prepare("UPDATE bookings SET stage=? WHERE id=?").run(
              phase === "pickup" ? "active" : "returned",
              b.id,
            );
          break;
        }
        case "delivery":
          delivery.advance(b, role, body.state, coordination.schedule(b.id));
          break;
        case "appointment": {
          const schedule = coordination.schedule(b.id);
          if (
            body.phase === "pickup" &&
            ["out_for_delivery", "delivered"].includes(
              delivery.status(b, schedule)?.state,
            )
          )
            fail(
              "The drop-off can no longer be rescheduled after dispatch.",
              409,
            );
          coordination.change(b, role, body);
          break;
        }
        case "issue": {
          if (!issueKinds.includes(body.kind)) fail("Choose an issue type.");
          const notes = text(body.notes, "Issue description", 1000);
          const evidence = validatePhoto(body.evidence ?? "");
          const { lastInsertRowid } = db
            .prepare(
              "INSERT INTO damage_issues(booking_id,reporter,kind,notes,evidence,report_phase) VALUES(?,?,?,?,?,?)",
            )
            .run(
              b.id,
              role,
              body.kind,
              notes,
              evidence,
              b.stage === "reserved" ? "pre_pickup" : "return",
            );
          recordIssueEvent(lastInsertRowid, role, "pending_review", notes);
          break;
        }
        case "issue_update":
          changeIssue(b.id, role, body);
          break;
        case "complete": {
          if (b.stage !== "returned")
            fail("Both parties must confirm the return first.", 409);
          if (openIssueCount(b.id))
            fail(
              "Resolve all open support cases before completing this rental.",
              409,
            );
          const returnConcerns = reports(b.id, "return").filter((r) =>
            Object.values(r.checklist).includes("issue"),
          );
          const documented = issues(b.id);
          if (
            returnConcerns.some(
              (r) =>
                !documented.some(
                  (issue) =>
                    issue.reporter === r.role &&
                    issue.report_phase === "return" &&
                    [
                      "damage",
                      "missing_accessory",
                      "missing_equipment",
                    ].includes(issue.kind),
                ),
            )
          )
            fail(
              "Each party that noted a return issue must file a report before completion.",
              409,
            );
          db.prepare("UPDATE bookings SET stage='completed' WHERE id=?").run(
            b.id,
          );
          if (b.payment === "demo_paid") commerce.earn(b);
          break;
        }
        default:
          fail("Choose a valid rental action.");
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return details(lookup(id, userId), userId);
  }

  function checkPhase(b, phase) {
    if (phase === "pickup") {
      const quote = b.quote ? JSON.parse(b.quote) : null;
      if (quote?.deliveryAt && !coordination.schedule(b.id).pickup.confirmed)
        fail(
          "Confirm the requested drop-off before recording delivery condition.",
          409,
        );
      if (
        b.stage !== "reserved" ||
        !["demo_paid", "stripe_test_paid"].includes(b.payment) ||
        today() < b.start ||
        today() > b.end
      )
        fail("Pickup requires demo payment and an agreed rental date.", 409);
    } else if (phase !== "return" || b.stage !== "active") {
      fail("Return inspection requires an active rental.", 409);
    }
  }

  function recordIssueEvent(id, role, status, notes) {
    db.prepare(
      "INSERT INTO damage_events(issue_id,role,status,notes) VALUES(?,?,?,?)",
    ).run(id, role, status, notes);
  }

  function changeIssue(bookingId, role, body) {
    const issue = db
      .prepare("SELECT * FROM damage_issues WHERE booking_id=? AND id=?")
      .get(bookingId, Number(body.issueId));
    if (!issue) fail("Issue not found.", 404);
    if (issue.status === "resolved")
      fail("This issue is already resolved.", 409);
    if (body.expectedEvent !== undefined) {
      const latest = db
        .prepare("SELECT MAX(id) AS id FROM damage_events WHERE issue_id=?")
        .get(issue.id).id;
      if (body.expectedEvent !== latest)
        fail("The case changed. Refresh and review the latest update.", 409);
    }
    const { status } = body;
    let notes,
      resolution = "",
      proposedBy = null;
    if (status === "resolved") {
      if (!issue.proposed_by || issue.proposed_by === role)
        fail("The other party must accept a proposed resolution.", 409);
      if (body.expectedResolution !== issue.resolution)
        fail(
          "The proposal changed. Reload and review the current resolution.",
          409,
        );
      notes = resolution = issue.resolution;
    } else if (status === "propose_resolution") {
      notes = resolution = text(body.notes, "Proposed resolution", 1000);
      proposedBy = role;
    } else if (["under_investigation", "disputed"].includes(status)) {
      notes = text(body.notes, "Issue update", 1000);
    } else {
      fail("Choose a valid issue status.");
    }
    const nextStatus =
      status === "propose_resolution" ? "under_investigation" : status;
    db.prepare(
      "UPDATE damage_issues SET status=?,resolution=?,proposed_by=? WHERE id=?",
    ).run(nextStatus, resolution, proposedBy, issue.id);
    recordIssueEvent(issue.id, role, status, notes);
  }

  return {
    commerce,
    payments,
    lookup,
    details,
    mutate,
    summary,
    supportQueue,
    coordination,
  };
}
