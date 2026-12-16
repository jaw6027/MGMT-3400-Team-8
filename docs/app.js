import { distanceOrigin, locateListing, milesBetween, distanceLabel } from "./geo.js";
import { rentalMap } from "./rental-map.js";
import { demoProtectionFee, demoCheckoutPolicy, checkoutPricing } from "./pricing.js";
import { createLocationSearch, locationText } from "./location-search.js";
import { readDemoState, writeDemoState, makeDemoRequest, rentalKey } from "./rental-state.js";
const $ = (selector) => document.querySelector(selector);
const fields = $("#catalog-form").elements;
const dialog = $("#modal");
const catalog = $("#results");
const checkoutPage = $("#checkout-page");
const paymentMethods = {
  card: "Credit or debit card",
  apple: "Apple Pay",
  google: "Google Pay",
  paypal: "PayPal",
};
const dayMs = 86400000;
const today = new Date().toISOString().slice(0, 10);
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const price = (cents) => money.format(cents / 100);
const daysBetween = (start, end) => (Date.parse(end) - Date.parse(start)) / dayMs + 1;
const dateIn = (days) => new Date(Date.parse(today) + days * dayMs).toISOString().slice(0, 10);
const locationLabel = ({ city, area }) => area.includes(city) ? area : `${area}, ${city}`;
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
let locationSearch;
let selectedCategory = "";
let listingDialogHash = "";
const mapView = rentalMap($("#equipment-map"), id => { location.hash = "listing/" + id; });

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
      <div class="location">⌖ ${escape(locationLabel(item))}</div><h3>${escape(item.title)}</h3>${item.distance_miles != null ? `<span class="distance-badge">${distanceLabel(item.distance_miles)}</span>` : ""}${ratingMarkup(listingReviews(item, reviews))}
      <div class="card-bottom"><span><strong>${price(item.price)}</strong><small> / day</small></span><span class="round-arrow" aria-hidden="true">→</span></div>
    </div>
  </a><button class="outline card-cart" type="button" data-add="${item.id}" aria-label="Add ${escape(item.title)} to cart">Add to cart</button></article>`;
}

function renderCatalog() {
  const terms = locationText(fields.q.value).split(" ").filter(Boolean);
  const location = fields.location.value.trim();
  const matches = location ? locationSearch.find(location) : [];
  let origin = null;
  if (fields.radius.value || fields.sort.value === "nearest") {
    try {
      if (!fields.radius.value) throw new Error("Choose a distance for nearest-first sorting.");
      origin = distanceOrigin(locationSearch, location);
    } catch (error) {
      $("#search-error").textContent = error.message;
      catalog.innerHTML = ""; $("#result-count").textContent = ""; mapView.update([]); return;
    }
  }
  const located = listings.map(item => ({ ...item, distance_miles: origin && item.location ? milesBetween(origin, item.location) : null }));
  const nearby = origin ? located.filter(item => item.distance_miles !== null && item.distance_miles <= Number(fields.radius.value))
    : location ? located.filter((item) => matches.some((match) => locationSearch.matches(item, match))) : located;
  const placeNames = [...new Set(matches.map(locationSearch.label))];
  $("#location-feedback").textContent = matches.length
    ? placeNames.length === 1 ? `Location found: ${placeNames[0]}` :
      `Found ${placeNames.length} locations named “${location}”. Add a state or ZIP to narrow the search.`
    : "";
  const cents = fields.max.value ? Math.floor(Number(fields.max.value) * 100 + 1e-7) : Infinity;
  if (!fields.max.validity.valid) {
    $("#search-error").textContent = "Enter a valid maximum price of $0 or more.";
    return;
  }
  $("#search-error").textContent = "";
  const results = nearby.filter((item) => {
    const searchable = locationText(`${item.title} ${item.description} ${item.category} ${item.city} ${item.area} ${item.keywords ?? ""}`);
    return (!selectedCategory || item.category === selectedCategory) &&
      terms.every((term) => searchable.includes(term)) &&
      item.price <= cents;
  });
  const sort = fields.sort.value;
  results.sort((a, b) => {
    if (sort === "nearest") return a.distance_miles - b.distance_miles || b.id - a.id;
    if (sort === "oldest") return a.id - b.id;
    if (sort === "price_asc") return a.price - b.price || b.id - a.id;
    if (sort === "price_desc") return b.price - a.price || b.id - a.id;
    return b.id - a.id;
  });
  $("#result-count").textContent = `${results.length} ${results.length === 1 ? "item" : "items"} to explore`;
  mapView.update(results, origin);
  const reviews = localReviews();
  if (results.length) {
    catalog.innerHTML = results.map((item) => listingCard(item, reviews)).join("");
    return;
  }
  if (location && !matches.length) {
    catalog.innerHTML = '<div class="empty"><h3>Location not found in the offline directory.</h3><p>Try a city and state, a county and state, or a five-digit ZIP code.</p></div>';
  } else if (location && !nearby.length) {
    catalog.innerHTML = '<div class="empty"><h3>No demo listings in this location.</h3><p>The location is in the directory. Try another location to browse sample equipment.</p></div>';
  } else {
    catalog.innerHTML = '<div class="empty"><h3>No equipment matches your filters.</h3><p>Try another equipment search, category, or maximum price.</p></div>';
  }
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
  const days = daysBetween(line.start, line.end);
  return {
    listingId: item.id,
    start: line.start,
    end: line.end,
    quantity: line.quantity,
    title: item.title,
    dailyRate: item.price,
    days,
    total: days * item.price * line.quantity,
  };
}

function linePrice(line) {
  const { days } = line;
  return `${days} ${days === 1 ? "day" : "days"} × ${price(line.dailyRate)}${line.quantity > 1 ? ` × ${line.quantity} units or sets` : ""} = ${price(line.total)} total`;
}

function priceBreakdown(quote, totalLabel = "Estimated total") {
  const rate = (bps) => bps / 100 + "%";
  const rows = [
    ["Equipment subtotal", quote.equipment],
    [`Demo service fee (${rate(quote.serviceBps)})`, quote.service],
    quote.delivery ? ["Delivery", quote.delivery] : null,
    quote.protection ? ["Demo protection (no coverage)", quote.protection] : null,
    [`Demo sales tax (${rate(quote.taxBps)})`, quote.tax],
    ["Refundable security deposit", quote.deposit],
    [totalLabel, quote.estimatedTotal],
  ].filter(Boolean);
  return `<dl class="price-breakdown">${rows.map(([label, amount]) =>
    `<div><dt>${label}</dt><dd>${price(amount)}</dd></div>`).join("")}</dl>
    <p class="fine">Demo tax applies to rental charges and fees. The deposit is excluded from tax and is refundable after return.
      The owner’s commission is already included in the equipment price.</p>
    <p class="fine"><strong>Potential late fee:</strong> ${price(quote.lateFee)} for ${quote.lateDays} late ${quote.lateDays === 1 ? "day" : "days"} for all listed units (${rate(quote.lateRateBps)} of the daily rate per late day). Excluded from the estimate.</p>`;
}

function leaveCheckout() {
  checkoutPage.hidden = true;
  $("#main").hidden = false;
  if (location.hash === "#checkout") location.hash = "equipment";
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

function submitRequest(state, quoted, paymentMethod = null) {
  const pricing = checkoutPricing(quoted);
  const request = makeDemoRequest(state, quoted, { pricing, paymentMethod });
  const updated = {
    ...state,
    requests: [...state.requests, request],
    cart: paymentMethod ? [] : state.cart,
    nextOrderNumber: (state.nextOrderNumber ?? 1) + 1,
  };
  try {
    writeDemoState(updated);
  } catch {
    throw new Error(storageHelp);
  }
  refreshCartCount(updated);
  listingDialogHash = "";
  if (location.hash.startsWith("#listing/")) location.hash = "equipment";
  leaveCheckout();
  showRentals(request);
  $("#modal-title").tabIndex = -1;
  $("#modal-title").focus();
}

function showRentals(confirmed = null) {
  listingDialogHash = "";
  try {
    const { requests } = readDemoState();
    const rows = [...requests].reverse().map((request) => `<li class="availability-box">
      <strong>${request.items.length > 1 ? "Combined rental request" : escape(request.items[0].title ?? equipmentById(request.items[0].listingId)?.title ?? "Equipment")}</strong>
      ${request.orderNumber ? `<p class="demo-order-number">Order ${escape(request.orderNumber)} · ${escape(request.status)}</p>` : ""}
      ${request.items.length > 1 ? `<p><strong>Request total ${price(request.total)} · ${escape(request.status)}</strong></p>` : ""}
      <ul class="request-items">${request.items.map((line) => `<li>
        ${request.items.length > 1 ? `<strong>${escape(line.title ?? equipmentById(line.listingId)?.title ?? "Equipment")}</strong>` : ""}
        <p>${escape(line.start)} to ${escape(line.end)} · ${price(line.total)} · ${escape(request.status)}${request.paymentMethod || line.quantity > 1 ? ` · Qty ${line.quantity}` : ""}</p>
        ${line.days ? `<p class="fine">${linePrice(line)}</p>` : ""}
        ${equipmentById(line.listingId) ? `<a class="text" href="#listing/${line.listingId}">View listing and review</a>` : ""}
      </li>`).join("")}</ul>
      ${request.pricing ? `<details ${confirmed?.id === request.id ? "open" : ""}><summary>Payment and price breakdown</summary>
        <p>${request.paymentMethod ? `Simulated payment method: <strong>${escape(paymentMethods[request.paymentMethod])}</strong>. No charge was made.` : "Submitted without a demo payment method. No charge was made."}</p>
        ${priceBreakdown(request.pricing, "Demo request total")}</details>` : ""}
      <button class="text" type="button" data-remove="${escape(request.id)}">Remove demo request</button>
    </li>`);
    openDialog("ACADEMIC DEMO", "My demo rentals", `
      ${confirmed ? `<p class="demo-success" role="status">Rental request saved. Order ${escape(confirmed.orderNumber)}.</p>` : ""}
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

function cartLineMarkup(line, removable = false) {
  const item = equipmentById(line.listingId);
  const stock = item?.stock ?? 1;
  return `<fieldset class="availability-box cart-line" data-cart-line="${line.listingId}" tabindex="-1">
    <legend>${escape(item?.title ?? "Unavailable equipment")}</legend>
    <p>${item ? `${price(item.price)} / day · ${escape(locationLabel(item))}` : ""}</p>
    <div class="field-row">
      <label>Pickup date<input name="start" type="date" min="${today}" value="${escape(line.start)}" required></label>
      <label>Return date<input name="end" type="date" min="${escape(line.start || today)}" value="${escape(line.end)}" required></label>
    </div>
    ${stock > 1 ? `<label>Quantity<select name="quantity">${Array.from({ length: stock }, (_, index) =>
      `<option value="${index + 1}" ${line.quantity === index + 1 ? "selected" : ""}>${index + 1}</option>`).join("")}</select></label>` : '<p class="fine">Quantity 1 · one unit or set available</p>'}
    <p class="cart-price" aria-live="polite"></p>
    ${removable ? `<button class="text" type="button" data-remove-line="${line.listingId}">Remove item</button>` : ""}
  </fieldset>`;
}

function wireCartEditor(form, persistedCart, showEstimate) {
  const fields = [...form.querySelectorAll("[data-cart-line]")];
  const feedback = form.querySelector(".form-error");
  const drafts = () => fields.map((field) => ({
    listingId: Number(field.dataset.cartLine),
    start: field.querySelector('[name="start"]').value,
    end: field.querySelector('[name="end"]').value,
    quantity: Number(field.querySelector('[name="quantity"]')?.value ?? 1),
  }));
  function updatePrices() {
    const quotes = drafts().map((line, index) => {
      const field = fields[index];
      const output = field.querySelector(".cart-price");
      field.querySelector('[name="end"]').min = line.start || today;
      const error = rentalError(equipmentById(line.listingId), line);
      if (error) {
        output.textContent = line.start && line.end ? error : "Choose pickup and return dates to see this item’s total.";
        return null;
      }
      const quote = quoteLine(line);
      output.textContent = `Qty ${line.quantity} · ${linePrice(quote)}`;
      return quote;
    });
    showEstimate(quotes.filter(Boolean), quotes.every(Boolean));
  }

  let lastSaved = persistedCart;
  function currentState() {
    const state = readDemoState();
    if (state.cart.length !== lastSaved.length || state.cart.some((line, index) =>
      rentalKey(line) !== rentalKey(lastSaved[index]) || line.quantity !== lastSaved[index].quantity)) {
      throw new Error("This cart changed in another tab. Reopen the cart to review it.");
    }
    return state;
  }

  form.addEventListener("input", (event) => {
    if (!event.target.closest("[data-cart-line]")) return;
    updatePrices();
    try {
      const draft = drafts();
      storeCart(currentState(), draft);
      lastSaved = draft;
      feedback.textContent = "";
    } catch (error) {
      feedback.textContent = error.message;
    }
  });
  updatePrices();
  return { drafts, currentState, fields, feedback, savedCart: () => lastSaved };
}

function showCart(cart = null, persistedCart = cart) {
  leaveCheckout();
  listingDialogHash = "";
  if (location.hash.startsWith("#listing/")) location.hash = "equipment";
  try {
    cart ??= readDemoState().cart;
    persistedCart ??= cart;
  } catch {
    openDialog("ACADEMIC DEMO", "Rental cart", "<p>This browser couldn’t read your cart. Open the downloaded file directly in Chrome with browser storage enabled.</p>");
    return;
  }
  openDialog("ACADEMIC DEMO", "Rental cart", cart.length ? `
    <p>Choose dates here or at checkout. Both pickup and return days count.</p>
    <form id="cart-form" novalidate>
      ${cart.map((line) => cartLineMarkup(line, true)).join("")}
      <p id="cart-total" aria-live="polite"></p>
      <p class="form-error" role="alert"></p>
      <button class="dark full" id="proceed-to-checkout" type="button">Proceed to checkout</button>
    </form>` : '<p class="empty">Your cart is empty. Browse equipment to add a listing.</p>');
  const form = $("#cart-form");
  if (!form) return;
  const editor = wireCartEditor(form, persistedCart, (quoted, valid) => {
    const subtotal = quoted.reduce((sum, line) => sum + line.total, 0);
    $("#cart-total").textContent = valid ? `Combined rental total: ${price(subtotal)}` :
      `Subtotal for items with valid dates: ${price(subtotal)}`;
  });
  for (const button of form.querySelectorAll("[data-remove-line]")) {
    button.onclick = () => {
      try {
        const remaining = editor.drafts().filter((item) => item.listingId !== Number(button.dataset.removeLine));
        storeCart(editor.currentState(), remaining);
        showCart(remaining);
        (dialog.querySelector("[data-remove-line]") ?? dialog.querySelector(".close")).focus();
      } catch {
        editor.feedback.textContent = "This browser couldn’t remove the item.";
      }
    };
  }
  form.querySelector("#proceed-to-checkout").addEventListener("click", () => {
    try {
      showCheckout(editor.drafts(), editor.savedCart());
    } catch (error) {
      editor.feedback.textContent = error.message;
    }
  });
}

function showCheckout(cart = null, persistedCart = cart) {
  try {
    cart ??= readDemoState().cart;
    persistedCart ??= cart;
    if (!cart.length) {
      showCart();
      return;
    }
  } catch {
    showCart();
    return;
  }
  $("#main").hidden = true;
  checkoutPage.hidden = false;
  checkoutPage.innerHTML = `
    <p class="eyebrow">Academic demo</p>
    <h1 id="checkout-title" tabindex="-1">Review rental request</h1>
    <button class="text" type="button" id="back-to-cart">← Back to cart</button>
    <form id="checkout-form" class="checkout-grid" novalidate>
      <section aria-labelledby="checkout-items"><h2 id="checkout-items">Rental items</h2>
        <p>Confirm quantities and pickup and return dates for each item.</p>
        ${cart.map((line) => cartLineMarkup(line)).join("")}
        <fieldset class="availability-box demo-payments"><legend>Simulated payment method</legend>
          <p>No payment will be made. Choose a method to demonstrate the checkout flow.</p>
          ${Object.entries(paymentMethods).map(([value, label]) => `<label><input type="radio" name="payment" value="${value}" required> ${label}</label>`).join("")}
        </fieldset>
      </section>
      <section class="availability-box checkout-summary" aria-labelledby="checkout-summary-title">
        <h2 id="checkout-summary-title">Price summary</h2>
        <div id="checkout-prices" aria-live="polite"></div>
        <p class="form-error" role="alert"></p>
        <button class="dark full" id="place-rental-request" type="button">Place rental request</button>
      </section>
    </form>`;
  const form = $("#checkout-form");
  const editor = wireCartEditor(form, persistedCart, (quoted, valid) => {
    $("#checkout-prices").innerHTML = valid ? priceBreakdown(checkoutPricing(quoted)) :
      "<p>Confirm valid dates for every item to see fees, taxes, and your estimated total.</p>";
  });
  $("#back-to-cart").onclick = () => showCart(editor.drafts(), editor.savedCart());
  form.querySelector("#place-rental-request").addEventListener("click", () => {
    const draft = editor.drafts();
    if (!draft.length) {
      editor.feedback.textContent = "Add equipment to the cart before placing a rental request.";
      return;
    }
    for (const [index, line] of draft.entries()) {
      const item = equipmentById(line.listingId);
      const invalid = rentalError(item, line);
      if (invalid) {
        editor.feedback.textContent = `${item?.title ?? "Equipment"}: ${invalid}`;
        editor.fields[index].focus();
        return;
      }
    }
    const method = new FormData(form).get("payment");
    if (!Object.hasOwn(paymentMethods, method)) {
      editor.feedback.textContent = "Choose a simulated payment method.";
      form.querySelector('[name="payment"]').focus();
      return;
    }
    try {
      submitRequest(editor.currentState(), draft.map(quoteLine), method);
    } catch (error) {
      editor.feedback.textContent = error.message;
    }
  });
  if (dialog.open) dialog.close();
  $("#checkout-title").focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "instant" });
}

function showListing(item) {
  const blocked = item.blockedDays
    ? `Available by request except ${dateIn(item.blockedDays[0])} to ${dateIn(item.blockedDays[1])}, when a sample reservation blocks those dates.`
    : "Available by request. No sample reservations block upcoming dates.";
  openDialog(item.category, item.title, `
    <div class="detail-art"><img class="equipment-photo" src="${listingImage(item)}" alt="${escape(item.title)}"></div>
    <p>⌖ ${escape(locationLabel(item))} · Sample equipment</p>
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
      const line = quoteLine(draft());
      const { estimatedTotal } = checkoutPricing([line]);
      estimate.textContent = `${linePrice(line)} in equipment · ${price(estimatedTotal)} estimated with fees, tax, and any refundable deposit.`;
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
      submitRequest(state, [quoteLine(draft())]);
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
        <label>Daily price per unit ($)<input name="price" type="number" min="0" max="100000" step="0.01" value="35" required></label>
        <label>Quantity<input name="quantity" type="number" min="1" max="100" step="1" value="1" required></label>
      </div>
      <div class="field-row">
        <label>Pickup date<input name="start" type="date" min="${today}" value="${today}" required></label>
        <label>Return date<input name="end" type="date" min="${today}" value="${dateIn(1)}" required></label>
      </div>
      <div class="field-row">
        <label>Delivery fee ($)<input name="delivery" type="number" min="0" max="100000" step="0.01" value="0" required></label>
        <label>Demo protection<select name="protection"><option value="0">None</option><option value="${demoProtectionFee}">$3 demo fee</option></select></label>
      </div>
      <label>Late days to estimate<input name="lateDays" type="number" min="0" max="30" step="1" value="1" required></label>
      <p class="fine">Pickup and return both count. A refundable ${price(demoCheckoutPolicy.depositPerUnit)} deposit applies per unit priced at ${price(demoCheckoutPolicy.depositThreshold)}/day or more.</p>
      <section id="calculator-result" class="availability-box" aria-label="Calculated estimate" aria-live="polite"></section>
    </form>`);
  const form = $("#calculator-form");
  const values = form.elements;
  function updateQuote() {
    values.end.min = values.start.value || today;
    const days = daysBetween(values.start.value, values.end.value);
    const result = $("#calculator-result");
    if (!form.checkValidity() || !Number.isInteger(days) || days < 1 || days > 30) {
      result.textContent = "Enter valid amounts and rental dates for a 1–30 day estimate.";
      return;
    }
    const line = {
      dailyRate: Math.round(Number(values.price.value) * 100),
      quantity: Number(values.quantity.value),
      days,
    };
    line.total = line.dailyRate * line.quantity * line.days;
    const quote = checkoutPricing([line], {
      delivery: Math.round(Number(values.delivery.value) * 100),
      protection: Number(values.protection.value),
      lateDays: Number(values.lateDays.value),
    });
    result.innerHTML = `<p><strong>${linePrice(line)} in equipment</strong></p>${priceBreakdown(quote)}
      <p class="fine">Owner commission (${demoCheckoutPolicy.commissionBps / 100}% deducted from equipment): ${price(quote.ownerCommission)} · Estimated owner proceeds: ${price(quote.ownerProceeds)}</p>`;
  }
  form.addEventListener("input", updateQuote);
  form.addEventListener("submit", (event) => event.preventDefault());
  updateQuote();
}

function updateRoute() {
  if (location.hash === "#checkout") {
    showCheckout();
    return;
  }
  leaveCheckout();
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
$("#cart-button").addEventListener("click", () => showCart());
for (const link of document.querySelectorAll('a[href="#equipment"], a[href="#main"]')) {
  link.addEventListener("click", leaveCheckout);
}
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
    async function loadDemoJson(path) {
      const response = await fetch(path);
      if (!response.ok) throw new Error(`Could not load ${path}`);
      return response.json();
    }
    const [inventory, directory] = bundle
      ? [bundle.catalog, bundle.locationDirectory]
      : await Promise.all([loadDemoJson("./catalog.json"), loadDemoJson("./us-locations.json")]);
    listings = inventory;
    locationSearch = createLocationSearch(directory, listings);
    listings = listings.map(item => ({ ...item, location: locateListing(locationSearch, item) }));
    const chips = [["", ""], ...categories];
    $("#categories").innerHTML = chips.map(([category, icon]) =>
      `<button type="button" class="chip" data-category="${escape(category)}">${icon ? `${icon} ` : ""}${escape(category || "All equipment")}</button>`
    ).join("");
    projects.forEach(([name], index) => fields.project.add(new Option(name, index)));
    const suggestions = $("#location-suggestions");
    fields.location.addEventListener("input", () => {
      suggestions.replaceChildren(...locationSearch.suggestions(fields.location.value).map(({ value, label }) => {
        const option = document.createElement("option");
        option.value = value;
        if (label) option.label = label;
        return option;
      }));
      renderCatalog();
    });
    fields.radius.addEventListener("change", () => {
      if (fields.radius.value) fields.sort.value = "nearest";
      else if (fields.sort.value === "nearest") fields.sort.value = "newest";
      renderCatalog();
    });
    fields.sort.addEventListener("change", renderCatalog);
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
    $("#catalog-form").addEventListener("reset", (event) => {
      event.preventDefault();
      for (const name of ["q", "max", "location", "project", "radius"]) fields[name].value = "";
      fields.sort.value = "newest";
      $("#project-tip").textContent = "Choose a project to narrow the catalog.";
      selectCategory("");
      suggestions.replaceChildren();
      renderCatalog();
    });
    window.addEventListener("hashchange", updateRoute);
    renderCatalog();
    updateRoute();
  } catch {
    catalog.innerHTML = '<div class="empty" role="alert">The sample catalog couldn’t load. Refresh the page to try again.</div>';
  }
}

initialize();
