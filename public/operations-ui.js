export const staffRoles = {
  administrator: "Administrator",
  support: "Support representative",
  dispute_specialist: "Dispute specialist",
  finance_manager: "Finance manager",
};
const roleOptions = (selected) =>
  Object.entries(staffRoles)
    .map(
      ([id, label]) =>
        `<option value="${id}" ${selected === id ? "selected" : ""}>${label}</option>`,
    )
    .join("");

export function accountTools(accounts, escape) {
  return `<section class="rental-overview"><h2>Staff accounts</h2>
    <details><summary>Create a dedicated staff account</summary><form id="create-staff">
      <label>Name<input name="name" maxlength="80" required></label><label>Email<input name="email" type="email" required></label>
      <label>Role<select name="role">${roleOptions("support")}</select></label>
      <label>Initial password<input name="password" type="password" minlength="16" maxlength="128" autocomplete="new-password" required></label>
      <p class="fine">Share the initial credential through a secure channel. The app sends no invitation email.</p>
      <p class="form-error" role="alert"></p><button class="dark" type="submit">Create staff account</button>
    </form></details>
    ${accounts
      .map(
        (
          person,
        ) => `<details><summary>${escape(person.name)} · ${staffRoles[person.role]}${person.active ? "" : " · Suspended"}</summary>
      <p>${escape(person.email)}</p><form id="staff-account-${person.id}" data-staff-account="${person.id}">
      <label>Role<select name="role">${roleOptions(person.role)}</select></label>
      <label class="checkbox-label"><input type="checkbox" name="active" ${person.active ? "checked" : ""}> Active</label>
      <p class="form-error" role="alert"></p><button type="submit" class="outline">Save account</button></form></details>`,
      )
      .join("")}
  </section>`;
}

export function triageTools(item, escape) {
  if (item.status === "resolved") return "";
  const t = item.triage;
  return `<section class="rental-overview"><h2>Case assignment</h2>
    <p>${t.overdue ? "<strong>Escalation deadline overdue</strong> · " : ""}${escape(t.assignee ?? "Unassigned")}</p>
    <form id="case-triage"><div class="field-row">
      <label>Assignee<select name="assignedTo"><option value="">Unassigned</option>${item.assignees
        .map(
          (person) =>
            `<option value="${person.id}" ${person.id === t.assigned_to ? "selected" : ""}>${escape(person.name)} · ${staffRoles[person.role]}</option>`,
        )
        .join("")}</select></label>
      <label>Case priority<select name="priority">${[
        "urgent",
        "high",
        "normal",
        "low",
      ]
        .map(
          (value) =>
            `<option value="${value}" ${value === t.priority ? "selected" : ""}>${value}</option>`,
        )
        .join("")}</select></label>
      <label>Escalation deadline (UTC)<input type="datetime-local" name="deadline" value="${t.deadline?.slice(0, 16) ?? ""}"></label>
    </div><p class="form-error" role="alert"></p><button type="submit" class="dark">Save assignment</button></form></section>`;
}

export function providerTools(data, money) {
  return `<section class="rental-overview"><h2>Stripe test transactions</h2>
    <p>Refund requests are idempotent. Charge and refund confirmation comes from verified webhooks. Reconciliation compares provider and local records and records available test processing fees. Connected-account transfers are test-mode only. External bank payouts are outside this integration.</p>
    ${
      data.length
        ? `<ul class="updates-list">${data
            .map(
              (row) => `<li><div>
      <strong>Rental #${row.booking_id} · ${money(row.total)} · ${row.state}</strong>
      <p>Refund: ${row.refund_state ?? "none"} · Processing cost: ${row.fee === null ? "unknown" : money(row.fee)}
      · Payout: ${row.transfer_state ?? (row.state === "paid" && row.stage === "completed" ? "eligible in test mode" : "not eligible")}</p>
      ${row.session_id ? `<button type="button" class="outline" data-reconcile="${row.booking_id}">Reconcile</button>` : ""}
      ${["queued", "submitted"].includes(row.refund_state) ? `<button type="button" class="outline" data-refund="${row.booking_id}">Submit test refund</button>` : ""}
      ${row.canTransfer ? `<button type="button" class="outline" data-transfer="${row.booking_id}">Submit test owner transfer</button>` : ""}
      <p data-provider-result aria-live="polite"></p></div></li>`,
            )
            .join("")}</ul>`
        : "<p>No Stripe test checkout attempts.</p>"
    }</section>`;
}
