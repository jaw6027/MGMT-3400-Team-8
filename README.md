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

## Validation

```sh
npm test
npm run test:browser
```

API tests use isolated in-memory databases plus a temporary legacy database migration fixture and cover access rules, total calculations, booking conflicts, cancellation, and search availability. Browser checks include both the original renter flow and the owner management flow and use isolated databases to exercise sign-in, request, approval, creating a listing, reload persistence, and mobile overflow. Browser checks expect Chromium at `/usr/bin/chromium` and save screenshots in `/workspace/artifacts` in the class cloud environment.

The earlier customer interview workbook remains in `validation/`.

## Current scope

This is a functional class prototype running on one server, not a hosted production marketplace. Location matching uses entered text, not GPS or distance. Listings support a single uploaded photo, with category illustrations as fallbacks. Availability supports one inclusive start/end window, pause/resume, and automatic blocking of approved rentals; recurring schedules and arbitrary blackout dates are not implemented. Photos are stored inline in SQLite for this small prototype; object storage, image re-encoding, and thumbnail generation are future scaling work. Availability currently means no approved booking for the selected dates; owners confirm requests themselves.

Payments, deposits, identity checks, insurance, two-way in-app messaging, email delivery, password reset, and account email verification are not implemented. Request messages and approved-contact sharing support arranging a rental manually. The customer validation workbook remains separate from the app.

For a future public launch, configure HTTPS, durable database storage/backups, verified email and password recovery, and an abuse/moderation process. Set `NODE_ENV=production` behind HTTPS for secure session cookies. Set `SEED_DEMO=false` with a **new database** to start without shared demo accounts. That setting does not remove demo accounts from an existing database.

## Owner listing management

Sign in, open **My rentals**, and select one of **Your listings** to edit its title, category, daily price, neighborhood, description, photo, and availability. Select **+ List an item** to create equipment. Leave availability dates empty for flexible availability or pause the listing to stop new requests. Pausing preserves approved bookings and existing pending requests, but approval requires resuming the listing.

Availability cannot be shortened across an upcoming approved rental. Pending requests outside a newly shortened availability window are declined. Removing a listing hides it from discovery and declines its pending requests while retaining rental history. Upcoming approved rentals prevent removal. Existing booking totals remain unchanged when the daily price is edited.

Renters open an equipment card or a shared `/#listing/ID` link, review its availability and reserved dates, select dates, and send a request. After approval, participants receive each other’s email contact for pickup arrangements. The displayed total is a rental estimate/record; the app does not collect money or add a commission.

Existing SQLite databases migrate automatically on startup with additive columns. No database reset is required. `npm test` covers booking rules, owner authorization, photo validation, availability, pause/removal, search ordering, and legacy database migration/persistence. `npm run test:browser` runs both browser scripts, including photo upload, edit/reload, deep links, filter combinations, sign-in recovery, declining requests, removal, and mobile layout.
