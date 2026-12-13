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
  ["Tools and Equipment", "⚒", "Hang shelves or build furniture", "drill", "Check which bits and batteries are included."],
  ["Tables and Seating", "▧", "Set up seating for a gathering", "", "Check dimensions and transport space."],
  ["Event Decorations", "✧", "Decorate a venue", "", "Check the venue’s setup and attachment rules."],
  ["Lighting and Party Equipment", "♬", "Set up music, lighting, or a movie", "", "Confirm power and cable requirements."],
];

const projects = [
  ["Refresh a patio or deck", "Tools and Equipment", "pressure washer", "Check the hose, nozzles, and water connection."],
  ["Tidy a yard", "Tools and Equipment", "mower", "Check the power source and collection bag."],
  ["Move furniture or boxes", "Tools and Equipment", "dolly", "Check the load limit and included straps."],
  ["Camp for the weekend", "Tools and Equipment", "tent", "Check sleeping capacity and the included poles and stakes."],
  ...categories.map(([category, , name, query, tip]) => [name, category, query, tip]),
];

const embedded = document.getElementById("embedded-demo");
const bundle = embedded ? JSON.parse(embedded.textContent) : null;
const reviewKey = "mgmt-3400-team-8-neighborrent-demo-reviews";

let listings = [];
let selectedCategory = "";
let listingDialogHash = "";

function listingImage(item) {
  return bundle?.images[item.image] ?? `./images/${item.image}`;
}

function unavailable(item, start, end) {
  const blocked = item.blockedDays;
  return blocked && start <= dateIn(blocked[1]) && end >= dateIn(blocked[0]);
}

function rentalKey({ listingId, start, end }) {
  return `${listingId}:${start}:${end}`;
}

function savedArray(key) {
  return JSON.parse(localStorage.getItem(key) ?? "[]");
}

function localReviews() {
  try {
    return savedArray(reviewKey);
  } catch {
    return [];
  }
}

function listingReviews(item, saved) {
  return [
    ...saved.filter((review) => review.listingId === item.id).slice().reverse(),
    { ...item.sampleReview, label: "Illustrative sample review" },
  ];
}

function ratingMarkup(reviews) {
  const average = reviews.reduce((sum, review) => sum + review.stars, 0) / reviews.length;
  const stars = Math.round(average);
  return `<p class="equipment-rating"><span aria-hidden="true">${"★".repeat(stars)}${"☆".repeat(5 - stars)}</span> <strong>${average.toFixed(1)} / 5</strong> · ${reviews.length} demo ${reviews.length === 1 ? "review" : "reviews"}</p>`;
}

function listingCard(item, reviews) {
  const categoryIndex = categories.findIndex(([name]) => name === item.category);
  return `<a class="item-card" href="#listing/${item.id}">
    <div class="item-art art-${categoryIndex}">
      <img class="equipment-photo" src="${listingImage(item)}" alt="" loading="lazy">
      <span class="art-label">${escape(item.category)}</span><span class="sample">SAMPLE LISTING</span>
    </div>
    <div class="item-info">
      <div class="location">⌖ ${escape(item.area)}</div><h3>${escape(item.title)}</h3>${ratingMarkup(listingReviews(item, reviews))}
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
    if (sort === "oldest") return a.id - b.id;
    if (sort === "price_asc") return a.price - b.price || b.id - a.id;
    if (sort === "price_desc") return b.price - a.price || b.id - a.id;
    return b.id - a.id;
  });
  $("#result-count").textContent = `${results.length} ${results.length === 1 ? "item" : "items"} to explore`;
  const reviews = localReviews();
  catalog.innerHTML = results.length
    ? results.map((item) => listingCard(item, reviews)).join("")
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
  const saved = savedArray(storageKey);
  return saved.filter((rental) => listings.some((item) => item.id === rental.listingId));
}

function showRentals(confirmation = "") {
  listingDialogHash = "";
  try {
    const rentals = readRentals();
    const rows = rentals.map((rental) => {
      const item = listings.find((listing) => listing.id === rental.listingId);
      return `<li class="availability-box">
        <strong>${escape(item.title)}</strong><p>${escape(rental.start)} to ${escape(rental.end)} · ${price(rental.total)} · ${escape(rental.status ?? "Submitted")}</p>
        <a class="text" href="#listing/${item.id}">View listing and review</a>
        <button class="text" type="button" data-remove="${escape(rental.id)}">Remove demo request</button>
      </li>`;
    });
    openDialog("ACADEMIC DEMO", "My demo rentals", `
      ${confirmation ? `<p class="demo-success" role="status">${escape(confirmation)}</p>` : ""}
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
  const blocked = item.blockedDays
    ? `Available by request except ${dateIn(item.blockedDays[0])} to ${dateIn(item.blockedDays[1])}, when a sample reservation blocks those dates.`
    : "Available by request. No sample reservations block upcoming dates.";
  openDialog(item.category, item.title, `
    <div class="detail-art"><img class="equipment-photo" src="${listingImage(item)}" alt="${escape(item.title)}"></div>
    <p>⌖ ${escape(item.area)} · Sample equipment</p>
    <p class="description">${escape(item.description)}</p>
    <div class="detail-price"><strong>${price(item.price)}</strong> / day</div>
    <section class="availability-box"><h3>Availability</h3><p>${blocked}</p></section>
    <label>${bundle ? "Listing address in this file" : "Shareable demo link"}<input id="listing-url" type="url" readonly></label>
    <form id="booking-form">
      <div class="field-row">
        <label>Pickup date<input name="start" type="date" min="${today}" required></label>
        <label>Return date<input name="end" type="date" min="${today}" required></label>
      </div>
      <p id="estimate" aria-live="polite">Choose dates for a rental estimate.</p>
      <p class="form-error" role="alert"></p>
      <button class="dark full" type="submit">Save demo request</button>
      <small class="fine">Practice only. Requests stay in this browser. Pickup and return days both count, up to 30 days.</small>
    </form>
    <section class="equipment-reviews" id="equipment-reviews" aria-labelledby="reviews-title"></section>`);
  renderReviews(item);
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
    const rental = {
      listingId: item.id,
      start: start.value,
      end: end.value,
      total: daysBetween(start.value, end.value) * item.price,
      status: "Submitted",
    };
    rental.id = rentalKey(rental);
    try {
      const rentals = readRentals();
      if (rentals.some((existing) => rentalKey(existing) === rental.id)) {
        formError.textContent = "You already submitted a demo request for this equipment on these dates.";
        return;
      }
      localStorage.setItem(storageKey, JSON.stringify([...rentals, rental]));
    } catch {
      formError.textContent = "This browser couldn’t save the demo request.";
      return;
    }
    showRentals("Demo rental request submitted and saved.");
    location.hash = "equipment";
    $("#modal-title").tabIndex = -1;
    $("#modal-title").focus();
  });
}

function renderReviews(item, confirmation = "") {
  const target = $("#equipment-reviews");
  const saved = localReviews();
  const reviews = listingReviews(item, saved);
  let eligible = [];
  try {
    eligible = readRentals().filter((rental) => rental.listingId === item.id &&
      !saved.some((review) => review.rental === rentalKey(rental)));
  } catch {
    // Browsing sample reviews remains available when browser storage is blocked.
  }
  target.innerHTML = `<h3 id="reviews-title">Equipment reviews</h3>${ratingMarkup(reviews)}
    <p class="fine">Newest first. Sample and practice reviews illustrate the experience. No real rental or verified customer feedback is represented.</p>
    ${confirmation ? `<p class="demo-success" role="status">${escape(confirmation)}</p>` : ""}
    <ul class="demo-rental-list">${reviews.map((review) => `<li><strong>${review.stars} / 5 · ${escape(review.label)}</strong><p>${escape(review.body)}</p></li>`).join("")}</ul>
    ${eligible.length ? `<form id="demo-review-form"><h4>Write a practice review</h4>
      <label>Demo request<select name="rental">${eligible.map((rental) => `<option value="${escape(rentalKey(rental))}">${escape(rental.start)} to ${escape(rental.end)}</option>`).join("")}</select></label>
      <label>Star rating<select name="stars" required><option value="">Choose stars</option>${[5, 4, 3, 2, 1].map((stars) => `<option value="${stars}">${stars} / 5 stars</option>`).join("")}</select></label>
      <label>Written review<textarea name="body" maxlength="1000" required placeholder="Describe condition, reliability, or performance"></textarea></label>
      <p class="form-error" role="alert"></p><button class="outline" type="submit">Save practice review</button>
    </form>` : '<p class="fine">You can write one practice review per saved demo request for this item.</p>'}`;
  const form = target.querySelector("form");
  if (!form) return;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const error = form.querySelector(".form-error");
    const { rental, stars, body } = form.elements;
    const rating = Number(stars.value);
    const message = body.value.trim();
    if (!Number.isInteger(rating) || rating < 1 || rating > 5 || !message || message.length > 1000) {
      error.textContent = "Choose 1 to 5 stars and enter a written review of up to 1,000 characters.";
      return;
    }
    try {
      const current = savedArray(reviewKey);
      if (!readRentals().some((request) => request.listingId === item.id && rentalKey(request) === rental.value) ||
          current.some((review) => review.rental === rental.value)) {
        error.textContent = "Choose a saved demo request that has not already been reviewed.";
        return;
      }
      localStorage.setItem(reviewKey, JSON.stringify([...current, {
        rental: rental.value, listingId: item.id, stars: rating, body: message, label: "Browser practice review",
      }]));
    } catch {
      error.textContent = "This browser couldn’t save your practice review.";
      return;
    }
    renderReviews(item, "Practice review saved.");
    renderCatalog();
    const status = target.querySelector('[role="status"]');
    status.tabIndex = -1;
    status.focus();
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
    location.replace("#equipment");
    if (link) link.focus();
    else $("#main").focus();
  }
  listingDialogHash = "";
}

$("#calculator-button").addEventListener("click", showCalculator);
$("#rentals-button").addEventListener("click", () => showRentals());
dialog.querySelector(".close").addEventListener("click", () => dialog.close());
dialog.addEventListener("close", finishClose);

async function initialize() {
  try {
    if (bundle) {
      listings = bundle.catalog;
    } else {
      const response = await fetch("./catalog.json");
      if (!response.ok) throw new Error("Catalog unavailable");
      listings = await response.json();
    }
    const chips = [["", ""], ...categories];
    $("#categories").innerHTML = chips.map(([category, icon]) =>
      `<button type="button" class="chip" data-category="${escape(category)}">${icon ? `${icon} ` : ""}${escape(category || "All equipment")}</button>`
    ).join("");
    projects.forEach(([name], index) => fields.project.add(new Option(name, index)));
    fields.sort.addEventListener("change", renderCatalog);
    selectCategory("");
    fields.start.min = today;
    fields.end.min = today;
    fields.start.addEventListener("input", () => { fields.end.min = fields.start.value || today; });
    fields.project.addEventListener("change", () => {
      const project = fields.project.value === "" ? null : projects[Number(fields.project.value)];
      selectCategory(project?.[1] ?? "");
      fields.q.value = project?.[2] ?? "";
      $("#project-tip").textContent = project?.[3] ?? "Choose a project to narrow the catalog.";
      renderCatalog();
    });
    $("#categories").addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (!button) return;
      const project = fields.project.value === "" ? null : projects[Number(fields.project.value)];
      if (project && fields.q.value === project[2]) fields.q.value = "";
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
