import { createOperations } from "./operations.js";
export function createTrust(db, { fail, text, passwordHash, matches, admin }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS staff_accounts(user_id INTEGER PRIMARY KEY REFERENCES users(id));
    CREATE TABLE IF NOT EXISTS profile_bios(user_id INTEGER PRIMARY KEY REFERENCES users(id), bio TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS reviews(
      id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id),
      author_id INTEGER NOT NULL REFERENCES users(id), subject_id INTEGER NOT NULL REFERENCES users(id),
      subject_role TEXT NOT NULL, stars INTEGER NOT NULL CHECK(stars BETWEEN 1 AND 5),
      body TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(booking_id,author_id)
    );
    CREATE INDEX IF NOT EXISTS reviews_by_subject ON reviews(subject_id,hidden);
    CREATE TABLE IF NOT EXISTS review_reports(
      id INTEGER PRIMARY KEY, review_id INTEGER NOT NULL REFERENCES reviews(id),
      reporter_id INTEGER NOT NULL REFERENCES users(id), notes TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', decided_by INTEGER REFERENCES users(id),
      decision_note TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(review_id,reporter_id)
    );
    CREATE TABLE IF NOT EXISTS staff_case_events(
      id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL REFERENCES damage_issues(id),
      admin_id INTEGER NOT NULL REFERENCES users(id), action TEXT NOT NULL,
      notes TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS staff_events_by_case ON staff_case_events(issue_id,id);
  `);
  let adminId = null;
  const adminEmail = admin?.email?.trim().toLowerCase();
  if (adminEmail || admin?.password) {
    if (
      !adminEmail ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail) ||
      typeof admin.password !== "string" ||
      admin.password.length < 16 ||
      admin.password.length > 128
    )
      throw new Error(
        "Staff setup requires a dedicated email and a password of 16 to 128 characters.",
      );
    db.exec("BEGIN IMMEDIATE");
    try {
      const existing = db
        .prepare(
          `SELECT u.id,u.password,s.user_id AS staff
        FROM users u LEFT JOIN staff_accounts s ON s.user_id=u.id WHERE email=?`,
        )
        .get(adminEmail);
      if (existing && !existing.staff)
        throw new Error(
          "The configured staff email belongs to an existing customer. Use a dedicated staff email.",
        );
      if (existing) {
        if (!matches(admin.password, existing.password))
          throw new Error(
            "Staff credentials do not match the provisioned account.",
          );
        adminId = existing.id;
      } else {
        adminId = Number(
          db
            .prepare("INSERT INTO users(name,email,password) VALUES(?,?,?)")
            .run(
              "NeighborRent support",
              adminEmail,
              passwordHash(admin.password),
            ).lastInsertRowid,
        );
        db.prepare("INSERT INTO staff_accounts(user_id) VALUES(?)").run(
          adminId,
        );
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const operations = createOperations(db, {
    fail,
    text,
    passwordHash,
    bootstrap: adminId,
  });
  const isAdmin = (user) => operations.role(user) === "administrator";

  const verified = `b.status='approved' AND b.stage='completed'
    AND NOT EXISTS(SELECT 1 FROM damage_issues i WHERE i.booking_id=b.id AND i.status<>'resolved')`;

  db.exec(`CREATE VIEW IF NOT EXISTS equipment_rental_reviews AS
    SELECT r.id,b.listing_id,r.stars,r.body,r.created_at,u.name AS author,b.payment
    FROM reviews r
    JOIN bookings b ON b.id=r.booking_id AND b.renter_id=r.author_id
    JOIN users u ON u.id=r.author_id
    WHERE r.subject_role='owner' AND r.hidden=0 AND ${verified}`);

  function equipmentReviews(listingId) {
    return db.prepare(`SELECT id,stars,body,author,substr(created_at,1,10) AS posted,payment
      FROM equipment_rental_reviews WHERE listing_id=? ORDER BY id DESC LIMIT 30`).all(listingId);
  }

  function reviewableRental(listingId, actorId) {
    if (!actorId) return null;
    return db.prepare(`SELECT b.id FROM bookings b
      WHERE b.listing_id=? AND b.renter_id=? AND ${verified}
        AND NOT EXISTS(SELECT 1 FROM reviews r WHERE r.booking_id=b.id AND r.author_id=b.renter_id)
      ORDER BY b.id DESC LIMIT 1`).get(listingId, actorId)?.id ?? null;
  }

  function profile(id) {
    const person = db
      .prepare(
        `SELECT u.id,u.name,COALESCE(p.bio,'') AS bio FROM users u
      LEFT JOIN profile_bios p ON p.user_id=u.id
      WHERE u.id=? AND NOT EXISTS(SELECT 1 FROM staff_accounts s WHERE s.user_id=u.id)`,
      )
      .get(Number(id));
    if (!person) fail("Profile not found.", 404);
    const activity = db
      .prepare(
        `SELECT
      COUNT(CASE WHEN l.owner_id=? THEN 1 END) AS owned,
      COUNT(CASE WHEN b.renter_id=? THEN 1 END) AS rented
      FROM bookings b JOIN listings l ON l.id=b.listing_id WHERE ${verified} AND (l.owner_id=? OR b.renter_id=?)`,
      )
      .get(person.id, person.id, person.id, person.id);
    const stats = db
      .prepare(
        `SELECT COUNT(*) AS count, AVG(r.stars) AS average
      FROM reviews r JOIN bookings b ON b.id=r.booking_id
      WHERE r.subject_id=? AND r.hidden=0 AND ${verified}`,
      )
      .get(person.id);
    const reviews = db
      .prepare(
        `SELECT r.id,r.subject_role,r.stars,r.body,substr(r.created_at,1,10) AS posted,
      u.name AS author,r.author_id AS authorId,1 AS verified FROM reviews r JOIN users u ON u.id=r.author_id
      JOIN bookings b ON b.id=r.booking_id WHERE r.subject_id=? AND r.hidden=0 AND ${verified}
      ORDER BY r.id DESC LIMIT 30`,
      )
      .all(person.id);
    return { ...person, ...activity, ...stats, reviews };
  }

  function saveBio(userId, value) {
    profile(userId);
    const bio = value === "" ? "" : text(value, "Profile bio", 400);
    db.prepare(
      `INSERT INTO profile_bios VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET bio=excluded.bio`,
    ).run(userId, bio);
    return profile(userId);
  }

  function written(bookingId, actorId) {
    return (
      db
        .prepare(
          "SELECT id,stars,body FROM reviews WHERE booking_id=? AND author_id=?",
        )
        .get(bookingId, actorId) ?? null
    );
  }

  function writeReview(b, actorId, body) {
    const rating = body.stars;
    if (!Number.isInteger(rating) || rating < 1 || rating > 5)
      fail("Choose a rating from 1 to 5 stars.");
    const message = text(body.body, "Review", 1000);
    const subjectId = b.owner_id === actorId ? b.renter_id : b.owner_id;
    const subjectRole = b.owner_id === actorId ? "renter" : "owner";
    const result = db
      .prepare(
        `INSERT INTO reviews(booking_id,author_id,subject_id,subject_role,stars,body)
      SELECT b.id,?,?,?,?,? FROM bookings b WHERE b.id=? AND ${verified}
      ON CONFLICT(booking_id,author_id) DO NOTHING`,
      )
      .run(actorId, subjectId, subjectRole, rating, message, b.id);
    if (!result.changes)
      fail(
        "Reviews require a completed rental and one review per participant.",
        409,
      );
    return written(b.id, actorId);
  }

  function reportReview(id, userId, body) {
    const review = db
      .prepare(
        `SELECT r.author_id FROM reviews r JOIN bookings b ON b.id=r.booking_id
      WHERE r.id=? AND r.hidden=0 AND ${verified}`,
      )
      .get(Number(id));
    if (!review) fail("Review not found.", 404);
    if (review.author_id === userId)
      fail("You cannot report your own review.", 403);
    const result = db
      .prepare(
        "INSERT OR IGNORE INTO review_reports(review_id,reporter_id,notes) VALUES(?,?,?)",
      )
      .run(Number(id), userId, text(body.notes, "Report reason", 500));
    if (!result.changes) fail("You already reported this review.", 409);
  }

  function staffQueue() {
    return db
      .prepare(
        `SELECT d.id,d.booking_id,d.kind,d.reporter,d.status,d.created_at,
      l.title,COALESCE((SELECT e.action FROM staff_case_events e WHERE e.issue_id=d.id
        AND e.action IN ('escalated','cleared') ORDER BY e.id DESC LIMIT 1),'') AS escalation
      FROM damage_issues d JOIN bookings b ON b.id=d.booking_id JOIN listings l ON l.id=b.listing_id
      WHERE d.status<>'resolved' ORDER BY (escalation='escalated') DESC,d.id DESC`,
      )
      .all()
      .map((row) => ({ ...row, ...operations.caseMeta(row.id) }))
      .sort(
        (a, b) =>
          b.overdue - a.overdue ||
          ["urgent", "high", "normal", "low"].indexOf(a.priority) -
            ["urgent", "high", "normal", "low"].indexOf(b.priority),
      );
  }

  function staffCase(id) {
    const issue = db
      .prepare(
        `SELECT d.*,l.title,b.start,b.end,b.stage,b.status AS reservation_status
      FROM damage_issues d JOIN bookings b ON b.id=d.booking_id JOIN listings l ON l.id=b.listing_id WHERE d.id=?`,
      )
      .get(Number(id));
    if (!issue) fail("Support case not found.", 404);
    return {
      ...issue,
      triage: operations.caseMeta(issue.id),
      assignees: operations.caseStaff(),
      history: db
        .prepare(
          "SELECT role,status,notes,created_at FROM damage_events WHERE issue_id=? ORDER BY id",
        )
        .all(issue.id),
      staff: db
        .prepare(
          "SELECT e.action,e.notes,e.created_at,u.name AS actor FROM staff_case_events e JOIN users u ON u.id=e.admin_id WHERE e.issue_id=? ORDER BY e.id",
        )
        .all(issue.id),
      inspections: db
        .prepare(
          `SELECT phase,role,checklist,notes,photo,recorded_at
        FROM condition_reports WHERE booking_id=? ORDER BY phase,role`,
        )
        .all(issue.booking_id),
    };
  }

  function staffUpdate(id, actorId, body) {
    const update = staffCase(id);
    if (!["note", "proposal", "escalated", "cleared"].includes(body.action))
      fail("Choose a staff action.");
    db.prepare(
      "INSERT INTO staff_case_events(issue_id,admin_id,action,notes) VALUES(?,?,?,?)",
    ).run(
      update.id,
      actorId,
      body.action,
      text(body.notes, "Staff notes", 1000),
    );
    return staffCase(id);
  }

  function moderationQueue() {
    return db
      .prepare(
        `SELECT f.id,f.notes,f.created_at,r.body,r.stars,r.hidden FROM review_reports f
      JOIN reviews r ON r.id=f.review_id WHERE f.status='pending' ORDER BY f.id DESC`,
      )
      .all();
  }

  function moderate(id, actorId, body) {
    if (!["dismiss", "hide"].includes(body.action))
      fail("Choose a moderation action.");
    const notes = text(body.notes, "Moderation rationale", 500);
    db.exec("BEGIN IMMEDIATE");
    try {
      const report = db
        .prepare(
          "SELECT review_id FROM review_reports WHERE id=? AND status='pending'",
        )
        .get(Number(id));
      if (!report) fail("Open review report not found.", 404);
      if (body.action === "hide") {
        db.prepare("UPDATE reviews SET hidden=1 WHERE id=?").run(
          report.review_id,
        );
        db.prepare(
          "UPDATE review_reports SET status='hidden',decided_by=?,decision_note=? WHERE review_id=? AND status='pending'",
        ).run(actorId, notes, report.review_id);
      } else {
        db.prepare(
          "UPDATE review_reports SET status='dismissed',decided_by=?,decision_note=? WHERE id=?",
        ).run(actorId, notes, Number(id));
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return {
    isAdmin,
    operations,
    reservedEmail: (email) => email === adminEmail,
    profile,
    saveBio,
    written,
    writeReview,
    equipmentReviews,
    reviewableRental,
    reportReview,
    staffQueue,
    staffCase,
    staffUpdate,
    moderationQueue,
    moderate,
  };
}
