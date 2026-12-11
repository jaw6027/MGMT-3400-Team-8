import { rentalPricing } from "./pricing.js";

export function profitability(data) {
  const values = Object.values(data);
  if (
    values.some((n) => !Number.isFinite(n) || n < 0) ||
    data.days > 30 ||
    data.occupancy > 100 ||
    data.commission > 100 ||
    data.deliveries > 30
  )
    return null;
  const days = Math.floor((data.days * data.occupancy) / 100);
  const deliveries = Math.min(days, Math.floor(data.deliveries));
  const cents = (amount) => Math.round(amount * 100);
  const quote = rentalPricing({
    equipment: cents(data.price) * days,
    commissionBps: cents(data.commission),
    delivery: cents(data.deliveryFee) * deliveries,
    deliveryToOwner: cents(data.deliveryFee) * deliveries,
  });
  const costs = cents(data.otherCosts) + cents(data.deliveryCost) * deliveries;
  return {
    days,
    deliveries,
    gross: quote.equipment,
    commission: quote.commission,
    delivery: quote.delivery,
    costs,
    proceeds: quote.ownerProceeds - costs,
  };
}

export function analyzer(data, escape, money) {
  const fields = [
    ["price", "Daily price ($)", 10000, "0.01", 25],
    ["days", "Available days", 30, "1", 20],
    ["occupancy", "Occupancy (%)", 100, "1", 50],
    ["commission", "Commission (%)", 100, "0.01", data.commissionBps / 100],
    ["deliveries", "Planned delivery jobs", 30, "1", 0],
    ["deliveryFee", "Fee received per delivery ($)", 1000, "0.01", 0],
    ["deliveryCost", "Expense per delivery ($)", 1000, "0.01", 0],
    ["otherCosts", "Other 30-day costs ($)", 10000, "0.01", 0],
  ];
  return `<section class="dashboard"><a href="#finances">Transactions and earnings</a><h1>Profitability analyzer</h1>
    <p>Compare 30-day estimates. Whole occupied days are rounded down. Delivery jobs are capped at occupied days and each fee is allocated to the owner. These scenarios are planning estimates.</p>
    ${
      data.forecast.length
        ? `<label for="analyzer-listing">Start with one of your listings</label><select id="analyzer-listing">
    <option value="">Enter assumptions manually</option>${data.forecast.map((item) => `<option value="${item.id}">${escape(item.title)}</option>`).join("")}</select>`
        : ""
    }
    <div class="finance-columns">${["A", "B"]
      .map(
        (key) => `<section class="rental-overview"><h2>Scenario ${key}</h2>
      <form data-scenario="${key}">${fields
        .map(
          ([name, title, max, step, value]) => `<label>${title}
        <input name="${name}" type="number" min="0" max="${max}" step="${step}" value="${key === "B" && name === "occupancy" ? 70 : value}" required></label>`,
        )
        .join("")}</form>
      <div class="scenario-output" aria-live="polite"></div></section>`,
      )
      .join("")}</div>
    <p id="scenario-comparison" aria-live="polite"></p></section>`;
}

export function wireAnalyzer(data, root, money) {
  const forms = [...root.querySelectorAll("[data-scenario]")];
  function render() {
    const results = forms.map((form) => {
      const input = Object.fromEntries(
        [...new FormData(form)].map(([key, value]) => [key, Number(value)]),
      );
      const result = form.checkValidity() ? profitability(input) : null;
      form.nextElementSibling.innerHTML = result
        ? `<dl class="commerce-metrics">${[
            ["Occupied days", result.days],
            ["Equipment value", money(result.gross)],
            ["Commission", money(result.commission)],
            ["Delivery revenue", money(result.delivery)],
            ["Costs", money(result.costs)],
            ["Estimated owner net", money(result.proceeds)],
          ]
            .map(
              ([label, value]) =>
                `<div><dt>${label}</dt><dd>${value}</dd></div>`,
            )
            .join("")}</dl>`
        : "<p>Enter valid assumptions to see an estimate.</p>";
      return result;
    });
    root.querySelector("#scenario-comparison").textContent = results.every(
      Boolean,
    )
      ? "Scenario B minus A · " +
        money(results[1].proceeds - results[0].proceeds)
      : "";
  }
  for (const form of forms) {
    form.oninput = render;
    form.onsubmit = (event) => event.preventDefault();
  }
  const selection = root.querySelector("#analyzer-listing");
  if (selection)
    selection.onchange = () => {
      const item = data.forecast.find(
        (entry) => entry.id === Number(selection.value),
      );
      if (item)
        for (const form of forms) {
          form.elements.price.value = item.price / 100;
          form.elements.days.value = item.freeDays;
        }
      render();
    };
  render();
}

export function demandPage(rows, areas, selected, escape) {
  return `<section class="dashboard"><h1>Equipment demand and opportunities</h1>
    <p>Searches and interest are recorded once per signed-in customer, category or requested item, and day. The past 30 days exclude demo accounts. Search counts cover the marketplace. The area filter applies to supply bookable today.</p>
    <label for="demand-area">Available supply area</label><select id="demand-area"><option value="">All areas</option>${areas
      .map(
        (area) =>
          `<option ${area === selected ? "selected" : ""}>${escape(area)}</option>`,
      )
      .join("")}</select>
    <div class="finance-columns">${rows
      .map(
        (
          row,
        ) => `<article class="rental-overview"><h2>${escape(row.category)}</h2>
      <p>${row.searches} search signals · ${row.available} listings available today</p>
      ${
        row.requests.length
          ? `<ul>${row.requests
              .map(
                (r) => `<li>${escape(r.item)} · ${r.count} requests
        ${r.unlisted ? "· No matching title or description in available supply" : ""}</li>`,
              )
              .join("")}</ul>`
          : "<p>No equipment requests recorded.</p>"
      }
      ${row.searches && row.available === 0 ? '<a href="#dashboard">Consider listing equipment in this category</a>' : ""}
    </article>`,
      )
      .join("")}</div></section>`;
}

export function intelligencePage(data, { escape, money }) {
  const optionalMoney = (cents) => (cents === null ? "—" : money(cents));
  const rows = [
    ["Completed rentals", data.completed],
    [
      "Repeat renter percentage",
      data.renters
        ? ((data.repeat / data.renters) * 100).toFixed(1) + "%"
        : "—",
    ],
    ["Average completed rental value", optionalMoney(data.averageRental)],
    [
      "Average estimated contribution (saved quotes)",
      optionalMoney(data.contribution),
    ],
    ["Completed rentals with delivery", data.delivery],
    ["Owner delivery fees charged in quotes", money(data.deliveryFees)],
    ["Rentals with cases", `${data.disputedRentals} of ${data.totalRentals}`],
    [
      "Average recorded resolution time",
      data.resolutionHours === null
        ? "—"
        : data.resolutionHours.toFixed(1) + " hours",
    ],
  ];
  const list = (
    title,
    items,
    content,
  ) => `<section class="rental-overview"><h2>${title}</h2>
    ${items.length ? `<ul>${items.map((item) => `<li>${content(item)}</li>`).join("")}</ul>` : "<p>No qualifying activity yet.</p>"}</section>`;
  return `<section class="dashboard"><a href="#staff">Staff</a><h1>Rental Intelligence Dashboard</h1>
    <p>Recorded marketplace activity excluding sample listings and shared demo accounts. Financial measures use saved quotes, not settled funds. Delivery fees are visible. Actual owner delivery expenses are unavailable.</p>
    <dl class="commerce-metrics">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("")}</dl>
    <div class="finance-columns">${list("Most rented categories", data.categories, ([category, count]) => `${escape(category)} · ${count}`)}
    ${list("Listings with highest request activity", data.top, (item) => `${escape(item.title)} · ${item.count} requests`)}
    ${list("Listings to investigate", data.funnel, (item) => `${escape(item.title)} · ${item.views} signed-in views and ${item.count} requests in 30 days`)}
    ${list("Request-month approval and cancellation trends", data.trends, (item) => `${escape(item.month)} · ${item.requests} requested · ${item.approved} approved · ${item.cancelled} cancelled`)}</div>
    <p class="fine">Listings to investigate have at least three deduplicated views and at most one request per four views. Check photos, pricing, and availability before drawing conclusions.</p>
    <section class="rental-overview"><h2>Delivery expense scenario</h2>
    <p>Apply an estimated expense per delivered rental to the ${data.delivery} completed rentals with delivery.</p>
    <label>Assumed expense per drop-off ($)<input id="intelligence-delivery-expense" type="number" min="0" max="1000" step="0.01" value="0"></label>
    <p id="intelligence-delivery-estimate" aria-live="polite"></p></section>
    <a href="#demand">View equipment demand</a></section>`;
}

export function wireDeliveryEstimate(data, root, money) {
  const input = root.querySelector("#intelligence-delivery-expense");
  const output = root.querySelector("#intelligence-delivery-estimate");
  function render() {
    const value = input.valueAsNumber;
    output.textContent =
      input.checkValidity() && Number.isFinite(value)
        ? "Estimated delivery expense · " +
          money(Math.round(value * 100) * data.delivery)
        : "Enter an expense from $0 to $1,000.";
  }
  input.oninput = render;
  render();
}
