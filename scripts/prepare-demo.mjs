import { randomBytes } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../server.js";

const serve = process.argv[2] === "--serve";
const port = serve ? Number(process.argv[3] ?? 3006) : 0;
if (serve && (!Number.isInteger(port) || port < 1024 || port > 65535))
  throw new Error("Choose a local demonstration port from 1024 to 65535.");

const root = new URL("../", import.meta.url);
const rehearsalRoot = fileURLToPath(new URL("data/rehearsals", root));
if (serve) mkdirSync(rehearsalRoot, { recursive: true, mode: 0o700 });
const output = serve
  ? resolve(mkdtempSync(rehearsalRoot + "/session-"), "marketplace.sqlite")
  : resolve(process.argv[2] ?? "data/launch-demo.sqlite");
mkdirSync(dirname(output), { recursive: true });
// Both entry points only create new databases.
try {
  closeSync(openSync(output, "wx", 0o600));
} catch (error) {
  if (error.code === "EEXIST")
    throw new Error(
      "Choose a new demo database path. The existing file was preserved.",
    );
  throw error;
}

const admin = {
  email: "bootstrap@rehearsal.invalid",
  password: randomBytes(24).toString("hex"),
};
const support = {
  name: "Casey · Demo support",
  email: "staff@rehearsal.invalid",
  password: "NeighborRentDemoStaff!",
  role: "support",
};
const { app, db } = createApp(output, {
  seedDemo: true,
  production: false,
  provider: null,
  ...(serve
    ? { admin, appOrigin: `http://127.0.0.1:${port}`, trustProxy: false }
    : {}),
});
let server;
try {
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(port, "127.0.0.1", (error) => {
      if (error) reject(error);
      else resolve(listener);
    });
  });
} catch (error) {
  db.close();
  if (error.code === "EADDRINUSE")
    throw new Error(
      `Port ${port} is already in use. Try npm run demo -- 3010.`,
    );
  throw error;
}
const base = `http://127.0.0.1:${server.address().port}`;
const day = (offset = 0) =>
  new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const checklist = { body: "good", operation: "good", accessories: "good" };

async function session(credentials) {
  const login = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(credentials),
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

let prepared = false;
try {
  const owner = await session({
    email: "owner@example.com",
    password: "DemoRental3400!",
  });
  const renter = await session({
    email: "renter@example.com",
    password: "DemoRental3400!",
  });
  if (serve) {
    const setup = await session(admin);
    await setup("/api/admin/staff", support);
  }

  // The sample photo is synthetic and present only in a prepared rehearsal.
  const photo = readFileSync(
    new URL("public/images/rehearsal-pressure-washer.jpg", root),
  ).toString("base64");
  await owner(
    "/api/listings/1",
    {
      photo: "data:image/jpeg;base64," + photo,
      available_from: day(),
      available_until: day(30),
      delivery_enabled: true,
      delivery_fee: 8,
      delivery_areas: "Bakersfield",
    },
    "PATCH",
  );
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
  prepared = true;
  console.log(
    "Prepared 20 sample listings and 4 labeled rental scenarios in " + output,
  );
  if (serve) {
    console.log(`
Open in Chrome  ${base}
Renter  renter@example.com / DemoRental3400!
Owner   owner@example.com / DemoRental3400!
Staff   ${support.email} / ${support.password} (support only)

Stop with Ctrl+C. Run npm run demo again for a fresh rehearsal.
`);
    await new Promise((resolve) => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    });
  }
} finally {
  if (!prepared)
    console.error(
      "Rehearsal setup was interrupted. Start again with a fresh database.",
    );
  server.closeIdleConnections();
  await new Promise((resolve) => server.close(resolve));
  db.close();
}
