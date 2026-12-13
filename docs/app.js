import { demoProtectionFee, rentalPricing } from "./pricing.js";
import { readDemoState, writeDemoState, makeDemoRequest, rentalKey } from "./rental-state.js";
const $ = (selector) => document.querySelector(selector);
const fields = $("#catalog-form").elements;
const dialog = $("#modal");
const catalog = $("#results");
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
  return `<article class="demo-card"><a class="item-card" href="#listing/${item.id}">
    <div class="item-art art-${categoryIndex}">
      <img class="equipment-photo" src="${listingImage(item)}" alt="" loading="lazy">
      <span class="art-label">${escape(item.category)}</span><span class="sample">SAMPLE LISTING</span>
    </div>
    <div class="item-info">
      <div class="location">⌖ ${escape(item.area)}</div><h3>${escape(item.title)}</h3>${ratingMarkup(listingReviews(item, reviews))}
      <div class="card-bottom"><span><strong>${price(item.price)}</strong><small> / day</small></span><span class="round-arrow" aria-hidden="true">→</span></div>
    </div>
  </a><button class="outline card-cart" type="button" data-add="${item.id}" aria-label="Add ${escape(item.title)} to cart">Add to cart</button></article>`;
}

function renderCatalog() {
  const normalize = (value) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const terms = normalize(fields.q.value).match(/[a-z0-9]+/g) ?? [];
  const cents = fields.max.value ? Math.floor(Number(fields.max.value) * 100 + 1e-7) : Infinity;
  if (!fields.max.validity.valid) {
    $("#search-error").textContent = "Enter a valid maximum price of $0 or more.";
    return;
  }
  $("#search-error").textContent = "";
  const results = listings.filter((item) => {
    const searchable = normalize(`${item.title} ${item.description} ${item.category} ${item.keywords ?? ""}`);
    return (!selectedCategory || item.category === selectedCategory) &&
      terms.every((term) => searchable.includes(term)) &&
      (!fields.area.value || item.area === fields.area.value) &&
      item.price <= cents;
  });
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
    : '<div class="empty"><h3>No equipment found.</h3><p>Try another search, neighborhood, category, or maximum price.</p></div>';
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

const equipmentById = (id) => listings.find((item) => item.id === id);
const storageHelp = "The request was not saved. Open the downloaded file directly in Chrome and allow browser storage, then try again.";

function readRentals() {
  return readDemoState().requests.flatMap((request) => request.items)
    .filter((line) => equipmentById(line.listingId));
}

function rentalError(item, { start, end, quantity }) {
  const days = daysBetween(start, end);
  if (!item) return "This equipment is no longer in the sample catalog.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) ||
      !Number.isInteger(days) || days < 1 || start < today)
    return "Choose valid pickup and return dates starting today or later.";
  if (days > 30) return "Choose a rental of 30 days or fewer.";
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > (item.stock ?? 1))
    return `Choose a quantity from 1 to ${item.stock ?? 1} for this listing.`;
  if (unavailable(item, start, end)) return "These dates overlap a sample reservation.";
  return "";
}

function quoteLine(line) {
  const item = equipmentById(line.listingId);
  const error = rentalError(item, line);
  if (error) throw new Error(error);
  return {
    listingId: item.id,
    start: line.start,
    end: line.end,
    quantity: line.quantity,
    title: item.title,
    dailyRate: item.price,
    total: daysBetween(line.start, line.end) * item.price * line.quantity,
  };
}

function linePrice(line) {
  const days = daysBetween(line.start, line.end);
  return `${days} ${days === 1 ? "day" : "days"} × ${price(line.dailyRate)}${line.quantity > 1 ? ` × ${line.quantity} units or sets` : ""} = ${price(line.total)} total`;
}

function refreshCartCount(state) {
  try {
    const { cart } = state ?? readDemoState();
    $("#cart-count").textContent = cart.reduce((count, line) => count + line.quantity, 0);
  } catch {
    $("#cart-count").textContent = "—";
  }
}

function storeCart(state, cart) {
  const updated = { ...state, cart };
  writeDemoState(updated);
  refreshCartCount(updated);
}

function addToCart(item, dates = {}) {
  const state = readDemoState();
  if (state.cart.some((line) => line.listingId === item.id)) return false;
  storeCart(state, [...state.cart, { listingId: item.id, quantity: 1, start: "", end: "", ...dates }]);
  return true;
}

function submitRequest(state, quoted, clearCart) {
  const request = makeDemoRequest(state, quoted);
  const updated = { requests: [...state.requests, request], cart: clearCart ? [] : state.cart };
  try {
    writeDemoState(updated);
  } catch {
    throw new Error(storageHelp);
  }
  refreshCartCount(updated);
  listingDialogHash = "";
  if (location.hash.startsWith("#listing/")) location.hash = "equipment";
  showRentals(clearCart ? "Combined demo rental request submitted and saved." : "Demo rental request submitted and saved.");
  $("#modal-title").tabIndex = -1;
  $("#modal-title").focus();
}

function showRentals(confirmation = "") {
  listingDialogHash = "";
  try {
    const { requests } = readDemoState();
    const rows = [...requests].reverse().map((request) => `<li class="availability-box">
      <strong>${request.items.length > 1 ? "Combined rental request" : escape(request.items[0].title ?? equipmentById(request.items[0].listingId)?.title ?? "Equipment")}</strong>
      ${request.items.length > 1 ? `<p><strong>Request total ${price(request.total)} · ${escape(request.status)}</strong></p>` : ""}
      <ul class="request-items">${request.items.map((line) => `<li>
        ${request.items.length > 1 ? `<strong>${escape(line.title ?? equipmentById(line.listingId)?.title ?? "Equipment")}</strong>` : ""}
        <p>${escape(line.start)} to ${escape(line.end)} · ${price(line.total)} · ${line.quantity > 1 ? `Qty ${line.quantity} · ` : ""}${escape(request.status)}</p>
        ${equipmentById(line.listingId) ? `<a class="text" href="#listing/${line.listingId}">View listing and review</a>` : ""}
      </li>`).join("")}</ul>
      <button class="text" type="button" data-remove="${escape(request.id)}">Remove demo request</button>
    </li>`);
    openDialog("ACADEMIC DEMO", "My demo rentals", `
      ${confirmation ? `<p class="demo-success" role="status">${escape(confirmation)}</p>` : ""}
      <p>These practice requests are saved in this browser. No equipment is reserved.</p>
      ${rows.length ? `<ul class="demo-rental-list">${rows.join("")}</ul>` : '<p class="empty">No demo requests yet. Open a listing to try one.</p>'}
      <p class="form-error demo-storage-error" role="alert"></p>`);
    for (const button of dialog.querySelectorAll("[data-remove]")) {
      button.addEventListener("click", () => {
        try {
          const state = readDemoState();
          writeDemoState({ ...state, requests: state.requests.filter((request) => request.id !== button.dataset.remove) });
          showRentals();
          (dialog.querySelector("[data-remove]") ?? dialog.querySelector(".close")).focus();
        } catch {
          dialog.querySelector(".demo-storage-error").textContent = "This browser couldn’t update your demo requests.";
        }
      });
    }
  } catch {
    openDialog("ACADEMIC DEMO", "My demo rentals", "<p>This browser couldn’t read your saved demo requests. Open the downloaded file directly in Chrome with browser storage enabled.</p>");
  }
}

function showCart() {
  listingDialogHash = "";
  if (location.hash.startsWith("#listing/")) location.hash = "equipment";
  let cart;
  try {
    ({ cart } = readDemoState());
  } catch {
    openDialog("ACADEMIC DEMO", "Rental cart", "<p>This browser couldn’t read your cart. Open the downloaded file directly in Chrome with browser storage enabled.</p>");
    return;
  }
  openDialog("ACADEMIC DEMO", "Rental cart", cart.length ? `
    <p>Choose dates separately for each listing. Both pickup and return days count.</p>
    <form id="cart-form" novalidate>
      ${cart.map((line) => {
        const item = equipmentById(line.listingId);
        const stock = item?.stock ?? 1;
        return `<fieldset class="availability-box cart-line" data-cart-line="${line.listingId}">
          <legend>${escape(item?.title ?? "Unavailable equipment")}</legend>
          <p>${item ? `${price(item.price)} / day · ${escape(item.area)}` : ""}</p>
          <div class="field-row">
            <label>Pickup date<input name="start" type="date" min="${today}" value="${escape(line.start)}" required></label>
            <label>Return date<input name="end" type="date" min="${escape(line.start || today)}" value="${escape(line.end)}" required></label>
          </div>
          ${stock > 1 ? `<label>Quantity<select name="quantity">${Array.from({ length: stock }, (_, index) => `<option value="${index + 1}" ${line.quantity === index + 1 ? "selected" : ""}>${index + 1}</option>`).join("")}</select></label>` : '<p class="fine">Quantity 1 · one unit or set available</p>'}
          <p class="cart-price" aria-live="polite"></p>
          <button class="text" type="button" data-remove-line>Remove item</button>
        </fieldset>`;
      }).join("")}
      <p id="cart-total" aria-live="polite"></p>
      <p class="form-error" role="alert"></p>
      <button class="dark full" type="submit">Proceed to checkout</button>
    </form>` : '<p class="empty">Your cart is empty. Browse equipment to add a listing.</p>');
  const form = $("#cart-form");
  if (!form) return;
  const lines = [...form.querySelectorAll("[data-cart-line]")];
  const formError = form.querySelector(".form-error");
  const draftLine = (line) => ({
    listingId: Number(line.dataset.cartLine),
    start: line.querySelector('[name="start"]').value,
    end: line.querySelector('[name="end"]').value,
    quantity: Number(line.querySelector('[name="quantity"]')?.value ?? 1),
  });
  function updatePrices() {
    let subtotal = 0;
    let incomplete = false;
    for (const line of lines) {
      const draft = draftLine(line);
      line.querySelector('[name="end"]').min = draft.start || today;
      const output = line.querySelector(".cart-price");
      try {
        const quote = quoteLine(draft);
        output.textContent = linePrice(quote);
        subtotal += quote.total;
      } catch (error) {
        incomplete = true;
        output.textContent = draft.start && draft.end ? error.message : "Choose dates to see the item total.";
      }
    }
    $("#cart-total").textContent = incomplete ? `Subtotal for items with valid dates: ${price(subtotal)}` : `Combined rental total: ${price(subtotal)}`;
  }
  updatePrices();

  form.addEventListener("input", (event) => {
    const edited = draftLine(event.target.closest("[data-cart-line]"));
    updatePrices();
    try {
      const state = readDemoState();
      if (!state.cart.some((line) => line.listingId === edited.listingId)) {
        formError.textContent = "This cart changed in another tab. Reopen the cart before checking out.";
        return;
      }
      storeCart(state, state.cart.map((line) => line.listingId === edited.listingId ? edited : line));
      formError.textContent = "";
    } catch {
      formError.textContent = "This browser couldn’t save the cart changes.";
    }
  });
  for (const line of lines) {
    line.querySelector("[data-remove-line]").onclick = () => {
      try {
        const state = readDemoState();
        storeCart(state, state.cart.filter((item) => item.listingId !== Number(line.dataset.cartLine)));
        showCart();
        (dialog.querySelector("[data-remove-line]") ?? dialog.querySelector(".close")).focus();
      } catch {
        formError.textContent = "This browser couldn’t remove the item.";
      }
    };
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      const current = readDemoState().cart;
      const draft = lines.map(draftLine);
      const quoted = draft.map(quoteLine);
      if (current.length !== draft.length || current.some((line, index) =>
        rentalKey(line) !== rentalKey(draft[index]) || line.quantity !== draft[index].quantity)) {
        formError.textContent = "The cart changed or an edit wasn’t saved. Reopen the cart and check your selections.";
        return;
      }
      showCheckout(quoted);
    } catch (error) {
      formError.textContent = error.message;
    }
  });
}

function showCheckout(quoted) {
  const total = quoted.reduce((sum, line) => sum + line.total, 0);
  openDialog("ACADEMIC DEMO", "Review rental request", `
    <ul class="demo-rental-list">${quoted.map((line) => `<li class="availability-box"><strong>${escape(line.title)}</strong>
      <p>${escape(line.start)} to ${escape(line.end)} · ${linePrice(line)}</p></li>`).join("")}</ul>
    <p><strong>Combined rental total: ${price(total)}</strong></p>
    <p>This submits one practice request. No charge or reservation is made.</p>
    <p class="form-error" role="alert"></p>
    <div class="demo-actions"><button class="outline" type="button" id="back-to-cart">Back to cart</button>
    <button class="dark" type="button" id="submit-cart">Submit combined request</button></div>`);
  $("#back-to-cart").onclick = showCart;
  $("#submit-cart").onclick = () => {
    try {
      const state = readDemoState();
      const updated = state.cart.map(quoteLine);
      if (JSON.stringify(updated) !== JSON.stringify(quoted))
        throw new Error("Your cart changed. Go back to the cart to review it before submitting.");
      submitRequest(state, updated, true);
    } catch (error) {
      dialog.querySelector(".form-error").textContent = error.message;
    }
  };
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
    <form id="booking-form" novalidate>
      <div class="field-row">
        <label>Pickup date<input name="start" type="date" min="${today}" required></label>
        <label>Return date<input name="end" type="date" min="${today}" required></label>
      </div>
      <p id="estimate" aria-live="polite">Choose dates for a rental estimate.</p>
      <p class="form-error" role="alert"></p>
      <div class="demo-actions"><button class="dark" type="submit">Save demo request</button><button class="outline" type="button" id="add-listing">Add to cart</button></div>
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
  const draft = () => ({ listingId: item.id, start: start.value, end: end.value, quantity: 1 });

  form.addEventListener("input", () => {
    formError.textContent = "";
    end.min = start.value || today;
    if (!start.value || !end.value) {
      estimate.textContent = "Choose dates for a rental estimate.";
      return;
    }
    try {
      estimate.textContent = linePrice(quoteLine(draft()));
    } catch (error) {
      estimate.textContent = error.message;
    }
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    formError.textContent = rentalError(item, draft());
    if (formError.textContent) return;
    let state;
    try {
      state = readDemoState();
    } catch {
      formError.textContent = storageHelp;
      return;
    }
    try {
      submitRequest(state, [quoteLine(draft())], false);
    } catch (error) {
      formError.textContent = error.message;
    }
  });

  $("#add-listing").onclick = () => {
    try {
      addToCart(item, { start: start.value, end: end.value });
      showCart();
    } catch {
      formError.textContent = "This browser couldn’t save the cart. Open the downloaded file directly in Chrome with browser storage enabled.";
    }
  };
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
$("#cart-button").addEventListener("click", showCart);
window.addEventListener("storage", () => refreshCartCount());
catalog.addEventListener("click", (event) => {
  const button = event.target.closest("[data-add]");
  if (!button) return;
  const item = equipmentById(Number(button.dataset.add));
  if (!item) return;
  try {
    $("#catalog-feedback").textContent = addToCart(item)
      ? `${item.title} added to the cart.` : `${item.title} is already in the cart.`;
  } catch {
    $("#catalog-feedback").textContent = "This browser couldn’t save the cart. Open the downloaded file directly in Chrome with browser storage enabled.";
  }
});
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
    for (const area of [...new Set(listings.map((item) => item.area))].sort()) {
      fields.area.add(new Option(area, area));
    }
    fields.sort.addEventListener("change", renderCatalog);
    fields.area.addEventListener("change", renderCatalog);
    fields.max.addEventListener("input", renderCatalog);
    fields.q.addEventListener("input", renderCatalog);
    refreshCartCount();
    selectCategory("");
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
