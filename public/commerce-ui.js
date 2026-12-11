import { accountTools, providerTools, triageTools } from "./operations-ui.js";
import { rentalPricing } from "./pricing.js";
import { issueKinds, issueStatuses, recordedTime } from "./coordination-ui.js";

const eventLabels = {
  charge: "Simulated charge",
  refund: "Simulated full refund",
  cancel: "Reservation cancelled",
  earnings: "Owner earnings eligible in demo",
};
const payoutLabels = {
  eligible_demo: "Eligible in demo",
  awaiting_completion: "Pending rental completion",
  unitemized: "Legacy allocation unavailable",
  none: "None",
};
const staffActions = {
  note: "Investigation note",
  proposal: "Internal resolution proposal",
  escalated: "Escalated for follow-up",
  cleared: "Escalation cleared",
};

function metrics(rows) {
  return `<dl class="commerce-metrics">${rows
    .map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`)
    .join("")}</dl>`;
}

export function receipt(b, money, breakdown) {
  const t = b.transaction;
  return `<section class="demo-receipt" aria-label="Demo receipt">
    <h4>${t.events.some((event) => event.kind === "charge") ? "Demo receipt" : "Demo payment summary"} · ${t.reference}</h4>
    ${metrics([
      ["Simulated collected", money(t.charged)],
      ["Simulated refunded", money(t.refunded)],
      ["Net simulated collection", money(t.netCollected)],
      [
        "Expected owner proceeds",
        t.expectedOwner === null ? "—" : money(t.expectedOwner),
      ],
      [
        "Owner earnings recorded",
        t.ownerEarned === null ? "—" : money(t.ownerEarned),
      ],
      ["Owner payout", payoutLabels[t.payout]],
    ])}
    ${
      t.events.length
        ? `<ol class="financial-events">${t.events
            .map(
              (
                event,
              ) => `<li>${event.kind === "earnings" && event.amount === null ? "Legacy earnings allocation unavailable" : eventLabels[event.kind]}
      ${event.kind !== "cancel" && event.amount !== null ? " · " + money(event.amount) : ""}
      · ${event.recorded_at ? recordedTime(event.recorded_at) : "Imported demo record · date unavailable"}</li>`,
            )
            .join("")}</ol>`
        : ""
    }
    ${
      breakdown
        ? `<details><summary>Price breakdown · ${money(b.total)}</summary>${breakdown}</details>`
        : `<p>Original reservation total: <strong>${money(b.total)}</strong>. This reservation predates itemized pricing.</p>`
    }
    <p class="fine">Simulated only. No funds were collected, refunded, or paid out.</p>
    </section>`;
}

export function financialPage(data, { escape, money, taskHref }) {
  const { owner } = data;
  const status = (row) =>
    row.providerPayment?.refund
      ? "Stripe test refund · " + row.providerPayment.refund
      : row.providerPayment?.state &&
          (row.providerPayment.state !== "expired" || row.payment === "unpaid")
        ? "Stripe test checkout · " + row.providerPayment.state
        : row.status === "cancelled"
          ? row.payment === "demo_void"
            ? "Cancelled · refunded in demo"
            : "Cancelled · no charge"
          : row.status !== "approved"
            ? row.status
            : row.stage === "completed"
              ? "Completed"
              : row.payment === "demo_paid"
                ? "Demo payment recorded"
                : "Awaiting demo payment";
  return `<section class="dashboard">
    <h1>Transactions and earnings</h1><p><a class="button outline" href="#analyzer">Compare profitability scenarios</a></p><p class="fine">All financial activity is simulated. Figures are in USD.</p>
    ${
      data.forecast.length || data.history.some((item) => item.role === "owner")
        ? `
      <section class="rental-overview"><h2>Owner earnings</h2>
      ${metrics([
        ["Completed equipment rental value", money(owner.rentalValue)],
        ["Marketplace commission", money(owner.commission)],
        ["Estimated net proceeds earned", money(owner.earned)],
        ["Expected proceeds from open rentals", money(owner.expected)],
        ["Completed rentals", owner.completed],
        ["Upcoming rentals", owner.upcoming],
      ])}
      ${owner.unitemized ? `<p class="fine">${owner.unitemized} older completed rentals have no verified fee split or owner allocation.</p>` : ""}
      <div class="finance-columns">
        <div><h3>Most rented equipment</h3>${
          owner.popular.length
            ? `<ol>${owner.popular
                .slice(0, 5)
                .map(
                  (item) =>
                    `<li>${escape(item.title)} · ${item.count} completed</li>`,
                )
                .join("")}</ol>`
            : "<p>No completed rentals yet.</p>"
        }</div>
        <div><h3>Performance by month</h3>${
          owner.trend.length
            ? `<ul>${owner.trend
                .map(
                  (row) =>
                    `<li>${escape(row.month)} · ${row.count} completed · ${money(row.earnings)} net</li>`,
                )
                .join("")}</ul>`
            : "<p>Newly completed rentals will appear here.</p>"
        }</div>
      </div></section>`
        : ""
    }
    ${
      data.forecast.length
        ? `<section class="rental-overview"><h2>30-day earnings forecast</h2>
      <p>Try an occupancy assumption for currently free days. The estimate uses the listed daily price and current commission. It excludes delivery, protection, and existing reservations.</p>
      <div class="field-row"><div><label for="forecast-listing">Listing</label><select id="forecast-listing">${data.forecast
        .map(
          (item) => `<option value="${item.id}">${escape(item.title)}</option>`,
        )
        .join("")}</select></div>
      <label>Assumed occupancy (%)<input type="number" id="forecast-occupancy" min="0" max="100" value="50"></label></div>
      <div id="forecast-results" aria-live="polite"></div></section>`
        : ""
    }
    <section><h2>Transaction history</h2>
      ${
        data.history.length
          ? `<ul class="updates-list">${data.history
              .map(
                (row) => `<li>
        <a href="${taskHref(row.id, "payment")}"><strong>${escape(row.title)} · ${row.role === "owner" ? "Owner" : "Renter"}</strong>
        <span>${row.transaction.reference} · ${escape(row.start)} to ${escape(row.end)} · ${status(row)}</span></a>
        <strong>${money(row.total)}</strong></li>`,
              )
              .join("")}</ul>`
          : '<p class="empty">No rental transactions yet.</p>'
      }
    </section></section>`;
}

export function wireForecast(data, root, money) {
  const listing = root.querySelector("#forecast-listing");
  if (!listing) return;
  const occupancy = root.querySelector("#forecast-occupancy");
  const results = root.querySelector("#forecast-results");
  const render = () => {
    const item = data.forecast.find(
      (entry) => entry.id === Number(listing.value),
    );
    const rate = occupancy.valueAsNumber;
    if (!item || !Number.isFinite(rate) || rate < 0 || rate > 100) {
      results.textContent = "Enter an occupancy assumption from 0% to 100%.";
      return;
    }
    const days = Math.floor((item.freeDays * rate) / 100);
    const quote = rentalPricing({
      equipment: item.price * days,
      commissionBps: data.commissionBps,
    });
    results.innerHTML = metrics([
      ["Available days", item.freeDays],
      ["Forecast rental days", days],
      ["Estimated net", money(quote.ownerProceeds)],
    ]);
  };
  occupancy.oninput = render;
  listing.onchange = render;
  render();
}

export function profilePage(profile, own, viewerId, escape) {
  return `<section class="dashboard">
    <h1>${escape(profile.name)}</h1>
    ${profile.bio ? `<p class="record-notes">${escape(profile.bio)}</p>` : ""}
    ${metrics([
      ["Completed as owner", profile.owned],
      ["Completed as renter", profile.rented],
      [
        "Average verified rating",
        profile.count
          ? `${profile.average.toFixed(1)} / 5 (${profile.count})`
          : "No ratings yet",
      ],
    ])}
    ${
      own
        ? `<details><summary>Edit profile bio</summary><form id="profile-form">
      <label>About you<textarea name="bio" maxlength="400">${escape(profile.bio)}</textarea></label>
      <p class="form-error" role="alert"></p><button class="dark" type="submit">Save bio</button></form></details>`
        : ""
    }
    <h2>Verified rental reviews</h2><p class="fine">The reviewer participated in a completed rental. Completion counts describe activity on NeighborRent.</p>
    ${
      profile.reviews.length
        ? profile.reviews
            .map(
              (review) => `<article class="issue-record">
      <h3>${review.stars} / 5 stars · ${review.subject_role === "owner" ? "Equipment owner" : "Renter"}</h3>
      <p><strong>Verified rental</strong> · ${escape(review.author)} · ${escape(review.posted)}</p>
      <p class="record-notes">${escape(review.body)}</p>
      ${
        viewerId && viewerId !== review.authorId
          ? `<details><summary>Report this review</summary><form id="report-review-${review.id}" data-review-report="${review.id}">
        <label>Report reason<textarea name="notes" maxlength="500" required></textarea></label>
        <p class="form-error" role="alert"></p><button class="outline" type="submit">Submit report</button></form></details>`
          : ""
      }
    </article>`,
            )
            .join("")
        : '<p class="empty">No published reviews yet.</p>'
    }</section>`;
}

export function staffPage(data, { escape, money }) {
  const b = data.business;
  const can = (permission) => data.permissions.includes(permission);
  return `<section class="dashboard"><h1>Marketplace administration</h1><p class="fine">Restricted staff view. All transaction amounts are simulated.</p>
    ${can("intelligence") ? '<p><a class="button outline" href="#intelligence">Rental Intelligence Dashboard</a></p>' : ""}
    ${
      b
        ? `<section class="rental-overview"><h2>Marketplace performance</h2>
      <p class="fine">Delivery pass-through includes fee amounts allocated to owners. Contribution uses the direct costs recorded on each demo quote.</p>
      ${metrics([
        ["Completed rental transaction value", money(b.transactionValue)],
        ["Marketplace commission revenue", money(b.commission)],
        ["Pass-through charges", money(b.passThrough)],
        ["Estimated marketplace contribution", money(b.contribution)],
        ["Owner proceeds earned", money(b.ownerEarned)],
        ["Completed rentals", b.completed],
        ["Repeat renters", b.repeatRenters],
        ["Repeat completed bookings", b.repeatBookings],
        ["Simulated charges", money(b.charges)],
        ["Simulated refunds", money(b.refunds)],
        ["Net simulated collections on open rentals", money(b.inProgress)],
      ])}
      ${b.unitemized ? `<p class="fine">${b.unitemized} completed rentals lack itemized financial data.</p>` : ""}
    </section>${providerTools(data.provider, money)}`
        : ""
    }
    ${
      can("cases")
        ? `<h2>Open rental cases</h2>
    <button type="button" class="dark" id="claim-case">Claim next unassigned case</button>
    <details><summary>Team workload</summary><ul>${data.workload
      .map(
        (row) =>
          `<li>${escape(row.name)} · ${row.open} open · ${row.overdue} overdue · ${row.resolved} resolved assignments</li>`,
      )
      .join("")}</ul></details>
    ${
      data.cases.length
        ? `<ul class="updates-list">${data.cases
            .map(
              (item) => `<li>
      <a href="#staff-case/${item.id}"><strong>${issueKinds[item.kind]} · ${issueStatuses[item.status]}</strong>
      <span>${escape(item.title)} · Rental #${item.booking_id} · ${recordedTime(item.created_at)} · ${item.priority} · ${escape(item.assignee ?? "Unassigned")}</span></a>
      ${item.overdue ? '<span class="notice-badge">Overdue</span>' : ""}
      ${item.escalation === "escalated" ? '<span class="notice-badge">Escalated</span>' : ""}</li>`,
            )
            .join("")}</ul>`
        : '<p class="empty">No open cases.</p>'
    }
    `
        : ""
    }
    ${
      can("moderation")
        ? `<h2>Review reports</h2>
    ${
      data.reviewReports.length
        ? data.reviewReports
            .map(
              (report) => `<article class="issue-record">
      <p>${report.stars} / 5 stars · ${recordedTime(report.created_at)}</p>
      <blockquote class="record-notes">${escape(report.body)}</blockquote>
      <p class="record-notes">${escape(report.notes)}</p>
      <form id="moderate-${report.id}" data-review-moderate="${report.id}">
        <label>Moderation action<select name="action"><option value="dismiss">Dismiss report</option><option value="hide">Hide review</option></select></label>
        <label>Moderation rationale<textarea name="notes" maxlength="500" required></textarea></label>
        <p class="form-error" role="alert"></p><button type="submit" class="outline">Save decision</button>
      </form></article>`,
            )
            .join("")
        : '<p class="empty">No pending review reports.</p>'
    }
    `
        : ""
    }
    ${can("accounts") ? accountTools(data.accounts, escape) : ""}</section>`;
}

export function staffCasePage(item, escape) {
  const image = (source, alt) =>
    source
      ? `<div class="condition-photo"><img src="${escape(source)}" alt="${alt}"></div>`
      : "";
  return `<section class="dashboard">
    <a href="#staff">Back to administration</a><h1>Case #${item.id} · ${issueKinds[item.kind]}</h1>
    <p>${escape(item.title)} · Rental #${item.booking_id} · ${escape(item.start)} to ${escape(item.end)}</p>
    <p><strong>${issueStatuses[item.status]}</strong> · Reported by ${item.reporter} · ${recordedTime(item.created_at)}</p>
    <p class="record-notes">${escape(item.notes)}</p>${image(item.evidence, "Submitted case evidence")}
    ${triageTools(item, escape)}
    <h2>Participant history</h2>
    ${item.resolution ? `<p><strong>Participant resolution</strong> · ${escape(item.resolution)}</p>` : ""}
    <ol>${item.history
      .map(
        (
          event,
        ) => `<li>${event.role} · ${issueStatuses[event.status]} · ${recordedTime(event.created_at)}
      <p class="record-notes">${escape(event.notes)}</p></li>`,
      )
      .join("")}</ol>
    <details><summary>Handoff documentation</summary>${
      item.inspections.length
        ? item.inspections
            .map(
              (record) =>
                `<article class="issue-record"><h3>${record.phase} · ${record.role}</h3>
      <ul>${Object.entries(JSON.parse(record.checklist))
        .map(
          ([key, value]) =>
            `<li>${escape(key)} · ${escape(value.replaceAll("_", " "))}</li>`,
        )
        .join("")}</ul>
      <p class="record-notes">${escape(record.notes)}</p>${image(record.photo, "Handoff condition evidence")}</article>`,
            )
            .join("")
        : "<p>No handoff documentation yet.</p>"
    }</details>
    <section class="rental-overview"><h2>Internal investigation</h2>
      <p>Staff notes, proposals, and escalation are private. Case closure and financial outcomes remain governed by participant and rental rules.</p>
      ${
        item.staff.length
          ? `<ol>${item.staff
              .map(
                (
                  event,
                ) => `<li>${staffActions[event.action] ?? "Assignment update"} · ${escape(event.actor)} · ${recordedTime(event.created_at)}
        <p class="record-notes">${escape(event.notes)}</p></li>`,
              )
              .join("")}</ol>`
          : "<p>No staff entries yet.</p>"
      }
      <form id="staff-case-form"><label>Staff action<select name="action">${Object.entries(
        staffActions,
      )
        .map(([value, label]) => `<option value="${value}">${label}</option>`)
        .join("")}</select></label>
      <label>Staff notes<textarea name="notes" maxlength="1000" required></textarea></label>
      <p class="form-error" role="alert"></p><button type="submit" class="dark">Save staff update</button></form>
    </section></section>`;
}
