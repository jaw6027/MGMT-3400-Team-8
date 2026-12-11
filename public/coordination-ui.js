export const issueKinds = {
  damage: "Damage",
  missing_accessory: "Missing accessory",
  missing_equipment: "Missing equipment",
  late_return: "Late return",
  listing_description: "Incorrect listing description",
  handoff_disagreement: "Pickup or return disagreement",
  other: "Other rental concern",
};

export const issueStatuses = {
  pending_review: "Pending review",
  under_investigation: "Under investigation",
  disputed: "Disputed",
  resolved: "Resolved",
  propose_resolution: "Resolution proposed",
};

export const appointmentTime = (value) =>
  value.replace("T", " ").replace(/Z$/, " UTC");
export const recordedTime = (value) => value.slice(0, 16) + " UTC";
export const recordedIssue = (issue, role) =>
  issue.reporter === role &&
  issue.report_phase === "return" &&
  ["damage", "missing_accessory", "missing_equipment"].includes(issue.kind);

const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
const localClock = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const localDisplay = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

function toLocalInput(instant) {
  const values = Object.fromEntries(
    localClock.formatToParts(new Date(instant)).map((p) => [p.type, p.value]),
  );
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

export function appointmentInstant(local) {
  const instant = new Date(local);
  if (!Number.isFinite(instant.getTime()) || toLocalInput(instant) !== local)
    throw new Error("Choose a valid local date and time.");
  return instant.toISOString().slice(0, 16) + "Z";
}

export function coordinationSection(b, escape) {
  if (
    b.status !== "approved" &&
    !b.schedule.pickup.history.length &&
    !b.schedule.return.history.length
  )
    return "";
  return `<section class="record-section" id="rental-coordination" tabindex="-1">
    <h3>Rental Coordination Center</h3>
    ${b.pricing?.fulfillment === "delivery" ? `<p><strong>Owner delivery · ${escape(b.pricing.deliveryArea)}</strong>. Use the pickup appointment for owner drop-off and the return appointment to agree who brings the equipment back. The listed fee covers delivery to the renter only.</p>` : ""}
    <p>Confirm each appointment with the other participant. A proposal or change request leaves the last confirmed plan in effect. Meeting details are visible only to the two participants.</p>
    <div class="appointments">${["pickup", "return"].map((phase) => appointment(b, phase, escape)).join("")}</div>
  </section>`;
}

function appointment(b, phase, escape) {
  const slot = b.schedule[phase];
  const label =
    phase === "pickup"
      ? b.pricing?.fulfillment === "delivery"
        ? "Delivery drop-off"
        : "Pickup"
      : "Return";
  const editable =
    b.status === "approved" &&
    b.end >= new Date().toISOString().slice(0, 10) &&
    (phase === "pickup"
      ? b.stage === "reserved"
      : ["reserved", "active"].includes(b.stage));
  const mostRecent = slot.history.at(-1);
  const baseline = slot.proposal ?? slot.confirmed;
  const proposalExpired =
    slot.proposal && Date.parse(slot.proposal.appointment_at) <= Date.now();
  const canRespond =
    editable &&
    slot.proposal &&
    !proposalExpired &&
    slot.proposal.role !== b.role;
  const details = (
    event,
  ) => `<p><strong>${appointmentTime(event.appointment_at)}</strong> · ${escape(event.location)}</p>
    ${timeZone === "UTC" ? "" : `<small>Your local time · ${escape(localDisplay.format(new Date(event.appointment_at)))} (${escape(timeZone)})</small>`}
    ${event.notes ? `<p class="record-notes">${escape(event.notes)}</p>` : ""}`;
  return `<article class="appointment" id="${phase}-appointment">
    <h4>${label} appointment</h4>
    ${
      slot.confirmed
        ? `<p class="appointment-state confirmed">Confirmed</p>${details(slot.confirmed)}`
        : '<p class="appointment-state">No confirmed appointment</p>'
    }
    ${slot.proposal ? `<p class="appointment-state">Proposed by the ${slot.proposal.role} · ${proposalExpired ? "expired" : "awaiting response"}</p>${details(slot.proposal)}` : ""}
    ${
      slot.status === "request_changes"
        ? `<p class="appointment-state">Changes requested by the ${mostRecent.role}</p>
      <p class="record-notes">${escape(mostRecent.notes)}</p>`
        : ""
    }
    ${
      canRespond
        ? `<button type="button" class="dark" data-rental-action="appointment-confirm" data-phase="${phase}">Confirm ${phase} appointment</button>
      <details><summary>Request ${phase} changes</summary><form id="${phase}-changes">
        <label>Requested ${phase} changes<textarea name="notes" maxlength="1000" required></textarea></label>
        <p class="form-error" role="alert"></p><button type="submit" class="outline">Send change request</button>
      </form></details>`
        : ""
    }
    ${
      editable
        ? `<details><summary>Propose ${phase} arrangement</summary><form id="${phase}-proposal">
      <label>${label} date and time<input name="at" required type="datetime-local" min="${toLocalInput(b.start + "T00:00Z")}" max="${toLocalInput(b.end + "T23:59Z")}" value="${baseline ? toLocalInput(baseline.appointment_at) : phase === "pickup" && b.delivery?.requestedAt ? toLocalInput(b.delivery.requestedAt) : ""}"></label>
      <small class="fine">Your time zone · ${escape(timeZone)}</small>
      <label>${label} location<input name="location" maxlength="250" required value="${escape(baseline?.location)}" placeholder="Meeting address or landmark"></label>
      <label>${label} instructions<textarea name="notes" maxlength="1000">${escape(baseline?.notes)}</textarea></label>
      <p class="form-error" role="alert"></p><button type="submit" class="outline">Send ${phase} proposal</button>
    </form></details>`
        : ""
    }
    ${
      slot.history.length
        ? `<details><summary>${label} scheduling history</summary><ol class="appointment-history">
      ${[...slot.history]
        .reverse()
        .map(
          (event) => `<li><strong>${event.role === "owner" ? "Owner" : "Renter"}
        ${{ propose: "proposed an appointment", confirm: "confirmed an appointment", request_changes: "requested changes" }[event.action]}</strong>
        <small>${recordedTime(event.created_at)}</small>${
          event.action === "propose"
            ? details(event)
            : event.notes
              ? `<p class="record-notes">${escape(event.notes)}</p>`
              : ""
        }</li>`,
        )
        .join("")}
    </ol></details>`
        : ""
    }
  </article>`;
}

export function readiness(b, openIssues, needsIssue) {
  const approved = b.status === "approved";
  const isReturn = approved && b.stage !== "reserved";
  const phase = isReturn ? "return" : "pickup";
  const report = b[phase];
  const required = [
    ["Reservation approved", approved, "overview"],
    [
      b.payment === "stripe_test_paid"
        ? "Stripe test payment confirmed"
        : "Demo payment recorded",
      ["demo_paid", "stripe_test_paid"].includes(b.payment),
      "payment",
    ],
    [
      `${isReturn ? "Return" : "Pickup"} condition checklists (${report.reports.length}/2)`,
      report.reports.length === 2,
      phase,
    ],
    [
      `Both parties confirmed ${isReturn ? "the return" : "pickup"} (${report.confirmations.length}/2)`,
      report.confirmations.length === 2,
      phase,
    ],
  ];
  if (isReturn)
    required.push([
      "Condition concerns documented and resolved",
      report.reports.length === 2 && !openIssues && !needsIssue,
      "support",
    ]);
  const appointment = [
    `${isReturn ? "Return" : b.delivery?.requestedAt ? "Drop-off" : "Pickup"} time and location confirmed`,
    approved && Boolean(b.schedule[phase].confirmed),
    "coordination",
  ];
  const optional = [
    ["Owner and renter contact available", Boolean(b.contact), "coordination"],
  ];
  if (!isReturn && b.delivery?.requestedAt) required.push(appointment);
  else optional.unshift(appointment);
  const done = required.filter(([, complete]) => complete).length;
  const row = ([
    label,
    complete,
    target,
  ]) => `<li class="${complete ? "step-done" : ""}">
    <span aria-hidden="true" class="step-icon">${complete ? "✓" : "○"}</span>
    <button type="button" class="text" data-rental-jump="${target}">${label}</button>
    <small>${complete ? "Complete" : "Outstanding"}</small></li>`;
  return `<section class="readiness" aria-labelledby="readiness-heading">
    <h3 id="readiness-heading">Rental Readiness Scorecard</h3>
    <p>${isReturn ? "Return" : "Pickup"} · <strong>${done} of ${required.length} required steps</strong></p>
    <progress value="${done}" max="${required.length}" aria-label="${phase} readiness"></progress>
    <h4>Required for ${isReturn ? "completion" : "handoff"}</h4><ul>${required.map(row).join("")}</ul>
    <h4>Coordination and contact</h4><p class="fine">Use the coordination record to review plans and participant contact details.</p><ul>${optional.map(row).join("")}</ul>
  </section>`;
}
