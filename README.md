# NeighborRent

A working MGMT 3400 local equipment marketplace. NeighborRent is a placeholder brand the team can change.

## Run locally

Use Node.js 24 or newer.

```sh
npm ci
npm start
```

Open http://localhost:3000. The server listens on all interfaces. Set `PORT` to change the port. SQLite data persists in `data/marketplace.sqlite` and is excluded from Git. Set `DATABASE_PATH` to choose another database file.

## Try both sides

Click **Sign in → Try as renter** to request equipment, then sign out and choose **Try as owner** to review the request. For sample listings, the two demo accounts are:

- `renter@example.com` / `DemoRental3400!`
- `owner@example.com` / `DemoRental3400!`

These are shared class demonstration accounts. Use sample information in them. Demo equipment is labeled and does not represent real available inventory. New users can create their own account and both rent and list items. New listings, users, and requests are stored in the database.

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
3. The renter opens **Rental record** and records a **demonstration payment**. No card or bank details are requested and no funds move. Eligible cancellation frees the dates and voids the demo payment. Once pickup is confirmed by both parties the renter can no longer cancel the reservation.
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

After completion, each renter and owner may leave one star rating and written review for the other participant. Public profiles show display names, optional bios, verified rental reviews, and completed counts by role. A verified review confirms participation in a completed rental. Signed-in users can report a review for staff moderation.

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

For a public deployment, configure HTTPS, durable database backups, account recovery and verification, and a dispute and abuse response process. Use `NODE_ENV=production` behind HTTPS for secure session cookies. Use `SEED_DEMO=false` with a new database to omit the shared demo accounts.

For a future Stripe Connect integration, use hosted checkout and onboarding. Store provider event IDs and payment, refund, and transfer references alongside booking references. Verify webhook signatures, handle duplicate and out-of-order events, reconcile provider balances, and keep transfer eligibility tied to completed rentals. Define the dispute and refund policy and verify the provider account configuration before enabling live mode.
