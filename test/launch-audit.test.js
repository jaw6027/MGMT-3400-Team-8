import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp } from "../server.js";

async function serverFixture(t, options) {
  const { app, db } = createApp(":memory:", options);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  const send = (route, data, headers = {}, method = "POST") =>
    fetch(url + route, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(data),
    });
  return { url, send, db };
}

test("production blocks shared demo logins and permits legitimate HTTPS-origin writes behind the proxy", async (t) => {
  const origin = "https://rent.example.test";
  const { url, send, db } = await serverFixture(t, {
    production: true,
    appOrigin: origin,
    seedDemo: false,
    provider: null,
  });
  const config = await fetch(url + "/api/me");
  assert.equal(config.headers.get("cache-control"), "no-store");
  assert.equal((await config.json()).demoAvailable, false);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS count FROM users").get().count,
    0,
  );
  const data = {
    name: "Test renter",
    email: "rental-audit@example.test",
    password: "fixture-password",
  };
  assert.equal(
    (
      await send("/api/auth/register", data, {
        Origin: "https://foreign.example.test",
        "X-Forwarded-Proto": "https",
      })
    ).status,
    403,
  );
  const created = await send("/api/auth/register", data, {
    Origin: origin,
    Host: "internal-server.test",
  });
  assert.equal(created.status, 201);
  const cookie = created.headers.get("set-cookie");
  assert.match(cookie, /\bSecure\b/);
  assert.match(cookie, /\bHttpOnly\b/);
  assert.match(cookie, /SameSite=Lax/);
  assert.equal(
    (
      await send(
        "/api/auth/register",
        { ...data, email: "renter@example.com" },
        { Origin: origin },
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await send(
        "/api/auth/login",
        { email: "renter@example.com", password: "DemoRental3400!" },
        { Origin: origin },
      )
    ).status,
    401,
  );
  assert.throws(
    () => createApp(":memory:", { production: true, provider: null }),
    /NEIGHBORRENT_APP_ORIGIN/,
  );
});

test("production refuses a legacy demo database without deleting its records", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "neighborrent-launch-audit-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "demo.sqlite");
  const legacy = createApp(file, { seedDemo: true, provider: null }).db;
  legacy.exec("DELETE FROM listings WHERE id > 8");
  legacy.close();
  assert.throws(
    () =>
      createApp(file, {
        production: true,
        seedDemo: false,
        appOrigin: "https://rent.example.test",
        provider: null,
      }),
    /separate clean production DATABASE_PATH/,
  );
  const { db } = createApp(file, { seedDemo: true, provider: null });
  try {
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM users").get().count,
      2,
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM listings").get().count,
      8,
    );
  } finally {
    db.close();
  }
});

test("policies handle raw passwords, malformed requests and expired sessions without granting access", async (t) => {
  const { url, send, db } = await serverFixture(t, {
    seedDemo: false,
    provider: null,
  });
  const payload = {
    name: "Test renter",
    email: "rental-audit@example.test",
    password: "  exact-password  ",
  };
  assert.equal((await send("/api/auth/register", payload)).status, 201);
  assert.equal(
    (
      await send("/api/auth/login", {
        ...payload,
        password: payload.password.trim(),
      })
    ).status,
    401,
  );
  const loggedIn = await send("/api/auth/login", payload);
  assert.equal(loggedIn.status, 200);
  const cookie = loggedIn.headers.get("set-cookie").split(";")[0];
  assert.equal(
    (await fetch(url + "/api/auth/login", { method: "POST" })).status,
    400,
  );
  assert.equal((await send("/api/auth/login", [])).status, 400);
  assert.equal(
    (
      await fetch(url + "/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: "unparsed",
      })
    ).status,
    415,
  );
  db.prepare("UPDATE sessions SET expires=0").run();
  assert.equal(
    (await fetch(url + "/api/me", { headers: { Cookie: cookie } })).headers.get(
      "cache-control",
    ),
    "no-store",
  );
  assert.equal(
    (await fetch(url + "/api/finances", { headers: { Cookie: cookie } }))
      .status,
    401,
  );
  assert.equal(
    (await send("/api/listings", {}, { Cookie: cookie })).status,
    401,
  );
});

test("missing pickup still allows cancellation and one refund while active rentals stay protected", async (t) => {
  const { send, db, url } = await serverFixture(t, {
    seedDemo: true,
    provider: null,
  });
  const headersByRole = {};
  for (const role of ["owner", "renter"]) {
    const login = await send("/api/auth/login", {
      email: role + "@example.com",
      password: "DemoRental3400!",
    });
    assert.equal(login.status, 200);
    headersByRole[role] = {
      Cookie: login.headers.get("set-cookie").split(";")[0],
    };
  }
  const owner = headersByRole.owner,
    renter = headersByRole.renter;
  const demoListing = await send(
    "/api/listings",
    {
      title: "Sample extension ladder",
      category: "Tools & DIY",
      area: "Campus",
      price: 20,
      description: "Demo inventory.",
    },
    owner,
  );
  assert.equal(demoListing.status, 201);
  assert.equal((await demoListing.json()).demo, 1);
  const day = new Date().toISOString().slice(0, 10);
  const request = await send(
    "/api/bookings",
    { listingId: 1, start: day, end: day, message: "Test booking" },
    renter,
  );
  const route = "/api/bookings/" + (await request.json()).id;
  assert.equal(
    (await send(route, { status: "approved" }, owner, "PATCH")).status,
    200,
  );
  assert.equal(
    (await send(route + "/lifecycle", { action: "pay" }, renter)).status,
    200,
  );
  db.prepare(
    "UPDATE bookings SET start='2020-01-01',end='2020-01-02' WHERE id=?",
  ).run(Number(route.split("/").at(-1)));
  assert.equal(
    (await send(route, { status: "cancelled" }, renter, "PATCH")).status,
    200,
  );
  assert.equal(
    (await send(route, { status: "cancelled" }, renter, "PATCH")).status,
    400,
  );
  for (const participant of [owner, renter]) {
    const record = await fetch(url + route + "/lifecycle", {
      headers: participant,
    }).then((response) => response.json());
    assert.equal(record.payment, "demo_void");
    assert.equal(record.transaction.netCollected, 0);
    assert.equal(
      record.transaction.events.filter((event) => event.kind === "refund")
        .length,
      1,
    );
  }
});
