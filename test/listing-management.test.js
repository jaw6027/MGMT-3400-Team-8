import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "../server.js";

const day = (n) =>
  new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const photo =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7ioAAAAASUVORK5CYII=";
async function fixture(t, filename = ":memory:") {
  const { app, db } = createApp(filename),
    server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    db.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  function client() {
    let cookie = "";
    return async (url, body, method = body ? "POST" : "GET") => {
      const res = await fetch(base + url, {
        method,
        headers: { "Content-Type": "application/json", cookie },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.headers.get("set-cookie"))
        cookie = res.headers.get("set-cookie").split(";")[0];
      return { status: res.status, data: await res.json() };
    };
  }
  const owner = client(),
    renter = client(),
    other = client(),
    anon = client();
  for (const [c, email] of [
    [owner, "manage-owner@test.com"],
    [renter, "manage-renter@test.com"],
    [other, "manage-other@test.com"],
  ])
    assert.equal(
      (
        await c("/api/auth/register", {
          name: "Listing tester",
          email,
          password: "a-secure-password",
        })
      ).status,
      201,
    );
  return { owner, renter, other, anon, db };
}
const fields = {
  title: "Pilot drill",
  category: "Tools & DIY",
  area: "North campus",
  price: 15,
  description: "Battery and charger included.",
  available_from: day(2),
  available_until: day(12),
  photo,
};

test("owners manage photos, availability, pause and removal without losing booking history", async (t) => {
  const { owner, renter, other, anon } = await fixture(t);
  const created = await owner("/api/listings", fields);
  assert.equal(created.status, 201);
  const id = created.data.id,
    url = `/api/listings/${id}`;
  assert.equal((await anon(url)).data.photo, photo);
  assert.equal((await anon(url, { price: 2 }, "PATCH")).status, 401);
  assert.equal((await other(url, { price: 2 }, "PATCH")).status, 403);
  assert.equal((await other(url, undefined, "DELETE")).status, 403);
  assert.equal(
    (await owner(url, { photo: "data:image/svg+xml;base64,PHN2Zz4=" }, "PATCH"))
      .status,
    400,
  );
  assert.equal(
    (await owner(url, { photo: "data:image/png;base64,YWJjZA==" }, "PATCH"))
      .status,
    400,
  );
  assert.equal(
    (await owner(url, { available_until: "2027-02-30" }, "PATCH")).status,
    400,
  );
  assert.equal(
    (await owner(url, { available_until: day(1) }, "PATCH")).status,
    400,
  );
  const request = {
    listingId: id,
    start: day(3),
    end: day(4),
    message: "Ready for pickup.",
  };
  assert.equal(
    (await renter("/api/bookings", { ...request, start: day(1) })).status,
    409,
  );
  assert.equal(
    (await renter("/api/bookings", { ...request, end: day(13) })).status,
    409,
  );
  assert.equal(
    (await anon(`/api/listings?q=Pilot&start=${day(1)}&end=${day(3)}`)).data
      .length,
    0,
  );
  const booking = await renter("/api/bookings", request);
  assert.equal(booking.data.total, 3000);
  assert.equal(
    (await owner(url, { price: 20, paused: true }, "PATCH")).status,
    200,
  );
  assert.equal((await anon("/api/listings?q=Pilot")).data.length, 0);
  assert.equal((await other("/api/bookings", request)).status, 409);
  assert.equal(
    (
      await owner(
        `/api/bookings/${booking.data.id}`,
        { status: "approved" },
        "PATCH",
      )
    ).status,
    409,
  );
  assert.equal((await owner(url, { paused: false }, "PATCH")).status, 200);
  assert.equal(
    (
      await owner(
        `/api/bookings/${booking.data.id}`,
        { status: "approved" },
        "PATCH",
      )
    ).status,
    200,
  );
  assert.equal((await renter("/api/dashboard")).data.bookings[0].total, 3000);
  assert.equal((await anon(url)).data.price, 2000);
  const detail = (await anon(url)).data;
  assert.deepEqual(detail.reserved, [{ start: day(3), end: day(4) }]);
  assert.equal(JSON.stringify(detail).includes("manage-renter"), false);
  assert.equal(
    (await owner(url, { available_from: day(5) }, "PATCH")).status,
    409,
  );
  assert.equal((await owner(url, undefined, "DELETE")).status, 409);
  assert.equal(
    (
      await renter(
        `/api/bookings/${booking.data.id}`,
        { status: "cancelled" },
        "PATCH",
      )
    ).status,
    200,
  );
  const pending = await other("/api/bookings", request);
  assert.equal(pending.status, 201);
  assert.equal((await owner(url, undefined, "DELETE")).status, 200);
  assert.equal((await anon(url)).status, 404);
  assert.equal((await renter("/api/bookings", request)).status, 409);
  assert.equal((await anon("/api/listings?q=Pilot")).data.length, 0);
  assert.equal(
    (await owner("/api/dashboard")).data.listings.some((x) => x.id === id),
    false,
  );
  assert.equal(
    (await other("/api/dashboard")).data.bookings[0].status,
    "declined",
  );
  assert.equal(
    (await renter("/api/dashboard")).data.bookings[0].status,
    "cancelled",
  );
});

test("availability changes decline incompatible pending requests; search filters and sorting work", async (t) => {
  const { owner, renter, anon } = await fixture(t);
  const a = await owner("/api/listings", {
    ...fields,
    title: "Sort-test low",
    price: 8,
  });
  await owner("/api/listings", {
    ...fields,
    title: "Sort-test high",
    price: 24,
  });
  const request = await renter("/api/bookings", {
    listingId: a.data.id,
    start: day(3),
    end: day(4),
    message: "A project.",
  });
  assert.equal(request.status, 201);
  assert.equal(
    (
      await owner(
        `/api/listings/${a.data.id}`,
        { available_from: day(5), photo: "" },
        "PATCH",
      )
    ).status,
    200,
  );
  assert.equal(
    (await renter("/api/dashboard")).data.bookings[0].status,
    "declined",
  );
  assert.equal((await anon(`/api/listings/${a.data.id}`)).data.photo, "");
  const found = await anon(
    "/api/listings?q=Sort-test&category=Tools%20%26%20DIY&area=North&sort=price_asc",
  );
  assert.equal(found.status, 200);
  assert.deepEqual(
    found.data.map((x) => x.price),
    [800, 2400],
  );
  assert.deepEqual(
    (await anon("/api/listings?q=Sort-test&sort=price_desc")).data.map(
      (x) => x.price,
    ),
    [2400, 800],
  );
  assert.equal((await anon("/api/listings?q=Sort-test&max=10")).data.length, 1);
  assert.equal((await anon("/api/listings?sort=invalid")).status, 400);
});

test("SQLite migrations preserve prior bookings and listing updates survive restart", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "neighborrent-migration-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filename = path.join(dir, "legacy.sqlite");
  const legacy = new DatabaseSync(filename);
  legacy.exec(`
    CREATE TABLE listings(id INTEGER PRIMARY KEY,owner_id INTEGER,title TEXT,category TEXT,area TEXT,price INTEGER,description TEXT,demo INTEGER DEFAULT 0);
    INSERT INTO listings VALUES(91,1,'Legacy item','Moving','Campus',1000,'Preserved description',0);
    CREATE TABLE bookings(id INTEGER PRIMARY KEY,listing_id INTEGER,renter_id INTEGER,start TEXT,end TEXT,total INTEGER,message TEXT,status TEXT DEFAULT 'pending',created TEXT DEFAULT CURRENT_TIMESTAMP);
  `);
  legacy
    .prepare(
      "INSERT INTO bookings(id,listing_id,renter_id,start,end,total,message,status) VALUES(1,91,2,?,?,1750,'Legacy reservation','approved')",
    )
    .run(day(2), day(2));
  legacy.close();
  const first = createApp(filename);
  assert.equal(
    first.db
      .prepare("SELECT title,photo,archived FROM listings WHERE id=91")
      .get().title,
    "Legacy item",
  );
  first.db
    .prepare(
      "UPDATE listings SET photo=?,available_from=?,paused=1 WHERE id=91",
    )
    .run(photo, day(2));
  first.db.close();
  const second = createApp(filename);
  const item = second.db.prepare("SELECT * FROM listings WHERE id=91").get();
  assert.equal(item.photo, photo);
  assert.equal(item.paused, 1);
  assert.equal(item.available_from, day(2));
  assert.equal(item.description, "Preserved description");
  const booking = second.db
    .prepare("SELECT quote,stage,payment,status,total FROM bookings WHERE id=1")
    .get();
  assert.deepEqual(
    { ...booking },
    {
      quote: null,
      stage: "reserved",
      payment: "unpaid",
      status: "approved",
      total: 1750,
    },
  );
  second.db.close();
});

test("fresh demo inventory exposes twenty items in four groups and supports all sort orders", async (t) => {
  const { anon } = await fixture(t);
  const catalog = async (query) => (await anon("/api/listings?" + query)).data;
  const newest = await catalog("sort=newest");
  assert.equal(newest.length, 20);
  assert.equal(new Set(newest.map((item) => item.category)).size, 4);
  assert.ok(newest.every((item) => item.demo && item.sampleReview && item.review_count === 0));
  assert.deepEqual((await catalog("sort=oldest")).map((item) => item.id), newest.map((item) => item.id).reverse());
  const low = await catalog("sort=price_asc");
  const high = await catalog("sort=price_desc");
  assert.deepEqual(low.map((item) => item.price), high.map((item) => item.price).reverse());
  const filtered = await catalog("category=Tables%20and%20Seating&q=folding&sort=price_asc");
  assert.ok(filtered.length > 1 && filtered.every((item) => item.category === "Tables and Seating"));
  assert.deepEqual(filtered.map((item) => item.price), filtered.map((item) => item.price).sort((a, b) => a - b));
});
