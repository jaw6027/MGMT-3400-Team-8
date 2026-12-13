import { receipt } from "./commerce-ui.js";
import {
  appointmentInstant,
  coordinationSection,
  issueKinds,
  issueStatuses,
  readiness,
  recordedIssue,
  recordedTime,
} from "./coordination-ui.js";
import { rentalPricing } from "./pricing.js";

const roleLabel = { owner: "Owner", renter: "Renter" };
const fields = {
  body: "Body, casing and visible condition",
  operation: "Operation and controls",
  accessories: "Accessories, attachments and parts",
};
const outcomes = {
  good: "Checked and in good condition",
  issue: "Issue noted",
  not_applicable: "Not applicable",
};
export function rentalStage(b) {
  if (b.status !== "approved")
    return {
      pending: "Awaiting owner review",
      declined: "Declined",
      cancelled: "Cancelled",
    }[b.status];
  if (b.stage === "completed") return "Completed";
  if (b.stage === "returned")
    return b.openIssues ? "Returned · issues open" : "Returned";
  if (b.stage === "active") return "Active · return due";
  if (b.end < new Date().toISOString().slice(0, 10))
    return "Reservation window ended";
  return ["demo_paid", "stripe_test_paid"].includes(b.payment)
    ? "Pickup upcoming"
    : "Awaiting demo payment";
}

export function dashboardSummary(bookings) {
  const approved = bookings.filter((b) => b.status === "approved");
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = approved.filter(
    (b) => b.stage === "reserved" && b.end >= today,
  );
  return [
    ["Awaiting payment", upcoming.filter((b) => b.payment === "unpaid")],
    [
      "Upcoming pickups",
      upcoming.filter((b) =>
        ["demo_paid", "stripe_test_paid"].includes(b.payment),
      ),
    ],
    ["Active and due back", approved.filter((b) => b.stage === "active")],
    ["Returned · review", approved.filter((b) => b.stage === "returned")],
    ["Rentals with issues", approved.filter((b) => b.openIssues > 0)],
    ["Completed", approved.filter((b) => b.stage === "completed")],
  ];
}

export function priceBreakdown(pricing, money, label = "Financial breakdown") {
  const p = pricing;
  const rows = [
    ["Equipment rental value", p.equipment],
    ["Delivery charges", p.delivery],
    ["Protection charges", p.protection],
    ["Other fees", p.other],
    ["Renter transaction total", p.total],
    [
      "Owner proceeds" + (p.deliveryToOwner ? " including delivery" : ""),
      p.ownerProceeds,
    ],
    [`Marketplace commission (${p.commissionBps / 100}%)`, p.commission],
    ["Marketplace revenue", p.revenue],
    ["Direct marketplace cost", p.directCost],
    ["Marketplace contribution", p.contribution],
  ];
  return `<section class="price-breakdown" aria-label="${label}"><dl>${rows
    .map(
      ([name, value]) => `<div><dt>${name}</dt><dd>${money(value)}</dd></div>`,
    )
    .join("")}</dl></section>`;
}

export function calculator({ open, money, commissionBps }) {
  const inputs = [
    ["equipment", "Equipment rental value ($)", "70", "0.01", "300000"],
    [
      "commission",
      "Marketplace commission (%)",
      commissionBps / 100,
      "0.01",
      "100",
    ],
    ["delivery", "Delivery charges ($)", "0", "0.01", "300000"],
    ["protection", "Protection charges ($)", "0", "0.01", "300000"],
    ["other", "Other pass-through fees ($)", "0", "0.01", "300000"],
    ["cost", "Direct marketplace cost ($)", "0", "0.01", "300000"],
  ];
  open(
    "MARKETPLACE ECONOMICS",
    `<h2>Rental fee calculator</h2>
    <p>Explore how commission changes owner proceeds and marketplace contribution. Delivery, protection and other fees are modeled as pass-through charges. This calculator is for planning. Reservations use the configured marketplace rate and include equipment rental only.</p>
    <form id="calculator-form" class="field-row">${inputs
      .map(
        ([name, label, value, step, max]) =>
          `<label>${label}<input name="${name}" type="number" min="0" max="${max}" step="${step}" value="${value}" required></label>`,
      )
      .join("")}</form>
    <div id="calculator-results" aria-live="polite"></div>`,
  );
  const form = document.querySelector("#calculator-form");
  const results = document.querySelector("#calculator-results");
  function update() {
    if (!form.checkValidity()) {
      results.textContent =
        "Enter valid amounts and a commission from 0% to 100%.";
      return;
    }
    const values = Object.fromEntries(new FormData(form));
    const cents = (key) => Math.round(Number(values[key]) * 100);
    results.innerHTML = priceBreakdown(
      rentalPricing({
        equipment: cents("equipment"),
        commissionBps: cents("commission"),
        delivery: cents("delivery"),
        protection: cents("protection"),
        other: cents("other"),
        directCost: cents("cost"),
      }),
      money,
    );
  }
  form.addEventListener("input", update);
  form.addEventListener("submit", (e) => e.preventDefault());
  update();
}

export async function rentalRecord(
  id,
  {
    api,
    send,
    open,
    escape,
    money,
    today,
    wireForm,
    toast,
    refresh,
    task,
    caseId,
    current = () => true,
  },
) {
  const endpoint = `/api/bookings/${id}/lifecycle`;
  const root = document.querySelector("#modal-content");
  let b = await api(endpoint);
  if (!current()) return;
  const dialog = document.querySelector("#modal");
  const title = (s) => roleLabel[s];
  const note = (value) => `<p class="record-notes">${escape(value)}</p>`;
  const action = (label, key, extra = "") =>
    `<button type="button" class="outline" data-rental-action="${key}" ${extra}>${label}</button>`;

  function reportForm(phase, own) {
    return `<form id="condition-form"><fieldset><legend>Your ${phase} condition record</legend>
      <div class="inspection-grid">${Object.entries(fields)
        .map(
          ([key, label]) =>
            `<label>${label}<select name="${key}" required>
        <option value="">Choose result</option>${Object.entries(outcomes)
          .map(
            ([value, description]) =>
              `<option value="${value}" ${own?.checklist[key] === value ? "selected" : ""}>${description}</option>`,
          )
          .join("")}
        </select></label>`,
        )
        .join("")}</div>
      <label>Condition notes<textarea name="notes" maxlength="1000" placeholder="Describe wear, damage or included accessories">${escape(own?.notes)}</textarea></label>
      <label>Condition photo (optional)<input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label>
      <small class="fine">One JPEG, PNG, or WebP up to 2 MB. Visible to the two participants.</small>
      ${own?.photo ? '<label class="checkbox-label"><input type="checkbox" name="removePhoto"> Remove saved photo</label>' : ""}
      <p class="form-error" role="alert"></p><button type="submit" class="dark">Save ${phase} condition</button>
      </fieldset></form>`;
  }

  function inspection(phase, editable) {
    const data = b[phase];
    const own = data.reports.find((r) => r.role === b.role);
    const confirmed = data.confirmations.map((c) => c.role);
    if (!editable && !data.reports.length) {
      if (
        b.status !== "approved" ||
        b.stage !== "reserved" ||
        phase !== "pickup"
      )
        return "";
      return `<section class="record-section" id="rental-pickup" tabindex="-1"><h3>Pickup condition</h3>
        <p>Pickup condition checks require payment, an agreed rental date, and confirmation for a requested drop-off.</p></section>`;
    }
    return `<section class="record-section" id="rental-${phase}" tabindex="-1"><h3>${phase === "pickup" ? "Pickup" : "Return"} condition</h3>
      <p>${["owner", "renter"].map((role) => `${title(role)}: ${confirmed.includes(role) ? "confirmed" : "awaiting confirmation"}`).join(" · ")}</p>
      <div class="inspection-grid">${data.reports
        .map(
          (r) =>
            `<article class="inspection-summary"><h4>${title(r.role)} record</h4>
        <ul>${Object.entries(fields)
          .map(
            ([key, label]) =>
              `<li>${label} — ${outcomes[r.checklist[key]]}</li>`,
          )
          .join("")}</ul>
        ${r.notes ? note(r.notes) : ""}${r.photo ? `<div class="condition-photo"><img src="${escape(r.photo)}" alt="${title(r.role)} ${phase} condition photo"></div>` : ""}
        </article>`,
        )
        .join("")}</div>
      ${editable && !confirmed.length ? reportForm(phase, own) : ""}
      ${
        editable && confirmed.length
          ? `<details><summary>Revise your condition record</summary>
        <p>Saving a revision clears any confirmation for this handoff. Both parties will review the updated records.</p>
        ${reportForm(phase, own)}</details>`
          : ""
      }
      ${
        editable && data.reports.length === 2 && !confirmed.includes(b.role)
          ? `<p>Review both records. Confirm only when you agree they document the ${phase} condition.</p>${action(`Confirm ${phase} condition`, "confirm", `data-phase="${phase}"`)}`
          : editable && data.reports.length < 2
            ? "<p>Both parties must save their checklist before either can confirm.</p>"
            : ""
      }</section>`;
  }

  function issueSection(editable) {
    return `<section class="record-section" id="rental-support" tabindex="-1"><h3>Dispute Resolution Center</h3>
      <p>Cases are shared with both participants. Record evidence, discuss the issue, and agree on a resolution. Reporting a case does not determine fault or charge either party.</p>
      ${
        b.issues.length
          ? [...b.issues]
              .sort(
                (a, b) =>
                  Number(a.status === "resolved") -
                  Number(b.status === "resolved"),
              )
              .map(
                (
                  i,
                ) => `<article class="issue-record" id="rental-case-${i.id}" tabindex="-1">
        <h4>${issueKinds[i.kind]} · ${issueStatuses[i.status]}</h4>
        <p>Reported by ${title(i.reporter).toLowerCase()} · ${recordedTime(i.created_at)}</p>${note(i.notes)}
        ${i.evidence ? `<div class="condition-photo"><img src="${escape(i.evidence)}" alt="Supporting case evidence"></div>` : ""}
        ${i.resolution ? `<strong>${i.status === "resolved" ? "Agreed resolution" : "Proposed resolution"}</strong>${note(i.resolution)}` : ""}
        <details><summary>Issue history</summary><ul>${i.history
          .map(
            (event) =>
              `<li>${title(event.role)} · ${issueStatuses[event.status]} · ${recordedTime(event.created_at)}${note(event.notes)}</li>`,
          )
          .join("")}</ul></details>
        ${
          i.status !== "resolved"
            ? `<form id="issue-update-${i.id}">
          <label>Update issue<select name="status">
            <option value="under_investigation">Under investigation</option><option value="disputed">Disputed</option>
            <option value="propose_resolution">Propose a resolution</option>
          </select></label><label>Update notes<textarea name="notes" maxlength="1000" required></textarea></label>
          <p class="form-error" role="alert"></p><button type="submit" class="outline">Save issue update</button>
        </form>${i.proposed_by && i.proposed_by !== b.role ? action("Accept proposed resolution", "accept", `data-issue="${i.id}"`) : ""}`
            : ""
        }
      </article>`,
              )
              .join("")
          : "<p>No issues reported.</p>"
      }
      ${
        editable
          ? `<details><summary>Report a rental problem</summary>
        <form id="issue-form"><label>Issue type<select name="kind">${Object.entries(
          issueKinds,
        )
          .map(([value, label]) => `<option value="${value}">${label}</option>`)
          .join("")}</select></label>
        <label>Issue description<textarea name="notes" maxlength="1000" required></textarea></label>
        <label>Supporting photo or document image (optional)<input type="file" name="evidence" accept="image/jpeg,image/png,image/webp"></label><small class="fine">One image up to 2 MB.</small>
        <p class="form-error" role="alert"></p><button class="dark" type="submit">File issue</button></form></details>`
          : ""
      }
    </section>`;
  }

  function review() {
    if (b.stage !== "completed") return "";
    const peerId = b.role === "owner" ? b.renter_id : b.owner_id;
    return `<section class="record-section" id="rental-review"><h3>Verified rental review</h3>
      <a href="#profile/${peerId}">View the other participant’s profile</a>
      ${
        b.myReview
          ? `<p>Your review · ${b.myReview.stars} / 5 stars</p>${note(b.myReview.body)}`
          : `<form id="rental-review-form"><label for="rental-rating">Rating</label><select name="stars" id="rental-rating" required>
          <option value="">Choose stars</option>${[5, 4, 3, 2, 1].map((stars) => `<option value="${stars}">${stars} / 5 stars</option>`).join("")}
        </select><label>Written review<textarea name="body" maxlength="1000" required></textarea></label>
        <p class="fine">${b.role === "renter" ? "Describe equipment condition, reliability, and performance. Your review appears on the listing and the owner’s profile." : "Your review appears on the renter’s profile."} Your display name is public. Keep private contact or handoff details out of the review.</p>
        <p class="form-error" role="alert"></p><button type="submit" class="dark">Publish review</button></form>`
      }</section>`;
  }

  function render() {
    const scroll = dialog.open ? dialog.scrollTop : 0;
    const accepted = b.status === "approved";
    const demoPaid = b.payment === "demo_paid";
    const paid = demoPaid || b.payment === "stripe_test_paid";
    const test = b.providerPayment;
    const testOpen =
      test && ["initiated", "open", "failed"].includes(test.state);
    const canPay = accepted && b.stage === "reserved" && b.end >= today();
    const pickup =
      accepted &&
      b.stage === "reserved" &&
      paid &&
      (!b.delivery?.requestedAt || Boolean(b.schedule.pickup.confirmed)) &&
      b.start <= today() &&
      b.end >= today();
    const returning = accepted && b.stage === "active";
    const returned = accepted && b.stage === "returned";
    const openIssues = b.issues.filter((i) => i.status !== "resolved").length;
    const needsIssue = b.return.reports.some(
      (r) =>
        Object.values(r.checklist).includes("issue") &&
        !b.issues.some((issue) => recordedIssue(issue, r.role)),
    );
    open(
      "RENTAL RECORD",
      `<h2 id="rental-overview" tabindex="-1">${escape(b.title)}</h2>
      <p><strong>${rentalStage({ ...b, openIssues })}</strong> · ${escape(b.start)} to ${escape(b.end)}</p>
      ${
        b.status === "pending" && b.role === "owner" && b.start >= today()
          ? `<div class="owner-tools">${action("Approve request", "review", 'data-status="approved"')}
          ${action("Decline request", "review", 'data-status="declined"')}</div>`
          : ""
      }
      <p class="fine">Review the latest confirmations and issue updates. ${action("Refresh record", "refresh", `data-refresh-record="${id}"`)}</p>
      <nav class="record-navigation" aria-label="Rental record">
        <button type="button" class="text" data-rental-jump="coordination">Coordination</button>
        <button type="button" class="text" data-rental-jump="payment">Payment</button>
        <button type="button" class="text" data-rental-jump="${returning || returned ? "return" : "pickup"}">Condition</button>
        <button type="button" class="text" data-rental-jump="support">Support</button>
      </nav>
      ${readiness(b, openIssues, needsIssue)}
      ${coordinationSection(b, escape)}
      ${
        b.delivery
          ? `<section class="record-section"><h3>Owner delivery status</h3>
        ${b.delivery.requestedAt ? `<p>Requested drop-off · ${escape(b.delivery.requestedAt.replace("T", " ").replace("Z", " UTC"))}</p>` : ""}
        <p>Status · ${escape(b.delivery.state.replaceAll("_", " "))}</p>
        ${
          b.delivery.history.length
            ? `<ol>${b.delivery.history
                .map(
                  (event) =>
                    `<li>${escape(event.state.replaceAll("_", " "))} · ${recordedTime(event.recorded_at)}</li>`,
                )
                .join("")}</ol>`
            : ""
        }
        ${
          b.role === "owner" &&
          paid &&
          b.stage === "reserved" &&
          ["confirmed", "preparing", "out_for_delivery"].includes(
            b.delivery.state,
          )
            ? action(
                {
                  confirmed: "Mark preparing",
                  preparing: "Mark out for delivery",
                  out_for_delivery: "Mark delivered",
                }[b.delivery.state],
                "delivery",
                `data-status="${{ confirmed: "preparing", preparing: "out_for_delivery", out_for_delivery: "delivered" }[b.delivery.state]}"`,
              )
            : ""
        }</section>`
          : ""
      }
      ${b.pricing?.protectionSelected ? '<p class="fine">Demo protection selected. No insurance coverage, damage benefits, or claims are provided.</p>' : ""}
      ${b.contact ? `<p class="rental-contact">Other participant: <a href="mailto:${encodeURIComponent(b.role === "renter" ? b.contact.owner : b.contact.renter)}">${escape(b.role === "renter" ? b.contact.owner : b.contact.renter)}</a></p>` : ""}
      ${b.care_notes ? `<details><summary>Owner’s equipment care notes</summary>${note(b.care_notes)}</details>` : ""}
      <section class="record-section" id="rental-payment" tabindex="-1"><h3>${test?.state && test.state !== "expired" ? "Stripe test payment" : "Demonstration payment"}</h3>
      <p>${
        paid
          ? demoPaid
            ? "Demo payment recorded."
            : "Stripe test payment confirmed by webhook."
          : b.payment === "stripe_test_refund_pending"
            ? "Stripe test checkout finished after the reservation ended. A full test refund is queued."
            : b.payment === "demo_void"
              ? "Demo payment voided on cancellation."
              : canPay
                ? "Payment pending."
                : accepted
                  ? "Payment was not recorded within the reservation window."
                  : "No payment is due."
      }
        No funds or card details are collected.</p>
      ${
        !test?.state || test.state === "expired"
          ? receipt(b, money, b.pricing ? priceBreakdown(b.pricing, money) : "")
          : `<div class="demo-receipt"><p>Test checkout: ${escape(test.state)}${test.state === "failed" ? " · Retry in hosted checkout." : ""}.
        Test charge: ${money(test.charged)} · Test refund: ${money(test.refunded)} (${escape(test.refund ?? "none")}).
        Owner transfer: ${test.payout === "eligible_test" ? "eligible in test mode" : escape(test.payout.replaceAll("_", " "))}.
        Processing fee: ${test.fee === null ? "awaiting reconciliation" : money(test.fee)}.</p>
        ${test.fee !== null && b.pricing && test.state === "paid" ? `<p>Test commission after recorded processing fee · ${money(b.pricing.contribution - test.fee)}</p>` : ""}
        ${test.history.length ? `<ol>${test.history.map((entry) => `<li>${escape(entry.state)} · ${recordedTime(entry.updated_at)} · ${entry.verified_events} received events</li>`).join("")}</ol>` : ""}
        ${b.pricing ? priceBreakdown(b.pricing, money) : ""}</div>`
      }
      ${canPay && b.payment === "unpaid" && b.role === "renter" && !testOpen ? action("Record demo payment", "pay") : ""}
      ${canPay && b.payment === "unpaid" && b.role === "renter" && test?.enabled ? action(testOpen ? "Resume Stripe test checkout" : "Open Stripe test checkout", "checkout") : ""}
      ${testOpen && b.role === "renter" && test.enabled ? action("Close Stripe test checkout", "expire-checkout") : ""}
      ${accepted && b.stage === "reserved" && demoPaid && b.start > today() ? `<p>Pickup condition checks open on ${escape(b.start)}.</p>` : ""}</section>
      ${inspection("pickup", pickup)}${inspection("return", returning)}
      ${issueSection(accepted && b.stage !== "completed")}
      ${
        returned
          ? `<section class="record-section"><h3>Complete rental</h3>
        <p>${
          openIssues
            ? "Completion is blocked until all open issues are resolved."
            : needsIssue
              ? "Each party that noted a return issue must file a report."
              : "Both parties confirmed the return. This rental is ready to complete."
        }</p>
        ${!openIssues && !needsIssue ? action("Complete rental", "complete") : ""}</section>`
          : ""
      }
      ${review()}
      <p class="form-error" data-rental-error role="alert"></p>`,
    );
    dialog.scrollTop = scroll;
    if (root.querySelector("#rental-review-form"))
      wireForm("#rental-review-form", async (data) => {
        const myReview = await send(`/api/bookings/${id}/review`, {
          ...data,
          stars: Number(data.stars),
        });
        b = { ...b, myReview };
        if (dialog.open && root.querySelector(`[data-refresh-record="${id}"]`))
          render();
        toast("Review published.");
      });
    root.querySelectorAll("[data-rental-jump]").forEach((button) => {
      button.onclick = () => jump(button.dataset.rentalJump);
    });
    for (const phase of ["pickup", "return"]) {
      if (root.querySelector(`#${phase}-proposal`))
        wireForm(`#${phase}-proposal`, (data) =>
          appointment(phase, "propose", {
            ...data,
            at: appointmentInstant(data.at),
          }),
        );
      if (root.querySelector(`#${phase}-changes`))
        wireForm(`#${phase}-changes`, (data) =>
          appointment(phase, "request_changes", data),
        );
    }
    if (pickup || returning) {
      const phase = pickup ? "pickup" : "return";
      const own = b[phase].reports.find((r) => r.role === b.role);
      if (root.querySelector("#condition-form"))
        wireForm("#condition-form", async (data) => {
          const photo = data.photo.size
            ? await readPhoto(data.photo)
            : data.removePhoto
              ? ""
              : own?.photo || "";
          const checklist = Object.fromEntries(
            Object.keys(fields).map((key) => [key, data[key]]),
          );
          await update(
            { action: "report", phase, checklist, notes: data.notes, photo },
            "Condition saved.",
          );
        });
    }
    if (root.querySelector("#issue-form"))
      wireForm("#issue-form", async ({ kind, notes, evidence }) => {
        const photo = evidence.size ? await readPhoto(evidence) : "";
        await update(
          { kind, notes, evidence: photo, action: "issue" },
          "Issue recorded.",
        );
      });
    for (const i of b.issues) {
      if (root.querySelector(`#issue-update-${i.id}`))
        wireForm(`#issue-update-${i.id}`, (data) =>
          update(
            {
              ...data,
              action: "issue_update",
              issueId: i.id,
              expectedEvent: i.history.at(-1)?.id,
            },
            "Issue updated.",
          ),
        );
    }
    root.querySelectorAll("[data-rental-action]").forEach((button) => {
      button.onclick = async () => {
        button.disabled = true;
        try {
          const { rentalAction, phase, issue } = button.dataset;
          if (rentalAction === "refresh") {
            b = await api(endpoint);
            await refresh().catch((error) => toast(error.message));
            if (dialog.open && root.contains(button)) render();
          } else if (rentalAction === "checkout") {
            const checkout = await send(`/api/bookings/${id}/checkout`, {});
            location.assign(checkout.url);
          } else if (rentalAction === "expire-checkout") {
            await send(`/api/bookings/${id}/checkout/expire`, {});
            toast("Expiry requested. Refresh the record once Stripe confirms.");
            button.disabled = false;
          } else if (rentalAction === "delivery") {
            await update(
              { action: "delivery", state: button.dataset.status },
              "Delivery progress updated.",
            );
          } else if (rentalAction === "review") {
            await send(
              `/api/bookings/${id}`,
              { status: button.dataset.status },
              "PATCH",
            );
            b = await api(endpoint);
            if (dialog.open && root.contains(button)) render();
            toast("Request updated.");
            await refresh();
          } else if (rentalAction === "appointment-confirm") {
            await appointment(phase, "confirm");
          } else if (rentalAction === "accept") {
            const selected = b.issues.find((i) => i.id === Number(issue));
            await update(
              {
                action: "issue_update",
                status: "resolved",
                issueId: Number(issue),
                expectedResolution: selected.resolution,
                expectedEvent: selected.history.at(-1)?.id,
              },
              "Resolution accepted.",
            );
          } else {
            const expectedVersion = phase ? b[phase].version : undefined;
            await update(
              { action: rentalAction, phase, expectedVersion },
              "Rental record updated.",
            );
          }
        } catch (error) {
          if (!root.contains(button)) return;
          const alert = root.querySelector("[data-rental-error]");
          alert.textContent = error.message;
          alert.scrollIntoView({ block: "nearest" });
          button.disabled = false;
        }
      };
    });
  }

  function jump(target, issue) {
    const section =
      (issue && root.querySelector(`#rental-case-${issue}`)) ||
      root.querySelector(`#rental-${target}`) ||
      root.querySelector("#rental-overview");
    section.focus({ preventScroll: true });
    section.scrollIntoView({ block: "start" });
  }

  async function appointment(phase, operation, data = {}) {
    await update(
      {
        ...data,
        action: "appointment",
        phase,
        operation,
        expectedEvent: b.schedule[phase].lastEvent,
      },
      operation === "confirm" ? "Appointment confirmed." : "Schedule updated.",
    );
  }

  async function update(data, message) {
    b = await send(endpoint, data);
    if (
      document.querySelector("#modal").open &&
      root.querySelector(`[data-refresh-record="${id}"]`)
    )
      render();
    toast(message);
    refresh().catch((error) => toast(error.message));
  }
  render();
  if (task && task !== "overview") jump(task, caseId);
}

function readPhoto(file) {
  if (file.size > 2 * 1024 * 1024)
    throw new Error("Choose a photo up to 2 MB.");
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw new Error("Choose a JPEG, PNG or WebP photo.");
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () =>
      reject(new Error("Could not read the selected photo."));
    reader.readAsDataURL(file);
  });
}
