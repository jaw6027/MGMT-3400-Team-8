# NeighborRent presentation walkthrough

Allow about 10 minutes. Open a fresh rehearsal before presenting so the four sample reservations use current dates.

## 1. Open the marketplace

Run `npm ci`, then `npm run demo`. In Chrome, open **`http://127.0.0.1:3006`** on the computer running the app. Keep the terminal open. Use two separate Chrome profiles for the renter and owner, or switch accounts in one window. Use [the local rehearsal accounts](README.md#start-the-presentation). All inventory and payments in this walkthrough are samples.

Introduce the problem in one sentence. A renter needs a tool for a short job, and a nearby owner has one available. NeighborRent handles discovery, reservations, and handoff records.

## 2. Request and approve a rental

1. As the renter, browse **Cleaning** and open **Electric pressure washer**. Show the photo, daily rate, availability, and owner profile.
2. Choose today for pickup and tomorrow for return. Leave **Pickup** selected and demo protection unchecked. Enter a short project message and select **Request to rent**.
3. Expand the price breakdown. The two-day equipment total is **$70.00**. With the default 12% rate, the commission is **$8.40** and expected owner proceeds are **$61.60**. Delivery is optional and separately priced.
4. As the owner, open **My rentals** and approve the request with the message you just entered. Show the reservation status and expected proceeds. A separate seeded pressure-washer request is dated later, so use your new message to identify the right rental.

## 3. Take it through completion

1. As the renter, open that rental record and select **Record demo payment**. Show the receipt and readiness scorecard. No funds move.
2. In **Coordination**, propose a future pickup time and a sample meeting location. As the other party, confirm it. Refresh the rental record when switching accounts. You can also propose and confirm a return time after the pickup time.
3. Both parties save the pickup condition checklist, then each confirms it. The rental becomes active.
4. Repeat the checklists and confirmations for the return. With no open case on this rental, select **Complete rental**. The record can now accept a verified review. Leave it blank during the presentation unless you explicitly want to demonstrate a sample review in this disposable rehearsal.

If the presentation needs a shorter handoff sequence, open the seeded **Drill kit paid and picked up** record to start at the return.

## 4. Show what happens when something goes wrong

1. As the owner or renter, open **Dolly returned with an open support case**. Show that the open missing-accessory case blocks completion.
2. Sign in as the demo support representative and open **Staff**. Open the dolly case or claim it from the queue. Show priority, assignment, and internal notes. The staff account has no financial dashboard access.
3. If demonstrating resolution, switch to a participant and propose a resolution. Have the other participant accept it, then complete the rental. Use the separate dolly case so the main rental demonstration stays independent.

For a cancellation example, use the seeded **Carpet cleaner reserved, awaiting payment** record. Record a demo payment as the renter, then cancel before pickup. Reopen its receipt to show the full simulated refund.

## 5. Close with what is verified

Summarize the tested workflows and describe the commission model. State that demo transactions are simulated, optional Stripe processing is test-mode only, and the application has no public deployment. Stop the server with **Ctrl+C**. Run `npm run demo` again to reset the rehearsal.
