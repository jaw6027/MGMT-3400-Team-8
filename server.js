import locationDirectory from "./docs/us-locations.json" with { type: "json" };
import { createLocationSearch } from "./docs/location-search.js";
import { distanceOrigin, locateListing, milesBetween } from "./docs/geo.js";
import { createIntelligence, equipment } from "./intelligence.js";
import { stripeSandbox } from "./payments.js";
import express from "express";
import { DatabaseSync } from "node:sqlite";
import {
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import demoCatalog from "./docs/catalog.json" with { type: "json" };
import { fileURLToPath } from "node:url";
import path from "node:path";
import { bookingQuote, deliveryFields } from "./commerce.js";
import { createTrust } from "./trust.js";
import { createLifecycle } from "./lifecycle.js";

export const categories = [
  "Cleaning",
  "Lawn & garden",
  "Tools & DIY",
  "Moving",
  "Parties & events",
  "Outdoor adventure",
  ...new Set(demoCatalog.map((item) => item.category)),
];
const locationSearch = createLocationSearch(locationDirectory, demoCatalog);
const demoEmails = ["owner@example.com", "renter@example.com"];
const isDemoEmail = (email) => demoEmails.includes(email);
const hash = (value) => createHash("sha256").update(value).digest("hex");
function passwordHash(password) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}
function matches(password, stored) {
  const [salt, key] = stored.split(":");
  return timingSafeEqual(
    scryptSync(password, salt, 64),
    Buffer.from(key, "hex"),
  );
}
function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}
const today = () => new Date().toISOString().slice(0, 10);
function dates(start, end) {
  const valid = (x) =>
    typeof x === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(x) &&
    Number.isFinite(Date.parse(x)) &&
    new Date(x).toISOString().slice(0, 10) === x;
  if (!valid(start) || !valid(end) || start < today() || end < start)
    fail("Choose valid rental dates starting today or later.");
  const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
  if (days > 30) fail("Rentals can be up to 30 days.");
  return days;
}
function validDate(value) {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
function validatePhoto(photo) {
  if (typeof photo !== "string") fail("Choose a JPEG, PNG, or WebP photo.");
  if (photo) {
    const match =
      /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(photo);
    if (!match) fail("Choose a JPEG, PNG, or WebP photo.");
    const bytes = Buffer.from(match[2], "base64");
    const signatures = {
      jpeg: bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])),
      png: bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
      webp:
        bytes.subarray(0, 4).toString() === "RIFF" &&
        bytes.subarray(8, 12).toString() === "WEBP",
    };
    if (bytes.length > 2 * 1024 * 1024) fail("Photo must be 2 MB or smaller.");
    if (!signatures[match[1]])
      fail("This photo does not match its image format.");
  }
  return photo;
}
function listingFields(b) {
  const title = text(b.title, "Title", 100),
    category = text(b.category, "Category", 60),
    area = text(b.area, "Area", 80),
    description = text(b.description, "Description", 2000),
    price = Number(b.price);
  if (!categories.includes(category)) fail("Choose a category.");
  if (!Number.isFinite(price) || price < 1 || price > 10000)
    fail("Daily price must be between $1 and $10,000.");
  const from = b.available_from || "",
    until = b.available_until || "";
  if (
    (from && !validDate(from)) ||
    (until && !validDate(until)) ||
    (from && until && until < from)
  )
    fail("Choose a valid availability window.");
  const photo = b.photo || "";
  validatePhoto(photo);
  if (b.paused !== undefined && typeof b.paused !== "boolean")
    fail("Invalid listing availability.");
  const pickupZip = b.pickup_zip ?? "";
  if (typeof pickupZip !== "string" || (pickupZip && (!/^\d{5}$/.test(pickupZip) || !locationSearch.find(pickupZip).length))) fail("Enter a recognized five-digit pickup ZIP code, or leave it blank.");
  return [
    title,
    category,
    area,
    Math.round(price * 100),
    description,
    photo,
    from,
    until,
    b.paused ? 1 : 0,
    b.care_notes ? text(b.care_notes, "Equipment care notes", 1000) : "",
    ...deliveryFields(b, fail, text),
    pickupZip,
  ];
}
function unavailable(listing, start, end) {
  return (
    listing.archived ||
    listing.paused ||
    (listing.available_from && start < listing.available_from) ||
    (listing.available_until && end > listing.available_until)
  );
}
function text(value, label, max = 200) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max)
    fail(`${label} is required (up to ${max} characters).`);
  return value.trim();
}
export function createApp(
  filename = process.env.DATABASE_PATH || "data/marketplace.sqlite",
  {
    production = process.env.NODE_ENV === "production",
    seedDemo = process.env.SEED_DEMO === undefined
      ? !production
      : process.env.SEED_DEMO === "true",
    appOrigin = process.env.NEIGHBORRENT_APP_ORIGIN,
    trustProxy = process.env.NEIGHBORRENT_TRUST_PROXY,
    provider = stripeSandbox(),
    admin = {
      email: process.env.NEIGHBORRENT_ADMIN_EMAIL,
      password: process.env.NEIGHBORRENT_ADMIN_PASSWORD,
    },
  } = {},
) {
  if (production || appOrigin) {
    let url;
    try {
      url = new URL(appOrigin);
    } catch {}
    if (
      url?.origin !== appOrigin ||
      !url ||
      (production
        ? url.protocol !== "https:"
        : !["http:", "https:"].includes(url.protocol))
    )
      throw new Error(
        "Set NEIGHBORRENT_APP_ORIGIN to the canonical application origin (HTTPS in production), with no path or trailing slash.",
      );
  }
  if (production && provider && provider.origin !== appOrigin)
    throw new Error(
      "The Stripe test return origin must match NEIGHBORRENT_APP_ORIGIN in production.",
    );
  if (filename !== ":memory:")
    mkdirSync(path.dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec(
    "PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;",
  );
  db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL,email TEXT UNIQUE NOT NULL,password TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER REFERENCES users(id),expires INTEGER);
  CREATE TABLE IF NOT EXISTS listings(id INTEGER PRIMARY KEY,owner_id INTEGER REFERENCES users(id),title TEXT,category TEXT,area TEXT,price INTEGER,description TEXT,demo INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS bookings(id INTEGER PRIMARY KEY,listing_id INTEGER REFERENCES listings(id),renter_id INTEGER REFERENCES users(id),start TEXT,end TEXT,total INTEGER,message TEXT,status TEXT DEFAULT 'pending',created TEXT DEFAULT CURRENT_TIMESTAMP);`);
  const countDemoAccounts = () =>
    db
      .prepare("SELECT COUNT(*) AS count FROM users WHERE email IN (?,?)")
      .get(...demoEmails).count;
  if (production && !seedDemo && countDemoAccounts()) {
    db.close();
    throw new Error(
      "The database contains shared demo accounts. Use a separate clean production DATABASE_PATH.",
    );
  }
  // Additive migrations preserve existing accounts, equipment, and booking history.
  const columns = new Set(
    db
      .prepare("PRAGMA table_info(listings)")
      .all()
      .map((c) => c.name),
  );
  for (const [name, type] of [
    ["pickup_zip", "TEXT NOT NULL DEFAULT ''"],
    ["photo", "TEXT NOT NULL DEFAULT ''"],
    ["available_from", "TEXT NOT NULL DEFAULT ''"],
    ["available_until", "TEXT NOT NULL DEFAULT ''"],
    ["paused", "INTEGER NOT NULL DEFAULT 0"],
    ["archived", "INTEGER NOT NULL DEFAULT 0"],
    ["care_notes", "TEXT NOT NULL DEFAULT ''"],
    ["delivery_enabled", "INTEGER NOT NULL DEFAULT 0"],
    ["delivery_fee", "INTEGER NOT NULL DEFAULT 0"],
    ["delivery_areas", "TEXT NOT NULL DEFAULT ''"],
    ["delivery_policy", "TEXT NOT NULL DEFAULT ''"],
  ]) {
    if (!columns.has(name))
      db.exec(`ALTER TABLE listings ADD COLUMN ${name} ${type}`);
  }
  const commissionBps = Number(process.env.MARKETPLACE_COMMISSION_BPS ?? 1200);
  if (
    !Number.isInteger(commissionBps) ||
    commissionBps < 0 ||
    commissionBps > 10000
  )
    throw new Error(
      "MARKETPLACE_COMMISSION_BPS must be an integer from 0 to 10000.",
    );
  const lifecycle = createLifecycle(db, {
    fail,
    text,
    today,
    validatePhoto,
    provider,
  });
  if (seedDemo && !db.prepare("SELECT id FROM users LIMIT 1").get()) {
    const insert = db.prepare(
      "INSERT INTO users(name,email,password) VALUES(?,?,?)",
    );
    insert.run(
      "Alex · Demo owner",
      "owner@example.com",
      passwordHash("DemoRental3400!"),
    );
    insert.run(
      "Jordan · Demo renter",
      "renter@example.com",
      passwordHash("DemoRental3400!"),
    );
    const add = db.prepare(
      "INSERT INTO listings(owner_id,title,category,area,price,description,photo,demo) VALUES(1,?,?,?,?,?,?,1)",
    );
    for (const item of demoCatalog) {
      const photo = item.image.endsWith(".webp")
        ? "data:image/webp;base64," + readFileSync(new URL("./docs/images/" + item.image, import.meta.url)).toString("base64")
        : "";
      const area = item.area.includes(item.city) ? item.area : `${item.area}, ${item.city}`;
      add.run(item.title, item.category, area, item.price, item.description, photo);
    }
  }
  if (!columns.has("pickup_zip")) {
    const locateDemo = db.prepare("UPDATE listings SET pickup_zip=? WHERE demo=1 AND title=? AND area=? AND pickup_zip=''");
    for (const item of demoCatalog) {
      const area = item.area.includes(item.city) ? item.area : `${item.area}, ${item.city}`;
      locateDemo.run(item.zip, item.title, area);
    }
  }
  const demoAvailable = seedDemo && countDemoAccounts() === demoEmails.length;
  const trust = createTrust(db, { fail, text, passwordHash, matches, admin });
  const intelligence = createIntelligence(db, fail);
  const app = express();
  app.disable("x-powered-by");
  if (trustProxy) app.set("trust proxy", trustProxy);
  app.post(
    "/api/payments/stripe/webhook",
    express.raw({ type: "application/json", limit: "256kb" }),
    (req, res) => {
      lifecycle.payments.webhook(req.body, req.get("stripe-signature"));
      res.json({ received: true });
    },
  );
  app.use(express.json({ limit: "3mb" }));
  app.use((req, res, next) => {
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Referrer-Policy", "same-origin");
    if (req.path.startsWith("/api/")) res.set("Cache-Control", "no-store");
    if (
      !["GET", "HEAD"].includes(req.method) &&
      req.get("origin") &&
      req.get("origin") !==
        (appOrigin ?? `${req.protocol}://${req.get("host")}`)
    )
      return res
        .status(403)
        .json({ error: "Cross-site requests are not allowed." });
    if (
      req.path.startsWith("/api/") &&
      ["POST", "PATCH"].includes(req.method)
    ) {
      if (
        (Number(req.get("content-length")) > 0 ||
          req.get("transfer-encoding")) &&
        !req.is("application/json")
      )
        fail("Send a JSON request body.", 415);
      req.body ??= {};
      if (typeof req.body !== "object" || Array.isArray(req.body))
        fail("Send a JSON object.");
    }
    next();
  });
  app.use((req, res, next) => {
    const token = req.headers.cookie
      ?.split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith("session="))
      ?.slice(8);
    if (token)
      req.user = db
        .prepare(
          "SELECT u.id,u.name,u.email FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token=? AND s.expires>?",
        )
        .get(hash(token), Date.now());
    if (
      req.user &&
      (trust.operations.disabled(req.user.id) ||
        (!demoAvailable && isDemoEmail(req.user.email)))
    )
      req.user = undefined;
    next();
  });
  const auth = (req, res, next) =>
    req.user
      ? next()
      : res.status(401).json({ error: "Please sign in to continue." });
  function session(res, id) {
    const token = randomBytes(32).toString("hex");
    db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
      hash(token),
      id,
      Date.now() + 604800000,
    );
    res.cookie("session", token, {
      httpOnly: true,
      sameSite: "lax",
      secure: production,
      maxAge: 604800000,
    });
  }
  const attempts = new Map();
  app.use("/api/auth", (req, res, next) => {
    const now = Date.now(),
      key = req.ip,
      entry = attempts.get(key);
    if (!entry || entry.until < now)
      attempts.set(key, { count: 1, until: now + 600000 });
    else if (++entry.count > 40)
      return res
        .status(429)
        .json({ error: "Too many attempts. Try again in 10 minutes." });
    if (attempts.size > 10000)
      for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
    next();
  });
  app.get("/api/me", (req, res) =>
    res.json({
      user: req.user || null,
      categories,
      equipment,
      commissionBps,
      isAdmin: trust.isAdmin(req.user),
      staffRole: trust.operations.role(req.user),
      demoAvailable,
    }),
  );
  app.post("/api/auth/register", (req, res) => {
    const name = text(req.body.name, "Name", 80),
      email = text(req.body.email, "Email", 200).toLowerCase(),
      password = req.body.password;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("Enter a valid email.");
    if (
      typeof password !== "string" ||
      password.length < 10 ||
      password.length > 128
    )
      fail("Use a password between 10 and 128 characters.");
    if (
      isDemoEmail(email) ||
      trust.reservedEmail(email) ||
      db.prepare("SELECT id FROM users WHERE email=?").get(email)
    )
      fail("An account with this email already exists.");
    const { lastInsertRowid: id } = db
      .prepare("INSERT INTO users(name,email,password) VALUES(?,?,?)")
      .run(name, email, passwordHash(password));
    session(res, Number(id));
    res.status(201).json({ user: { id: Number(id), name, email } });
  });
  app.post("/api/auth/login", (req, res) => {
    const email = text(req.body.email, "Email", 200).toLowerCase(),
      password = req.body.password,
      user = db.prepare("SELECT * FROM users WHERE email=?").get(email);
    if (
      typeof password !== "string" ||
      password.length > 128 ||
      !user ||
      (!demoAvailable && isDemoEmail(user.email)) ||
      !matches(password, user.password) ||
      trust.operations.disabled(user.id)
    )
      fail("Email or password is incorrect.", 401);
    session(res, user.id);
    res.json({
      user: { id: user.id, name: user.name, email: user.email },
      isAdmin: trust.isAdmin(user),
      staffRole: trust.operations.role(user),
    });
  });
  app.post("/api/logout", (req, res) => {
    const token = req.headers.cookie
      ?.split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith("session="))
      ?.slice(8);
    if (token)
      db.prepare("DELETE FROM sessions WHERE token=?").run(hash(token));
    res.clearCookie("session", {
      httpOnly: true,
      sameSite: "lax",
      secure: production,
    });
    res.json({ ok: true });
  });
  const overdue = db.prepare(
    "SELECT 1 FROM bookings WHERE listing_id=? AND stage='active' AND end<date('now')",
  );
  const listingSelect = `SELECT l.*,u.name AS owner,
    COALESCE(r.review_count,0) AS review_count,r.review_average
    FROM listings l JOIN users u ON u.id=l.owner_id
    LEFT JOIN (
      SELECT listing_id,COUNT(*) AS review_count,AVG(stars) AS review_average
      FROM equipment_rental_reviews GROUP BY listing_id
    ) r ON r.listing_id=l.id`;
  const sampleReview = (item) => item.demo
    ? demoCatalog.find((sample) => sample.id === item.id && sample.title === item.title)?.sampleReview
    : undefined;
  app.get("/api/listings", (req, res) => {
    const {
      q = "",
      category = "",
      area = "",
      max = "",
      start = "",
      end = "",
      sort = "newest",
      near = "",
      radius = "",
    } = req.query;
    if (
      [q, category, area, max, start, end, sort, near, radius].some(
        (x) => typeof x !== "string",
      )
    )
      fail("Invalid search.");
    let origin = null;
    if (near || radius || sort === "nearest") {
      if (!near.trim() || ![5, 10, 25, 50, 100].includes(Number(radius))) fail("Choose a city or ZIP and a distance of 5, 10, 25, 50, or 100 miles.");
      try { origin = distanceOrigin(locationSearch, near); } catch (error) { fail(error.message); }
    }
    let sql =
        listingSelect +
        " WHERE l.archived=0 AND l.paused=0 AND (l.available_until='' OR l.available_until>=date('now')) AND (l.title LIKE ? OR l.description LIKE ? OR l.category LIKE ?) AND l.area LIKE ?",
      args = [`%${q.trim()}%`, `%${q.trim()}%`, `%${q.trim()}%`, `%${area.trim()}%`];
    if (category) {
      sql += " AND l.category=?";
      args.push(category);
    }
    if (max) {
      if (!Number.isFinite(Number(max)) || Number(max) < 0)
        fail("Enter a valid maximum price.");
      sql += " AND l.price<=?";
      args.push(Math.round(Number(max) * 100));
    }
    if (start || end) {
      dates(start, end);
      sql +=
        " AND (l.available_from='' OR l.available_from<=?) AND (l.available_until='' OR l.available_until>=?)";
      args.push(start, end);
      sql +=
        " AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.listing_id=l.id AND b.status='approved' AND ((b.start<=? AND b.end>=?) OR (b.stage='active' AND b.end<date('now'))))";
      args.push(end, start);
    }
    const orders = {
      nearest: "l.id DESC",
      newest: "l.id DESC",
      oldest: "l.id ASC",
      price_asc: "l.price ASC,l.id DESC",
      price_desc: "l.price DESC,l.id DESC",
    };
    if (!Object.hasOwn(orders, sort)) fail("Choose a valid sort order.");
    intelligence.search(req.user?.id, category);
    const listings = db.prepare(sql + " ORDER BY " + orders[sort]).all(...args);
    let results = listings.map(item => {
      const location = locateListing(locationSearch, item);
      return { ...item, location, distance_miles: origin && location ? milesBetween(origin, location) : null, sampleReview: sampleReview(item) };
    });
    if (origin) results = results.filter(item => item.distance_miles !== null && item.distance_miles <= Number(radius));
    if (sort === "nearest") results.sort((a,b) => a.distance_miles - b.distance_miles || b.id - a.id);
    res.json(results);
  });
  app.get("/api/listings/:id", (req, res) => {
    const item = db
      .prepare(listingSelect + " WHERE l.id=? AND l.archived=0")
      .get(req.params.id);
    if (!item) fail("This listing is no longer available.", 404);
    res.set("Cache-Control", "no-store");
    const reserved = db
      .prepare(
        "SELECT start,end FROM bookings WHERE listing_id=? AND status='approved' AND end>=? ORDER BY start",
      )
      .all(item.id, today());
    intelligence.view(req.user?.id, item);
    res.json({
      ...item,
      location: locateListing(locationSearch, item),
      reserved,
      equipmentReviews: trust.equipmentReviews(item.id),
      reviewableRental: trust.reviewableRental(item.id, req.user?.id),
      sampleReview: sampleReview(item),
      overdue: Boolean(overdue.get(item.id)),
      saved: intelligence.isSaved(req.user?.id, item.id),
    });
  });
  app.get("/api/listings/:id/comparable", (req, res) => {
    const item = db
      .prepare(
        "SELECT id,category,area FROM listings WHERE id=? AND archived=0",
      )
      .get(req.params.id);
    if (!item) fail("Listing not found.", 404);
    const matches = db
      .prepare(
        `SELECT id,title,area,price,demo FROM listings
      WHERE category=? AND area=? COLLATE NOCASE AND id<>? AND paused=0 AND archived=0
      AND (available_until='' OR available_until>=?) ORDER BY price,id`,
      )
      .all(item.category, item.area, item.id, today());
    const middle = Math.floor(matches.length / 2);
    const median = !matches.length
      ? null
      : matches.length % 2
        ? matches[middle].price
        : Math.round((matches[middle - 1].price + matches[middle].price) / 2);
    res.json({ count: matches.length, median, matches: matches.slice(0, 6) });
  });
  app.post("/api/listings", auth, (req, res) => {
    const values = listingFields(req.body);
    const result = db
      .prepare(
        "INSERT INTO listings(owner_id,title,category,area,price,description,photo,available_from,available_until,paused,care_notes,delivery_enabled,delivery_fee,delivery_areas,delivery_policy,pickup_zip,demo) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      )
      .run(req.user.id, ...values, Number(isDemoEmail(req.user.email)));
    res
      .status(201)
      .json(
        db.prepare(listingSelect + " WHERE l.id=?").get(result.lastInsertRowid),
      );
  });
  function owned(id, user) {
    const item = db
      .prepare("SELECT * FROM listings WHERE id=? AND archived=0")
      .get(id);
    if (!item) fail("Listing not found.", 404);
    if (item.owner_id !== user.id)
      fail("Only the owner can manage this listing.", 403);
    return item;
  }
  app.patch("/api/listings/:id", auth, (req, res) => {
    const item = owned(req.params.id, req.user),
      values = listingFields({
        ...item,
        price: item.price / 100,
        paused: !!item.paused,
        delivery_enabled: !!item.delivery_enabled,
        delivery_fee: item.delivery_fee / 100,
        delivery_policy: item.delivery_policy
          ? JSON.parse(item.delivery_policy)
          : undefined,
        ...req.body,
      });
    const from = values[6],
      until = values[7];
    if (
      db
        .prepare(
          "SELECT id FROM bookings WHERE listing_id=? AND status='approved' AND end>=? AND ((?<>'' AND start<?) OR (?<>'' AND end>?))",
        )
        .get(item.id, today(), from, from, until, until)
    )
      fail(
        "Availability must include approved rentals. Wait until they end or ask the renter to cancel before excluding these dates.",
        409,
      );
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(
        "UPDATE listings SET title=?,category=?,area=?,price=?,description=?,photo=?,available_from=?,available_until=?,paused=?,care_notes=?,delivery_enabled=?,delivery_fee=?,delivery_areas=?,delivery_policy=?,pickup_zip=? WHERE id=?",
      ).run(...values, item.id);
      db.prepare(
        "UPDATE bookings SET status='declined' WHERE listing_id=? AND status='pending' AND ((?<>'' AND start<?) OR (?<>'' AND end>?))",
      ).run(item.id, from, from, until, until);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    res.json(db.prepare(listingSelect + " WHERE l.id=?").get(item.id));
  });
  app.delete("/api/listings/:id", auth, (req, res) => {
    const item = owned(req.params.id, req.user);
    if (
      db
        .prepare(
          "SELECT id FROM bookings WHERE listing_id=? AND status='approved' AND (end>=? OR stage IN ('active','returned'))",
        )
        .get(item.id, today())
    )
      fail(
        "Wait until approved rentals end or ask the renter to cancel before removing this listing. You can pause new requests instead.",
        409,
      );
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("UPDATE listings SET archived=1 WHERE id=?").run(item.id);
      db.prepare(
        "UPDATE bookings SET status='declined' WHERE listing_id=? AND status='pending'",
      ).run(item.id);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    res.json({ ok: true });
  });
  app.post("/api/bookings", auth, (req, res) => {
    const b = req.body,
      days = dates(b.start, b.end),
      listing = db
        .prepare("SELECT * FROM listings WHERE id=?")
        .get(Number(b.listingId));
    if (!listing) fail("Item not found.", 404);
    if (unavailable(listing, b.start, b.end) || overdue.get(listing.id))
      fail("This equipment is not available for the selected dates.", 409);
    if (listing.owner_id === req.user.id)
      fail("You cannot rent your own item.");
    if (
      db
        .prepare(
          "SELECT id FROM bookings WHERE listing_id=? AND status='approved' AND start<=? AND end>=?",
        )
        .get(listing.id, b.end, b.start)
    )
      fail("This item is already booked for these dates.", 409);
    if (
      db
        .prepare(
          "SELECT id FROM bookings WHERE listing_id=? AND renter_id=? AND status='pending' AND start=? AND end=?",
        )
        .get(listing.id, req.user.id, b.start, b.end)
    )
      fail("You already requested these dates.", 409);
    const message = text(b.message, "Message to owner", 1000);
    const pricing = bookingQuote(listing, b, days, commissionBps, fail);
    if (b.expectedTotal !== undefined && b.expectedTotal !== pricing.total)
      fail(
        "Pricing changed. Reopen the listing and review the current total.",
        409,
      );
    const result = db
      .prepare(
        "INSERT INTO bookings(listing_id,renter_id,start,end,total,message,quote) VALUES(?,?,?,?,?,?,?)",
      )
      .run(
        listing.id,
        req.user.id,
        b.start,
        b.end,
        pricing.total,
        message,
        JSON.stringify(pricing),
      );
    res.status(201).json({
      id: Number(result.lastInsertRowid),
      status: "pending",
      total: pricing.total,
      pricing,
    });
  });
  function userBookings(userId) {
    return db
      .prepare(
        `SELECT b.*,l.title,l.area,l.owner_id,l.archived,u.name AS renter,o.name AS owner,
      u.email AS renter_email,o.email AS owner_email FROM bookings b JOIN listings l ON l.id=b.listing_id
      JOIN users u ON u.id=b.renter_id JOIN users o ON o.id=l.owner_id
      WHERE b.renter_id=? OR l.owner_id=? ORDER BY b.id DESC`,
      )
      .all(userId, userId)
      .map((b) => {
        if (b.status !== "approved") {
          delete b.renter_email;
          delete b.owner_email;
        }
        return lifecycle.summary(b);
      });
  }
  app.get("/api/dashboard", auth, (req, res) => {
    const bookings = userBookings(req.user.id);
    res.set("Cache-Control", "no-store");
    res.json({
      listings: db
        .prepare(listingSelect + " WHERE l.owner_id=? AND l.archived=0")
        .all(req.user.id),
      bookings,
      notifications: lifecycle.coordination.notifications(
        req.user.id,
        bookings,
      ),
    });
  });
  app.get("/api/finances", auth, (req, res) => {
    res.set("Cache-Control", "no-store");
    const data = lifecycle.commerce.ownerView(
      req.user.id,
      commissionBps,
      today(),
    );
    res.json({
      ...data,
      history: data.history.map((row) => ({
        ...row,
        providerPayment: lifecycle.payments.record(row),
      })),
    });
  });
  app.get("/api/demand", auth, (req, res) => {
    const area = req.query.area ?? "";
    if (typeof area !== "string" || area.length > 80)
      fail("Choose a valid area.");
    res.json(intelligence.demand(area));
  });
  app.get("/api/demand/areas", auth, (req, res) =>
    res.json(intelligence.areas()),
  );
  app.post("/api/demand", auth, (req, res) =>
    res.status(201).json(intelligence.interest(req.user.id, req.body ?? {})),
  );
  app.get("/api/saved", auth, (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(intelligence.saved(req.user.id));
  });
  app.patch("/api/saved/:id", auth, (req, res) => {
    intelligence.save(req.user.id, Number(req.params.id), req.body?.saved);
    res.json({ ok: true });
  });
  app.get("/api/notifications", auth, (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(
      lifecycle.coordination.notifications(
        req.user.id,
        userBookings(req.user.id),
      ),
    );
  });
  app.post("/api/notifications/read", auth, (req, res) => {
    const key = req.body?.key;
    if (
      !lifecycle.coordination
        .notifications(req.user.id, userBookings(req.user.id))
        .some((notice) => notice.key === key)
    )
      fail("Notification is no longer available.", 404);
    lifecycle.coordination.read(req.user.id, key);
    res.json({ ok: true });
  });
  app.get("/api/profiles/:id", (req, res) =>
    res.json(trust.profile(req.params.id)),
  );
  app.patch("/api/profile", auth, (req, res) =>
    res.json(trust.saveBio(req.user.id, req.body?.bio)),
  );
  app.post("/api/reviews/:id/report", auth, (req, res) => {
    trust.reportReview(req.params.id, req.user.id, req.body ?? {});
    res.status(201).json({ ok: true });
  });
  app.post("/api/bookings/:id/review", auth, (req, res) => {
    const booking = lifecycle.lookup(req.params.id, req.user.id);
    res
      .status(201)
      .json(trust.writeReview(booking, req.user.id, req.body ?? {}));
  });
  app.use("/api/admin", auth, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!trust.operations.role(req.user))
      fail("Authorized staff access is required.", 403);
    next();
  });
  const permit = (permission) => (req, res, next) => {
    if (!trust.operations.allowed(req.user, permission))
      fail("Your staff role cannot perform this action.", 403);
    next();
  };
  app.get("/api/admin/overview", (req, res) => {
    const can = (permission) => trust.operations.allowed(req.user, permission);
    res.json({
      business: can("finance") ? lifecycle.commerce.business() : null,
      provider: can("finance") ? lifecycle.payments.queue() : [],
      cases: can("cases") ? trust.staffQueue() : [],
      workload: can("cases") ? trust.operations.workload() : [],
      reviewReports: can("moderation") ? trust.moderationQueue() : [],
      accounts: can("accounts") ? trust.operations.accounts(true) : [],
      permissions: [
        "finance",
        "cases",
        "moderation",
        "accounts",
        "intelligence",
      ].filter(can),
    });
  });
  app.get("/api/admin/intelligence", permit("intelligence"), (req, res) =>
    res.json(intelligence.rentalIntelligence()),
  );
  app.get("/api/admin/cases/:id", permit("cases"), (req, res) =>
    res.json(trust.staffCase(req.params.id)),
  );
  app.post("/api/admin/cases/:id", permit("cases"), (req, res) =>
    res.json(trust.staffUpdate(req.params.id, req.user.id, req.body ?? {})),
  );
  app.patch("/api/admin/cases/:id/triage", permit("cases"), (req, res) => {
    trust.operations.triage(Number(req.params.id), req.user.id, req.body ?? {});
    res.json(trust.staffCase(req.params.id));
  });
  app.post("/api/admin/claim", permit("cases"), (req, res) =>
    res.json({ id: trust.operations.claim(req.user.id) }),
  );
  app.post("/api/admin/staff", permit("accounts"), (req, res) =>
    res
      .status(201)
      .json({ id: trust.operations.createAccount(req.body ?? {}) }),
  );
  app.patch("/api/admin/staff/:id", permit("accounts"), (req, res) => {
    trust.operations.updateAccount(
      Number(req.params.id),
      req.user.id,
      req.body ?? {},
    );
    res.json({ ok: true });
  });
  app.post(
    "/api/admin/payments/:id/refund",
    permit("finance"),
    async (req, res) => {
      await lifecycle.payments.refund(Number(req.params.id));
      res.json({ awaitingWebhook: true });
    },
  );
  app.post(
    "/api/admin/payments/:id/transfer",
    permit("finance"),
    async (req, res) => {
      await lifecycle.payments.transfer(Number(req.params.id));
      res.json({ awaitingWebhook: true });
    },
  );
  app.get(
    "/api/admin/payments/:id/reconcile",
    permit("finance"),
    async (req, res) =>
      res.json(await lifecycle.payments.reconcile(Number(req.params.id))),
  );
  app.post(
    "/api/admin/review-reports/:id",
    permit("moderation"),
    (req, res) => {
      trust.moderate(req.params.id, req.user.id, req.body ?? {});
      res.json({ ok: true });
    },
  );
  app.get("/api/support", auth, (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(lifecycle.supportQueue(req.user.id));
  });
  app.post("/api/bookings/:id/checkout", auth, async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(
      await lifecycle.payments.checkout(Number(req.params.id), req.user.id),
    );
  });
  app.post("/api/bookings/:id/checkout/expire", auth, async (req, res) => {
    await lifecycle.payments.expire(Number(req.params.id), req.user.id);
    res.json({ awaitingWebhook: true });
  });
  app.get("/api/bookings/:id/lifecycle", auth, (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({
      ...lifecycle.details(
        lifecycle.lookup(req.params.id, req.user.id),
        req.user.id,
      ),
      myReview: trust.written(Number(req.params.id), req.user.id),
    });
  });
  app.post("/api/bookings/:id/lifecycle", auth, (req, res) => {
    res.set("Cache-Control", "no-store");
    const record = lifecycle.mutate(req.params.id, req.user.id, req.body || {});
    res.json({ ...record, myReview: trust.written(record.id, req.user.id) });
  });
  app.patch("/api/bookings/:id", auth, (req, res) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const b = db
        .prepare(
          "SELECT b.*,l.owner_id FROM bookings b JOIN listings l ON l.id=b.listing_id WHERE b.id=?",
        )
        .get(Number(req.params.id));
      if (!b) fail("Request not found.", 404);
      const status = req.body.status,
        owner = b.owner_id === req.user.id,
        renter = b.renter_id === req.user.id;
      if (!owner && !renter) fail("Access denied.", 403);
      if (
        !(
          (owner &&
            ["approved", "declined"].includes(status) &&
            b.status === "pending") ||
          (renter &&
            status === "cancelled" &&
            b.stage === "reserved" &&
            ["pending", "approved"].includes(b.status))
        )
      )
        fail("This request cannot be changed that way.");
      if (status !== "cancelled" && b.start < today())
        fail("Past rental requests cannot be approved or declined.");
      if (status === "approved") {
        const listing = db
          .prepare("SELECT * FROM listings WHERE id=?")
          .get(b.listing_id);
        if (unavailable(listing, b.start, b.end) || overdue.get(listing.id))
          fail(
            "This listing is paused or unavailable for these dates. Update its availability before approving.",
            409,
          );
        if (
          db
            .prepare(
              "SELECT id FROM bookings WHERE listing_id=? AND status='approved' AND start<=? AND end>=?",
            )
            .get(b.listing_id, b.end, b.start)
        )
          fail("Another booking already covers these dates.", 409);
        db.prepare(
          "UPDATE bookings SET status='declined' WHERE listing_id=? AND id<>? AND status='pending' AND start<=? AND end>=?",
        ).run(b.listing_id, b.id, b.end, b.start);
      }
      if (status === "cancelled") lifecycle.payments.beforeCancel(b);
      const payment =
        status === "cancelled" && b.payment === "demo_paid"
          ? "demo_void"
          : b.payment;
      db.prepare(
        "UPDATE bookings SET status=?,payment=?,approved_at=CASE WHEN ?='approved' THEN CURRENT_TIMESTAMP ELSE approved_at END WHERE id=?",
      ).run(status, payment, status, b.id);
      if (status === "cancelled") lifecycle.commerce.cancel(b);
      db.exec("COMMIT");
      res.json({ ok: true });
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  });
  const publicDir = fileURLToPath(new URL("./public", import.meta.url));
  app.get("/listings/:id", (req, res, next) => {
    if (!/^\d+$/.test(req.params.id)) return next();
    res.sendFile("index.html", { root: publicDir });
  });
  for (const file of ["geo.js", "location-search.js", "rental-map.js", "map.css", "us-locations.json", "vendor/leaflet.js", "vendor/leaflet.css"]) {
    app.get("/" + file, (req, res) => res.sendFile(file, { root: fileURLToPath(new URL("./docs", import.meta.url)) }));
  }
  app.use(express.static(publicDir));
  app.use("/api", (req, res) =>
    res.status(404).json({ error: "Endpoint not found." }),
  );
  app.use((error, req, res, next) => {
    if (error.type === "entity.too.large")
      return res
        .status(413)
        .json({ error: "Photo is too large. Choose a photo under 2 MB." });
    if (error.type === "entity.parse.failed")
      return res.status(400).json({ error: "Invalid request data." });
    if (!error.status) console.error(error);
    res.status(error.status || 500).json({
      error: error.status
        ? error.message
        : "Something went wrong. Please try again.",
    });
  });
  return { app, db };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { app } = createApp();
  const port = process.env.PORT || 3000;
  app.listen(port, "0.0.0.0", (error) => {
    if (error) {
      console.error(
        `Could not start NeighborRent on port ${port}: ${error.message}`,
      );
      process.exitCode = 1;
      return;
    }
    console.log(`NeighborRent is running on port ${port}`);
  });
}
