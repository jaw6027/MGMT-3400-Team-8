# NeighborRent

NeighborRent is a peer-to-peer equipment rental marketplace for people who need a tool for a short project and owners who have equipment sitting idle. Renters can compare local options and book by the day. Individuals and small businesses can set prices, earn from available gear, and manage handoffs. Support staff help follow up on problem rentals.

The business model takes a configurable commission from the equipment rental price. The default is 12%, deducted from owner proceeds. Delivery is optional and its fee goes to the owner. The $3 demo protection entry illustrates a separate charge and provides no insurance or reimbursement. Receipts distinguish the rental total, commission, delivery, refund, and owner proceeds.

## Start the presentation

Install [Node.js 24 or newer](https://nodejs.org/) and Chrome. From the repository root, run the following commands.

```sh
npm ci
npm run demo
```

Keep the terminal open. When it prints the rehearsal address, open Chrome, type **`http://127.0.0.1:3006`** in the address bar, and press Enter. Use the address printed by the command if you start it on another port, for example `npm run demo -- 3010`. Open Chrome on the same computer that runs the command. A loopback address inside a remote workspace is local to that workspace.

| Rehearsal role | Email | Password |
| --- | --- | --- |
| Renter | `renter@example.com` | `DemoRental3400!` |
| Owner | `owner@example.com` | `DemoRental3400!` |
| Support staff | `staff@rehearsal.invalid` | `NeighborRentDemoStaff!` |

The renter and owner also have shortcuts in the **Sign in** dialog. Sign in as staff using the form and open **Staff** for the case queue. Staff credentials apply only to a fresh instance run by `npm run demo`. The launcher binds to loopback, uses a new SQLite file under `data/rehearsals/`, and disables Stripe. The accounts and sample inventory are for local rehearsal only.

To reset, stop the server with **Ctrl+C** and run `npm run demo` again. It creates the same sample states with current dates and preserves the previous rehearsal and any other database. To switch roles, sign out and back in, or use separate Chrome profiles. Incognito windows share cookies with each other. [Presentation walkthrough](PRESENTATION.md)

### Standalone browser demo

Run `node scripts/build-standalone-demo.mjs /path/to/NeighborRent-Interactive-Demo.html` from the checkout, then open the generated file in Chrome. The file contains the 20-item catalog, image assets, an offline [United States location directory](docs/location-data.md) for city, county, state, neighborhood, and ZIP searches, sorting, an itemized calculator, a multi-item rental cart, and practice reviews. Submit from a listing or check out the cart as one simulated request with a saved order number and card, Apple Pay, Google Pay, or PayPal as the simulated method. The checkout and calculator share a 5% service fee and an 8.25% demo sales tax. A separate $25 refundable deposit applies per unit priced at $30/day or more. The potential late fee is 150% of the daily rate per unit per late day and is excluded from the estimated total. Open the downloaded file directly in Chrome with browser storage enabled. Cart contents, requests, and practice reviews stay in the current Chrome profile and file location. The full rehearsal remains available for owner and staff workflows.

## Technology and standard local startup

The app uses Node.js 24, Express, and SQLite via `node:sqlite`. Express serves plain HTML, JavaScript modules, and CSS. SQLite stores listings, reservations, sessions, condition records, cases, reviews, and transaction events. `server.js` provides the API and authentication. Separate modules handle the booking lifecycle, coordination, commerce, staff permissions, and optional Stripe test processing. Chromium and Playwright run the browser workflows.

For regular local development:

```sh
npm ci
npm start
```

Open `http://127.0.0.1:3000`. The standard server uses `data/marketplace.sqlite` and listens on all interfaces. `DATABASE_PATH` and `PORT` override those defaults. Use the presentation command for supervised demos so you start with independent data.

## Map and distance search

Enter a city and state or five-digit ZIP in the location field, then choose **Within 5, 10, 25, 50, or 100 miles**. Results show estimated miles and support **Nearest first** sorting. Existing equipment, price, category, and date filters still apply. Choose **Show map** to explore the matching pickup areas and open equipment from a marker. Multiple items in the same area share a marker. This is available in the server app, `docs/` demo, and generated standalone HTML.

Owners can add **Pickup ZIP for map (optional)** when creating or editing a listing. Existing listings remain intact; recognized city/ZIP areas can be located, and sample listings are migrated to their catalog ZIPs. Other listings still appear in ordinary browsing but are excluded from radius results until the owner supplies a location. Exact street addresses are not needed for the map. Location-directory centers and distances are approximate; the app does not estimate driving routes.

Base tiles use OpenStreetMap and require internet; they load only when the map is opened. The location directory, distance calculation, and map library are local, so filtering and markers work when base tiles are unavailable. See [location sources and attribution](docs/location-data.md).

Run `npm run test:map` for the dedicated distance and map checks. It exercises the full app, static demo and standalone file, including mobile layout. Repeatable map browser checks substitute local test tiles for the external provider.

## Working features

- Equipment search by name/description, category, neighborhood or ZIP text, daily budget, and rental dates.
- Account registration, sign-in, sign-out, hashed passwords, and expiring HTTP-only sessions.
- Owner listing creation, editing, pausing/resuming, and removal with authorization checks.
- One optional JPEG, PNG, or WebP photo per listing (up to 2 MB), stored in SQLite; local category illustrations are used as fallbacks.
- Owner-set availability windows, visible reserved dates, and availability checks at request and approval time.
- Shareable listing detail links, daily-price sorting, descriptions, daily prices, and pickup area.
- Booking dates and messages retained through the sign-in step.
- Rental requests with dates, messages, and a server-calculated total. Both pickup and return days are charged; maximum 30 days.
- Owner approval/decline and renter cancellation through **My rentals**.
- Approval blocks overlapping dates and automatically declines competing pending requests. Cancellation frees approved dates.
- Email contact details shared with the participants only after approval, with a mail link available alongside on-platform coordination.
- Responsive desktop/mobile interface with inline errors and empty states.

## Rental workflow

1. Open an equipment listing, choose dates, and submit a request with a pickup message.
2. The owner approves or declines in **My rentals**. Approval reserves the inclusive dates, declines competing pending requests, and reveals contact details for coordinating the handoff.
3. The renter opens **Rental record** and records a **demonstration payment**. No card or bank details are requested and no funds move. Cancellation before pickup frees the dates and voids any demo payment, including when the pickup date has passed. Once both parties confirm pickup, the renter can no longer cancel.
4. On an agreed rental date, both parties record the equipment body, operation, and accessories. They can add notes and one JPEG, PNG, or WebP photo each. Both review the two records and confirm before the rental becomes active.
5. At return, both parties record and confirm condition again. Either can report damage, missing accessories, late return, an incorrect listing, a handoff disagreement, or another rental concern. Both can update a case or propose a resolution. The other party must accept the resolution. The issue and update history stay in the rental record.
6. Either participant can complete the rental after both return confirmations and resolution of all reported issues. A participant who flagged a return checklist concern must file an issue before completion.

Use **Find equipment for a project** to narrow the catalog by a common job and check what to ask the owner before requesting. **Rental timeline** links to payment, pickup, active rental, return, unresolved issue, and completed records. Use **Refresh record** to see the other participant’s latest updates while a record is open.

## Coordination, notifications, and support

- Open **Coordinate rental** after approval. Either participant can propose a pickup or return time in their local time zone, a meeting location, and instructions. The other can confirm or request changes. Times stay within the approved reservation dates. A new proposal leaves the last confirmed plan in place until the other party accepts the change. Each appointment retains its proposal, confirmation, and change-request history. Cancellation preserves the record and disables further scheduling.
- **Notifications** collects new approvals, outstanding demo payments, appointment proposals and changes, appointments in the next 24 hours, overdue returns, incomplete condition checks, and open support cases. Open a reminder to jump to its rental task. Reminders refresh while the inbox is visible and reads are saved per account. The app does not send email or push notifications. An active rental becomes overdue at the confirmed return appointment or when its final reserved UTC day ends if no return appointment was confirmed.
- **Support** lists open and resolved cases across the signed-in participant’s rentals. File a case from an approved rental before completion. Cases keep the reporter, submitted date, optional supporting image, notes, and status history. An unresolved case blocks completion. Either party can request an investigation, dispute a case, or suggest terms. Resolution requires acceptance from the other participant. Cases remain accessible after a reservation is cancelled. The app does not assign fault or move funds.
- The **Rental Readiness Scorecard** shows required payment and handoff steps, marks coordination separately, and switches to return checks once the rental is active. **My rentals** puts upcoming actions first and shows confirmed appointments, estimated owner proceeds, equipment out, and rental history.
- **Rent again** takes a renter from a completed rental to the live listing, where they can select fresh dates and submit a new request. Owner-written **equipment care and safety notes** are available on the public listing and in the rental record.

## Listing and availability

Owners can add or edit equipment from **My rentals**. Leave dates empty for flexible availability. Pausing stops new requests and approval, while preserving existing approved bookings. A shortened availability window automatically declines pending requests outside it. Upcoming approved rentals must remain inside the window. Open handoffs and upcoming approved rentals prevent removal.

**Copy listing link** exposes a public `/listings/ID` URL with the latest equipment details, photo, price, and availability. Existing `/#listing/ID` links still work. The host must be reachable by the recipient. Removed listings no longer open. An overdue item blocks new requests until it is returned.

## Pricing, receipts, and earnings

New bookings store an immutable server-calculated quote in integer cents. Commission is deducted from the equipment value. Set `MARKETPLACE_COMMISSION_BPS` at startup to change the rate for new requests. The default is 1200 basis points (12%). Saved booking quotes keep their original rates and options.

Owners can enable delivery, set a flat drop-off fee, and list supported neighborhoods or ZIP codes. Renters choose pickup or delivery when available. The owner receives the delivery fee in the simulated allocation. Both parties arrange the drop-off and return in the rental record. The $3 optional demo protection entry models a separate charge and provides no insurance, claims, or reimbursements. The calculator still supports standalone delivery, protection, and direct-cost scenarios.

Approval enables a simulated charge. Eligible cancellation after the charge records one full simulated refund and frees the reserved dates. Cancellation before payment records no refund. Completion makes the owner proceeds eligible for a demonstration payout after both return checks and issue resolution. No funds or card details are handled. A receipt connects the quote with charge, refund, cancellation, and earnings events. Historical demo entries are imported without inventing event times or missing fee breakdowns.

Open **Transactions and earnings** in **My rentals** for itemized records, expected and earned owner proceeds, completed and upcoming rentals, popular equipment, and monthly performance. The owner forecast applies a chosen occupancy percentage to currently free days over 30 days. The listing price comparison uses active listings with the same category and area, marks sample listings, and compares daily equipment prices.

## Ratings and staff tools

After completion, each renter and owner may leave one star rating and written review for the other participant. Renter reviews also appear on the associated equipment listing, newest first. Illustrative sample feedback is labeled and excluded from rental-review averages. Public profiles show display names, optional bios, verified rental reviews, and completed counts by role. A verified review confirms participation in a completed rental. Signed-in users can report a review for staff moderation.

To enable the restricted staff view, supply `NEIGHBORRENT_ADMIN_EMAIL` and `NEIGHBORRENT_ADMIN_PASSWORD` through the deployment environment. Use a dedicated, unused email and a strong unique password of at least 16 characters. The app provisions a separate staff account and rejects attempts to use an existing customer account. Both settings are required and should be supplied through secure configuration. The browser suite uses a temporary staff account against an isolated database.

The **Staff** view separates completed rental transaction value from commission revenue, pass-through charges, owner proceeds, and estimated contribution. It also shows refunds and repeat-renter activity. Staff can review submitted evidence, add private investigation notes and internal proposals, flag cases for further attention, and moderate reported reviews. Staff neither determines fault nor changes the rental closure gate or applies charges. The queue records escalation for follow-up. It has no outbound staff alerting.

## Validation

```sh
npm test
npm run test:browser
```

Tests use isolated SQLite databases and cover existing reservations and listing management, additive migrations, fee calculations, demo charges and refunds, delivery and protection, verified reviews, staff authorization, scheduling and history, private reminders and evidence, overdue holds, disputed issues, and completion. Browser workflows also exercise owner edits and share links in a clean context, renter sign-in and draft recovery, project filters, the calculator, task links, readiness, repeat rentals, and two-sided pickup and return. Browser checks use Chromium at `/usr/bin/chromium` and save screenshots in `/workspace/artifacts` in the class cloud environment.

Open [the customer validation workbook](validation/two-sided-customer-validation.xlsx) to collect interviews separately for students, homeowners, and equipment owners. Use **Open Questions** for pending follow-up. The project contains no verified interview responses to prefill.

## Current scope

This is a single-server class prototype. Appointments store a shared UTC time and show a local equivalent. Support cases are resolved by the rental participants. Owner-coordinated delivery is available on eligible listings. Real payments, payouts, refunds, automated dispatch, insurance, deposits, outbound notifications, and third-party dispute mediation remain outside this prototype. Availability uses inclusive dates and UTC day boundaries. Photos are stored in SQLite, with one optional image per listing and one per participant at each handoff, and one per support case.

For a public deployment, configure HTTPS, durable database backups, account recovery and verification, and a dispute and abuse response process. Use the separate production and demonstration setup below.

## Launch and demonstration setup

### Production-style startup

The app serves native JavaScript, CSS, and HTML through Express. There is no separate frontend build.

1. Provision a Node.js 24+ server, a writable persistent volume for SQLite, and an HTTPS reverse proxy bound to your public hostname. Run one application process against the database.
2. Run `npm ci --omit=dev` in the checkout. Set production environment variables through the host service. A minimal startup is:

   ```sh
   NODE_ENV=production SEED_DEMO=false \
     NEIGHBORRENT_APP_ORIGIN=https://rent.example.com \
     DATABASE_PATH=/persistent/marketplace.sqlite PORT=3000 npm start
   ```

   Replace the example origin with the exact HTTPS origin, without a trailing slash. Keep the backend port reachable only through the proxy. If necessary, configure `NEIGHBORRENT_TRUST_PROXY` with the exact trusted proxy address or subnet so login rate limits can distinguish clients. Protect the persistent directory and configure SQLite-aware backups and restore checks. The app does not load environment files automatically.
3. Use a dedicated staff account provisioned with `NEIGHBORRENT_ADMIN_EMAIL` and `NEIGHBORRENT_ADMIN_PASSWORD` if staff workflows are needed. Keep these values in the host's secret configuration. A clean production database starts with an empty catalog. Startup rejects a database containing shared demo accounts when demo seeding is disabled. Existing databases migrate on startup, so back up a database before upgrading.
4. Check the public homepage, `/api/me`, sign-in, secure cookies, and a sharing URL through HTTPS. Confirm a restart preserves an isolated test record and that the staff page denies ordinary accounts. Verify the external Stripe test setup below before exercising provider checkout.

A hosting target, public domain/TLS route, and durable volume still have to be supplied for public deployment. A real customer pilot also needs verified payment and account operations, recovery and support procedures, and an agreed equipment liability and dispute policy.

### Rehearsal data and deployment status

`npm run demo` prepares 20 labeled sample listings and four records prefixed with **DEMO scenario**. They cover a pending request, a reservation awaiting payment, an active rental, and a returned rental with an open case. Listings use generated demonstration images and illustrations. The records contain simulated payments and sample evidence notes. They contain no actual reviews, customer research, or transactions.

For manual database preparation, run `npm run demo:prepare -- data/custom-rehearsal.sqlite` with an unused filename. It refuses to overwrite a database. Use `npm run demo` when you also want the local support account.

NeighborRent has no public deployment or verified public URL. A Node host with persistent storage and an HTTPS reverse proxy can run the current app. Use the production instructions above for deployment and keep the rehearsal database separate.

## Operations release

### Stripe test checkout

Demo payments are available with no extra configuration. Optional Stripe test checkout uses Stripe-hosted Checkout and card-only payment methods. Use an isolated database and Stripe test accounts when enabling it.

- Set `NEIGHBORRENT_STRIPE_TEST_KEY` to a Stripe test secret key, `NEIGHBORRENT_STRIPE_WEBHOOK_SECRET` to the signing secret for the endpoint, and `NEIGHBORRENT_PAYMENT_ORIGIN` to the canonical application origin without a trailing slash. Set credentials through the deployment environment.
- Configure `POST /api/payments/stripe/webhook` in the Stripe test account, or forward the test events from the Stripe CLI to your local server. Subscribe to `checkout.session.completed`, `checkout.session.expired`, `payment_intent.payment_failed`, `refund.created`, `refund.updated`, `refund.failed`, `transfer.created`, and `transfer.reversed`.
- Optionally set `NEIGHBORRENT_STRIPE_TEST_OWNER_ACCOUNTS` to a JSON object mapping NeighborRent owner user IDs to provisioned Stripe Connect **test** account IDs. The platform uses separate charges and transfers. Finance staff can submit the owner allocation after rental completion. The transfer is to the connected test account balance. Bank payouts and connected account onboarding are outside this integration.
- Browser redirects only return to the rental. Signed webhooks update the booking and transaction state. The server validates mode, amount, currency, and provider references. Retried checkouts, refunds, and transfers reuse stable idempotency keys. If a test checkout is open, close it and wait for the expiry event before using demo payment or cancelling. If an approved reservation is cancelled after a confirmed test payment, finance submits its queued full test refund. Reconciliation compares the local record to Stripe and records an available test processing fee. A legacy checkout charged after the reservation ended closes the reservation and queues a full test refund. Finance staff must submit the refund. Failed or out-of-window retries require staff reconciliation.
- Keep the public origin and same-origin request protection correctly configured on the HTTP server or reverse proxy. A hosted checkout requires a reachable webhook and authenticated routes.

**Live activation requires code and operational review.** The current adapter rejects live secret keys and live webhook events. Before enabling live mode, provision and verify a Stripe Connect platform account, supported countries/currencies and live connected accounts, use hosted Connect onboarding, configure a live signing endpoint and credentials with strict mode separation, and implement settlement/payout reconciliation, monitoring, refunds and chargebacks. Remove simulated fees from live quotes unless the corresponding services are in place. Verify applicable terms, tax collection and fund flow with the payment provider. The tests use a mocked provider and actual signature verification in the app.

### Staff permissions

Provision the bootstrap administrator using the two existing staff environment settings. The administrator can create dedicated staff accounts, change roles, and suspend accounts. Support representatives handle rental cases and review reports. Dispute specialists handle cases. Finance managers can reconcile test transactions, issue eligible test refunds and transfers, and view marketplace intelligence. Administrators have all permissions. Suspensions and role changes invalidate sessions. Share initial staff credentials securely. Email invitations and MFA are outside this release.

The case queue prioritizes overdue work, then urgency. Authorized case staff can assign cases, set priorities and UTC escalation deadlines, review evidence, add internal notes, and claim the next unassigned case. Workload shows open, overdue, and resolved assignments. Staff activities remain private. Participant agreement and financial controls continue to govern closure and funds.

### Delivery, demand, and profitability

Owners set listing-level service areas, flat fees, weekly UTC service days/hours, and minimum notice. Rental availability supplies the date bounds. Renters can request a drop-off in the quote. The agreed appointment stays in the Coordination Center, and an owner can mark preparing, out for delivery, and delivered after confirmation and payment. Return and completion still use the existing condition and dispute rules. The owner coordinates physical delivery.

My rentals links to private saved equipment and owner opportunities. The no-results screen lets a signed-in renter register interest in a controlled equipment category or item. Owner demand shows aggregate 30-day signals and bookable supply by area. Searches and interests are deduplicated by account and day. Sample listings and shared demo accounts are excluded from the new intelligence metrics.

Finance and administrators can open the Rental Intelligence Dashboard for request trends, category performance, low-conversion listings, repeat renters, average quoted rental value and contribution, delivery fee and expense scenarios, and case resolution times. Case times come from recorded resolution events. The Profitability Analyzer compares two 30-day scenarios with daily price, available days, occupancy, commission, delivery fees/expenses and other costs. It can preload an owner's actual free days and current price.
