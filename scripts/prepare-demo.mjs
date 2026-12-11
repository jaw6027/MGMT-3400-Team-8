import { closeSync, mkdirSync, openSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createApp } from "../server.js";

const output = resolve(process.argv[2] ?? "data/launch-demo.sqlite");
mkdirSync(dirname(output), { recursive: true });
// Exclusive creation keeps an existing application or demo database intact.
try {
  closeSync(openSync(output, "wx", 0o600));
} catch (error) {
  if (error.code === "EEXIST")
    throw new Error(
      "Choose a new demo database path. The existing file was preserved.",
    );
  throw error;
}
const { app, db } = createApp(output, {
  seedDemo: true,
  production: false,
  provider: null,
});
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const day = (offset = 0) =>
  new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const checklist = { body: "good", operation: "good", accessories: "good" };

async function session(role) {
  const login = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: role + "@example.com",
      password: "DemoRental3400!",
    }),
  });
  if (!login.ok) throw new Error("The sample account could not sign in.");
  const cookie = login.headers.get("set-cookie").split(";")[0];
  return async (path, data, method = data ? "POST" : "GET") => {
    const result = await fetch(base + path, {
      method,
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const json = await result.json();
    if (!result.ok) throw new Error(`${method} ${path}: ${json.error}`);
    return json;
  };
}

try {
  const owner = await session("owner"),
    renter = await session("renter");
  const create = async (listingId, start, end, message) =>
    "/api/bookings/" +
    (
      await renter("/api/bookings", {
        listingId,
        start,
        end,
        message: "DEMO scenario · " + message,
      })
    ).id;
  async function approve(route) {
    await owner(route, { status: "approved" }, "PATCH");
  }
  async function handoff(route, phase) {
    for (const party of [owner, renter])
      await party(route, {
        action: "report",
        phase,
        checklist,
        notes: "Demonstration checklist.",
      });
    const record = await renter(route);
    for (const party of [owner, renter])
      await party(route, {
        action: "confirm",
        phase,
        expectedVersion: record[phase].version,
      });
  }
  await create(1, day(2), day(3), "Pressure washer request awaiting the owner");
  await approve(
    await create(
      2,
      day(3),
      day(4),
      "Carpet cleaner reserved, awaiting payment",
    ),
  );
  const active =
    (await create(3, day(), day(1), "Drill kit paid and picked up")) +
    "/lifecycle";
  await approve(active.replace("/lifecycle", ""));
  await renter(active, { action: "pay" });
  await handoff(active, "pickup");

  const disputed = await create(
    5,
    day(),
    day(),
    "Dolly returned with an open support case",
  );
  await approve(disputed);
  const record = disputed + "/lifecycle";
  await renter(record, { action: "pay" });
  await handoff(record, "pickup");
  await handoff(record, "return");
  await owner(record, {
    action: "issue",
    kind: "missing_accessory",
    notes:
      "DEMO exercise: check the strap count before completing this rental.",
  });
  console.log(
    "Prepared 8 sample listings and 4 labeled rental scenarios in " + output,
  );
} finally {
  await new Promise((resolve) => server.close(resolve));
  db.close();
}
