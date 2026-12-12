import { demoProtectionFee, rentalPricing } from "./pricing.js";
const $ = (selector) => document.querySelector(selector);
const fields = $("#catalog-form").elements;
const dialog = $("#modal");
const catalog = $("#results");
const storageKey = "mgmt-3400-team-8-neighborrent-demo-rentals";
const commissionBps = 1200;
const dayMs = 86400000;
const today = new Date().toISOString().slice(0, 10);
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const price = (cents) => money.format(cents / 100);
const daysBetween = (start, end) => (Date.parse(end) - Date.parse(start)) / dayMs + 1;
const dateIn = (days) => new Date(Date.parse(today) + days * dayMs).toISOString().slice(0, 10);
const escape = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);

const categories = [
  ["Cleaning", "✧", "Refresh a patio or deck", "pressure washer", "Check the hose, nozzles, and water connection."],
  ["Lawn & garden", "♧", "Tidy a yard", "", "Check the power source and collection bag."],
  ["Tools & DIY", "⚒", "Hang shelves or build furniture", "drill", "Check which bits and batteries are included."],
  ["Moving", "▧", "Move furniture or boxes", "dolly", "Check the load limit and whether straps are included."],
  ["Parties & events", "♬", "Host a gathering", "", "Check dimensions and how the equipment will fit in your vehicle."],
  ["Outdoor adventure", "△", "Camp for the weekend", "", "Check sleeping capacity and included poles, stakes, and rainfly."],
];

let listings = [];
let selectedCategory = "";
let listingDialogHash = "";

function listingImage(item) {
  return item.id === 1
    ? "./images/rehearsal-pressure-washer.jpg"
    : `./images/${categories.findIndex(([name]) => name === item.category)}.svg`;
}

function unavailable(item, start, end) {
  return item.id === 1 && start <= dateIn(3) && end >= dateIn(2);
}

function listingCard(item) {
  const categoryIndex = categories.findIndex(([name]) => name === item.category);
  return `<a class="item-card" href="#listing/${item.id}">
    <div class="item-art art-${categoryIndex}">
      <img class="equipment-photo" src="${listingImage(item)}" alt="" loading="lazy">
      <span class="art-label">${escape(item.category)}</span><span class="sample">SAMPLE LISTING</span>
    </div>
    <div class="item-info">
      <div class="location">⌖ ${escape(item.area)}</div><h3>${escape(item.title)}</h3>
      <div class="card-bottom"><span><strong>${price(item.price)}</strong><small> / day</small></span><span class="round-arrow" aria-hidden="true">→</span></div>
    </div>
  </a>`;
}

function renderCatalog() {
  const query = fields.q.value.trim().toLowerCase();
  const area = fields.area.value.trim().toLowerCase();
  const max = fields.max.value;
  const start = fields.start.value;
  const end = fields.end.value;
  if ((start || end) && (!start || !end || start < today || end < start)) {
    $("#search-error").textContent = "Choose a pickup date and a return date on or after pickup.";
    return;
  }
  $("#search-error").textContent = "";
  const results = listings.filter((item) =>
    (!selectedCategory || item.category === selectedCategory) &&
    `${item.title} ${item.description}`.toLowerCase().includes(query) &&
    item.area.toLowerCase().includes(area) &&
    (!max || item.price <= Math.round(Number(max) * 100)) &&
    (!start || !unavailable(item, start, end))
  );
  const sort = fields.sort.value;
  results.sort((a, b) => {
    if (sort === "price_asc") return a.price - b.price || b.id - a.id;
    if (sort === "price_desc") return b.price - a.price || b.id - a.id;
    return b.id - a.id;
  });
  $("#result-count").textContent = `${results.length} ${results.length === 1 ? "item" : "items"} to explore`;
  catalog.innerHTML = results.length
    ? results.map(listingCard).join("")
    : '<div class="empty"><h3>No equipment found.</h3><p>Try another search, category, or date range.</p></div>';
}

function selectCategory(category) {
  selectedCategory = category;
  for (const button of $("#categories").querySelectorAll("button")) {
    const active = button.dataset.category === category;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
}

function openDialog(label, title, content) {
  $("#modal-eyebrow").textContent = label;
  $("#modal-content").innerHTML = `<h2 id="modal-title">${escape(title)}</h2>${content}`;
  if (!dialog.open) dialog.showModal();
}

function readRentals() {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
  return saved.filter((rental) => listings.some((item) => item.id === rental.listingId));
}

function showRentals() {
  listingDialogHash = "";
  try {
    const rentals = readRentals();
    const rows = rentals.map((rental) => {
      const item = listings.find((listing) => listing.id === rental.listingId);
      return `<li class="availability-box">
        <strong>${escape(item.title)}</strong><p>${escape(rental.start)} to ${escape(rental.end)} · ${price(rental.total)}</p>
        <button class="text" type="button" data-remove="${escape(rental.id)}">Remove demo request</button>
      </li>`;
    });
    openDialog("ACADEMIC DEMO", "My demo rentals", `
      <p>These practice requests are saved in this browser. No equipment is reserved.</p>
      ${rows.length ? `<ul class="demo-rental-list">${rows.join("")}</ul>` : '<p class="empty">No demo requests yet. Open a listing to try one.</p>'}
      <p class="form-error demo-storage-error" role="alert"></p>`);
    for (const button of dialog.querySelectorAll("[data-remove]")) {
      button.addEventListener("click", () => {
        try {
          const remaining = readRentals().filter((rental) => rental.id !== button.dataset.remove);
          localStorage.setItem(storageKey, JSON.stringify(remaining));
          showRentals();
          (dialog.querySelector("[data-remove]") ?? dialog.querySelector(".close")).focus();
        } catch {
          dialog.querySelector(".demo-storage-error").textContent = "This browser couldn’t update your demo requests.";
        }
      });
    }
  } catch {
    openDialog("ACADEMIC DEMO", "My demo rentals", "<p>This browser couldn’t read your saved demo requests.</p>");
  }
}

function showListing(item) {
  const blocked = item.id === 1
    ? `Sample reservation from ${dateIn(2)} to ${dateIn(3)}.`
    : "Flexible sample availability.";
  openDialog(item.category, item.title, `
    <div class="detail-art"><img class="equipment-photo" src="${listingImage(item)}" alt="${escape(item.title)}"></div>
    <p>⌖ ${escape(item.area)} · Sample equipment</p>
    <p class="description">${escape(item.description)}</p>
    <div class="detail-price"><strong>${price(item.price)}</strong> / day</div>
    <section class="availability-box"><h3>Availability</h3><p>${blocked}</p></section>
    <label>Shareable demo link<input id="listing-url" type="url" readonly></label>
    <form id="booking-form">
      <div class="field-row">
        <label>Pickup date<input name="start" type="date" min="${today}" required></label>
        <label>Return date<input name="end" type="date" min="${today}" required></label>
      </div>
      <p id="estimate" aria-live="polite">Choose dates for a rental estimate.</p>
      <p class="form-error" role="alert"></p>
      <button class="dark full" type="submit">Save demo request</button>
      <small class="fine">Practice only. Requests stay in this browser. Pickup and return days both count, up to 30 days.</small>
    </form>`);
  $("#listing-url").value = location.href;
  $("#listing-url").addEventListener("focus", (event) => event.target.select());
  const form = $("#booking-form");
  const { start, end } = form.elements;
  const estimate = $("#estimate");
  const formError = form.querySelector(".form-error");
  function rentalError() {
    const days = daysBetween(start.value, end.value);
    if (!Number.isInteger(days) || days < 1 || start.value < today) return "Choose valid pickup and return dates.";
    if (days > 30) return "Choose a rental of 30 days or fewer.";
    if (unavailable(item, start.value, end.value)) return "These dates overlap a sample reservation.";
    return "";
  }

  form.addEventListener("input", () => {
    formError.textContent = "";
    end.min = start.value || today;
    if (!start.value || !end.value) {
      estimate.textContent = "Choose dates for a rental estimate.";
      return;
    }
    const days = daysBetween(start.value, end.value);
    estimate.textContent = rentalError() || `${days} ${days === 1 ? "day" : "days"} × ${price(item.price)} = ${price(days * item.price)} total`;
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    formError.textContent = rentalError();
    if (formError.textContent) return;
    try {
      const rentals = readRentals();
      rentals.push({
        id: crypto.randomUUID(),
        listingId: item.id,
        start: start.value,
        end: end.value,
        total: daysBetween(start.value, end.value) * item.price,
      });
      localStorage.setItem(storageKey, JSON.stringify(rentals));
    } catch {
      formError.textContent = "This browser couldn’t save the demo request.";
      return;
    }
    history.replaceState(null, "", "#equipment");
    showRentals();
    $("#modal-title").tabIndex = -1;
    $("#modal-title").focus();
  });
}

function showCalculator() {
  openDialog("PRICING DEMO", "Fee calculator", `
    <form id="calculator-form">
      <div class="field-row">
        <label>Daily equipment price ($)<input name="price" type="number" min="0" max="100000" step="0.01" value="35" required></label>
        <label>Rental days<input name="days" type="number" min="1" max="30" value="2" required></label>
      </div>
      <div class="field-row">
        <label>Delivery fee ($)<input name="delivery" type="number" min="0" max="100000" step="0.01" value="0" required></label>
        <label>Demo protection<select name="protection"><option value="0">None</option><option value="${demoProtectionFee}">$3 demo fee</option></select></label>
      </div>
      <p class="fine">The 12% commission comes from the equipment price. Delivery goes to the owner. The demo protection fee provides no coverage.</p>
      <output id="calculator-result" class="availability-box" aria-live="polite"></output>
    </form>`);
  const form = $("#calculator-form");
  const values = form.elements;
  function updateQuote() {
    if (!form.checkValidity()) {
      $("#calculator-result").textContent = "Enter valid amounts and a rental length from 1 to 30 days.";
      return;
    }
    const delivery = Math.round(Number(values.delivery.value) * 100);
    const quote = rentalPricing({
      equipment: Math.round(Number(values.price.value) * 100) * Number(values.days.value),
      commissionBps,
      delivery,
      deliveryToOwner: delivery,
      protection: Number(values.protection.value),
    });
    $("#calculator-result").innerHTML = `<strong>Renter total ${price(quote.total)}</strong><br>Commission ${price(quote.commission)}<br>Owner proceeds ${price(quote.ownerProceeds)}`;
  }
  form.addEventListener("input", updateQuote);
  form.addEventListener("submit", (event) => event.preventDefault());
  updateQuote();
}

function updateRoute() {
  const match = /^#listing\/(\d+)$/.exec(location.hash);
  if (match) {
    listingDialogHash = location.hash;
    const item = listings.find((listing) => listing.id === Number(match[1]));
    if (item) showListing(item);
    else openDialog("SAMPLE EQUIPMENT", "Listing unavailable", "<p>Return to the catalog to browse sample equipment.</p>");
  } else if (listingDialogHash && dialog.open) {
    dialog.close();
  }
}

function finishClose() {
  if (listingDialogHash && location.hash === listingDialogHash) {
    const link = catalog.querySelector(`[href="${listingDialogHash}"]`);
    history.replaceState(null, "", "#equipment");
    if (link) link.focus();
    else $("#main").focus();
  }
  listingDialogHash = "";
}

$("#calculator-button").addEventListener("click", showCalculator);
$("#rentals-button").addEventListener("click", showRentals);
dialog.querySelector(".close").addEventListener("click", () => dialog.close());
dialog.addEventListener("close", finishClose);

async function initialize() {
  try {
    const response = await fetch(new URL("./catalog.json", import.meta.url));
    if (!response.ok) throw new Error("Catalog unavailable");
    listings = await response.json();
    const chips = [["", ""], ...categories];
    $("#categories").innerHTML = chips.map(([category, icon]) =>
      `<button type="button" class="chip" data-category="${escape(category)}">${icon ? `${icon} ` : ""}${escape(category || "All equipment")}</button>`
    ).join("");
    for (const [category, , project] of categories) {
      fields.project.add(new Option(project, category));
    }
    selectCategory("");
    fields.start.min = today;
    fields.end.min = today;
    fields.start.addEventListener("input", () => { fields.end.min = fields.start.value || today; });
    fields.project.addEventListener("change", () => {
      const project = categories.find(([category]) => category === fields.project.value);
      selectCategory(project?.[0] ?? "");
      fields.q.value = project?.[3] ?? "";
      $("#project-tip").textContent = project?.[4] ?? "Choose a project to narrow the catalog.";
      renderCatalog();
    });
    $("#categories").addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (!button) return;
      const project = categories.find(([category]) => category === fields.project.value);
      if (project && fields.q.value === project[3]) fields.q.value = "";
      fields.project.value = "";
      $("#project-tip").textContent = "Choose a project to narrow the catalog.";
      selectCategory(button.dataset.category);
      renderCatalog();
    });
    $("#catalog-form").addEventListener("submit", (event) => {
      event.preventDefault();
      renderCatalog();
    });
    $("#catalog-form").addEventListener("reset", () => {
      setTimeout(() => {
        fields.end.min = today;
        $("#project-tip").textContent = "Choose a project to narrow the catalog.";
        selectCategory("");
        renderCatalog();
      }, 0);
    });
    window.addEventListener("hashchange", updateRoute);
    renderCatalog();
    updateRoute();
  } catch {
    catalog.innerHTML = '<div class="empty" role="alert">The sample catalog couldn’t load. Refresh the page to try again.</div>';
  }
}

initialize();
