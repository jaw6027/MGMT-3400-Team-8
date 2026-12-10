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
- Email contact details shared with the participants only after approval, with a mail link to arrange pickup. The app does not send email.
- Responsive desktop/mobile interface with inline errors and empty states.

## Rental workflow

1. Open an equipment listing, choose dates, and submit a request with a pickup message.
2. The owner approves or declines in **My rentals**. Approval reserves the inclusive dates, declines competing pending requests, and reveals contact details for coordinating the handoff.
3. The renter opens **Rental record** and records a **demonstration payment**. No card or bank details are requested and no funds move. Eligible cancellation frees the dates and voids the demo payment. Once pickup is confirmed by both parties the renter can no longer cancel the reservation.
4. On an agreed rental date, both parties record the equipment body, operation, and accessories. They can add notes and one JPEG, PNG, or WebP photo each. Both review the two records and confirm before the rental becomes active.
5. At return, both parties record and confirm condition again. Either can report damage or missing accessories. Both can update an issue or propose a resolution. The other party must accept the resolution. The issue and update history stay in the rental record.
6. Either participant can complete the rental after both return confirmations and resolution of all reported issues. A participant who flagged a return checklist concern must file an issue before completion.

Use **Find equipment for a project** to narrow the catalog by a common job and check what to ask the owner before requesting. **Rental timeline** links to payment, pickup, active rental, return, unresolved issue, and completed records. Use **Refresh record** to see the other participant’s latest updates while a record is open.

## Listing and availability

Owners can add or edit equipment from **My rentals**. Leave dates empty for flexible availability. Pausing stops new requests and approval, while preserving existing approved bookings. A shortened availability window automatically declines pending requests outside it. Upcoming approved rentals must remain inside the window. Open handoffs and upcoming approved rentals prevent removal.

**Copy listing link** exposes a public `/listings/ID` URL with the latest equipment details, photo, price, and availability. Existing `/#listing/ID` links still work. The host must be reachable by the recipient. Removed listings no longer open. An overdue item blocks new requests until it is returned.

## Pricing and contribution

The booking stores an immutable server-calculated quote in integer cents. The owner and renter see the same breakdown. Commission is deducted from the equipment value, so changing the percentage changes the owner’s proceeds and marketplace revenue without changing the renter total. Set `MARKETPLACE_COMMISSION_BPS` at startup to change the default for new requests. The default is 1200 basis points (12%). Prior requests retain their saved quote, and older reservations retain their original total.

Use **Fee calculator** to compare rates, delivery, protection, other pass-through fees, and direct transaction costs. Transaction total is equipment value plus pass-through fees. Marketplace revenue is commission. Contribution is marketplace revenue minus the entered direct marketplace cost. Delivery, protection, and other fees are modeled in the calculator. Current reservations charge no such fees and provide no coverage.

## Validation

```sh
npm test
npm run test:browser
```

Tests use isolated SQLite databases and cover existing reservations and listing management, additive migrations, fee calculations, demo payments and cancellation, private condition photos, overdue holds, disputed issues, and completion. Browser workflows also exercise owner edits and share links in a clean context, renter sign-in and draft recovery, project filters, the calculator, and two-sided pickup and return. Browser checks use Chromium at `/usr/bin/chromium` and save screenshots in `/workspace/artifacts` in the class cloud environment.

Open [the customer validation workbook](validation/two-sided-customer-validation.xlsx) to collect interviews separately for students, homeowners, and equipment owners. Use **Open Questions** for pending follow-up. The project contains no verified interview responses to prefill.

## Current scope

This is a single-server class prototype. Pickup arrangements use shared email contact details. No real payment processing, payouts, refunds, delivery, insurance, deposits, or third-party dispute mediation are configured. Availability uses inclusive dates and UTC day boundaries. Photos are stored in SQLite, with one optional image per listing and one per participant at each handoff.

For a public deployment, configure HTTPS, durable database backups, account recovery and verification, and a dispute and abuse response process. Use `NODE_ENV=production` behind HTTPS for secure session cookies. Use `SEED_DEMO=false` with a new database to omit the shared demo accounts.
