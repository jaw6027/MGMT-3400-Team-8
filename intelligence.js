// Recorded activity uses daily per-account counts. Demand has a fixed vocabulary,
// and aggregates contain neither raw search text nor individual renter details.
export const equipment = {
  Cleaning: ["Pressure washer", "Carpet cleaner", "Wet/dry vacuum"],
  "Lawn & garden": ["Lawn mower", "Leaf blower", "Aerator"],
  "Tools & DIY": ["Drill", "Sander", "Tile cutter", "Ladder"],
  Moving: ["Dolly", "Moving blankets", "Hand truck"],
  "Parties & events": ["Folding tables", "Speaker", "Canopy"],
  "Outdoor adventure": ["Tent", "Cooler", "Camping stove"],
  "Tools and Equipment": ["Drill", "Circular saw", "Ladder", "Pressure washer"],
  "Tables and Seating": ["Folding table", "Banquet table", "Folding chairs"],
  "Event Decorations": ["Wedding arch", "Backdrop stand", "Table linens", "Centerpieces"],
  "Lighting and Party Equipment": ["String lights", "Speaker", "Projector", "Portable heater"],
};

export function createIntelligence(db, fail) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS listing_views(
      user_id INTEGER NOT NULL REFERENCES users(id), listing_id INTEGER NOT NULL REFERENCES listings(id),
      day TEXT NOT NULL DEFAULT CURRENT_DATE, PRIMARY KEY(user_id,listing_id,day)
    );
    CREATE TABLE IF NOT EXISTS category_searches(
      user_id INTEGER NOT NULL REFERENCES users(id), category TEXT NOT NULL,
      day TEXT NOT NULL DEFAULT CURRENT_DATE, PRIMARY KEY(user_id,category,day)
    );
    CREATE TABLE IF NOT EXISTS equipment_interest(
      user_id INTEGER NOT NULL REFERENCES users(id), category TEXT NOT NULL, equipment TEXT NOT NULL,
      day TEXT NOT NULL DEFAULT CURRENT_DATE, PRIMARY KEY(user_id,category,equipment,day)
    );
    CREATE TABLE IF NOT EXISTS saved_listings(
      user_id INTEGER NOT NULL REFERENCES users(id), listing_id INTEGER NOT NULL REFERENCES listings(id),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id,listing_id)
    );
  `);
  const customer = (id) =>
    id &&
    db
      .prepare(
        `SELECT 1 FROM users u WHERE u.id=?
    AND u.email NOT IN ('owner@example.com','renter@example.com')
    AND NOT EXISTS(SELECT 1 FROM staff_accounts s WHERE s.user_id=u.id)`,
      )
      .get(id);
  function search(userId, category) {
    if (Object.hasOwn(equipment, category) && customer(userId))
      db.prepare(
        "INSERT OR IGNORE INTO category_searches(user_id,category) VALUES(?,?)",
      ).run(userId, category);
  }

  function view(userId, listing) {
    if (!listing.demo && listing.owner_id !== userId && customer(userId))
      db.prepare(
        "INSERT OR IGNORE INTO listing_views(user_id,listing_id) VALUES(?,?)",
      ).run(userId, listing.id);
  }

  function interest(userId, body) {
    const { category, item } = body;
    if (
      !Object.hasOwn(equipment, category) ||
      !equipment[category].includes(item)
    )
      fail("Choose an equipment category and item.");
    const recorded = customer(userId)
      ? Boolean(
          db
            .prepare(
              `INSERT OR IGNORE INTO equipment_interest(user_id,category,equipment)
      VALUES(?,?,?)`,
            )
            .run(userId, category, item).changes,
        )
      : false;
    return { recorded, counted: Boolean(customer(userId)) };
  }

  const eligibleOwner = `l.owner_id IN (SELECT id FROM users WHERE email NOT IN ('owner@example.com','renter@example.com')
    AND id NOT IN (SELECT user_id FROM staff_accounts))`;
  function areas() {
    return db
      .prepare(
        `SELECT DISTINCT l.area FROM listings l WHERE l.demo=0 AND l.archived=0 AND ${eligibleOwner} ORDER BY l.area`,
      )
      .all()
      .map((row) => row.area);
  }

  function demand(area = "") {
    const rows = Object.keys(equipment).map((category) => {
      const searches = db
        .prepare(
          "SELECT COUNT(*) AS n FROM category_searches WHERE category=? AND day>=date('now','-29 days')",
        )
        .get(category).n;
      const requests = db
        .prepare(
          `SELECT equipment,COUNT(*) AS count FROM equipment_interest WHERE category=?
        AND day>=date('now','-29 days') GROUP BY equipment ORDER BY count DESC,equipment`,
        )
        .all(category);
      const available = db
        .prepare(
          `SELECT l.id,l.title,l.description FROM listings l WHERE l.category=? AND l.demo=0 AND l.archived=0 AND l.paused=0
        AND (?='' OR l.area=? COLLATE NOCASE) AND ${eligibleOwner}
        AND (available_from='' OR available_from<=CURRENT_DATE) AND (available_until='' OR available_until>=CURRENT_DATE)
        AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.listing_id=l.id AND b.status='approved'
          AND ((b.start<=CURRENT_DATE AND b.end>=CURRENT_DATE) OR (b.stage='active' AND b.end<CURRENT_DATE)))`,
        )
        .all(category, area, area);
      return {
        category,
        searches,
        available: available.length,
        requests: requests.map(({ equipment: item, count }) => ({
          item,
          count,
          unlisted: !available.some((l) =>
            (l.title + " " + l.description)
              .toLowerCase()
              .includes(item.toLowerCase()),
          ),
        })),
      };
    });
    return rows.sort(
      (a, b) => b.searches - a.searches || a.available - b.available,
    );
  }

  function rentalIntelligence() {
    const records = db
      .prepare(
        `SELECT b.id,b.listing_id,b.renter_id,b.status,b.stage,b.total,b.quote,b.created,b.approved_at,
      l.title,l.category FROM bookings b JOIN listings l ON l.id=b.listing_id JOIN users r ON r.id=b.renter_id
      WHERE l.demo=0 AND ${eligibleOwner} AND r.email NOT IN ('owner@example.com','renter@example.com')
      AND NOT EXISTS(SELECT 1 FROM staff_accounts s WHERE s.user_id=b.renter_id)`,
      )
      .all();
    const included = new Set(records.map((row) => row.id));
    const done = records.filter(
      (row) => row.stage === "completed" && row.status === "approved",
    );
    const quotes = done
      .filter((row) => row.quote)
      .map((row) => JSON.parse(row.quote));
    const byCategory = new Map(),
      customers = new Map(),
      months = new Map(),
      bookings = new Map();
    for (const row of records) {
      bookings.set(row.listing_id, (bookings.get(row.listing_id) ?? 0) + 1);
      const month = row.created.slice(0, 7);
      const monthData = months.get(month) ?? {
        month,
        requests: 0,
        approved: 0,
        cancelled: 0,
      };
      monthData.requests++;
      if (row.approved_at || row.status === "approved") monthData.approved++;
      if (row.status === "cancelled") monthData.cancelled++;
      months.set(month, monthData);
    }
    for (const row of done) {
      customers.set(row.renter_id, (customers.get(row.renter_id) ?? 0) + 1);
      byCategory.set(row.category, (byCategory.get(row.category) ?? 0) + 1);
    }
    const listings = db
      .prepare(
        `SELECT l.id,l.title,COUNT(v.listing_id) AS views FROM listings l
      LEFT JOIN listing_views v ON v.listing_id=l.id AND v.day>=date('now','-29 days')
      WHERE l.demo=0 AND l.archived=0 AND ${eligibleOwner} GROUP BY l.id`,
      )
      .all();
    const recentBookings = new Map();
    const cutoff = new Date(Date.now() - 29 * 86400000)
      .toISOString()
      .slice(0, 10);
    for (const row of records)
      if (row.created.slice(0, 10) >= cutoff)
        recentBookings.set(
          row.listing_id,
          (recentBookings.get(row.listing_id) ?? 0) + 1,
        );
    const cases = db
      .prepare(
        `SELECT i.booking_id, i.status,
      (julianday((SELECT MAX(created_at) FROM damage_events e WHERE e.issue_id=i.id AND e.status='resolved'))-julianday(i.created_at))*24 AS hours
      FROM damage_issues i`,
      )
      .all()
      .filter((row) => included.has(row.booking_id));
    const resolved = cases.filter((row) => row.hours !== null);
    const delivered = quotes.filter(
      (quote) => quote.fulfillment === "delivery",
    );
    return {
      completed: done.length,
      renters: customers.size,
      repeat: [...customers.values()].filter((value) => value > 1).length,
      averageRental: done.length
        ? Math.round(
            done.reduce((acc, row) => acc + row.total, 0) / done.length,
          )
        : null,
      contribution: quotes.length
        ? Math.round(
            quotes.reduce((acc, q) => acc + q.contribution, 0) / quotes.length,
          )
        : null,
      delivery: delivered.length,
      deliveryFees: delivered.reduce((acc, q) => acc + q.delivery, 0),
      disputedRentals: new Set(cases.map((row) => row.booking_id)).size,
      totalRentals: records.length,
      resolutionHours: resolved.length
        ? resolved.reduce((acc, row) => acc + row.hours, 0) / resolved.length
        : null,
      categories: [...byCategory].sort((a, b) => b[1] - a[1]),
      top: listings
        .map((l) => ({ ...l, count: bookings.get(l.id) ?? 0 }))
        .filter((l) => l.count)
        .sort((a, b) => b.count - a.count)
        .slice(0, 8),
      funnel: listings
        .map((l) => ({ ...l, count: recentBookings.get(l.id) ?? 0 }))
        .filter((l) => l.views >= 3 && l.count / l.views <= 0.25)
        .sort((a, b) => b.views - a.views)
        .slice(0, 8),
      trends: [...months.values()]
        .sort((a, b) => b.month.localeCompare(a.month))
        .slice(0, 12),
    };
  }

  function save(userId, id, saved) {
    if (typeof saved !== "boolean")
      fail("Choose whether to save this listing.");
    if (
      saved &&
      !db.prepare("SELECT 1 FROM listings WHERE id=? AND archived=0").get(id)
    )
      fail("Listing not found.", 404);
    if (saved)
      db.prepare(
        "INSERT OR IGNORE INTO saved_listings(user_id,listing_id) VALUES(?,?)",
      ).run(userId, id);
    else
      db.prepare(
        "DELETE FROM saved_listings WHERE user_id=? AND listing_id=?",
      ).run(userId, id);
  }
  function saved(userId) {
    return db
      .prepare(
        `SELECT l.id,l.title,l.price,l.area,l.paused,l.archived FROM saved_listings s
      JOIN listings l ON l.id=s.listing_id WHERE s.user_id=? ORDER BY s.created_at DESC,l.id DESC`,
      )
      .all(userId);
  }

  return {
    search,
    view,
    interest,
    demand,
    areas,
    rentalIntelligence,
    save,
    saved,
    isSaved: (userId, id) =>
      Boolean(
        userId &&
        db
          .prepare(
            "SELECT 1 FROM saved_listings WHERE user_id=? AND listing_id=?",
          )
          .get(userId, id),
      ),
  };
}
