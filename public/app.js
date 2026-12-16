import { createLocationSearch } from "./location-search.js";
import { distanceOrigin, distanceLabel } from "./geo.js";
import { rentalMap } from "./rental-map.js";
let locationSearch, catalogMap;
import {
  analyzer,
  demandPage,
  intelligencePage,
  wireAnalyzer,
  wireDeliveryEstimate,
} from "./insights.js";
import {
  appointmentTime,
  issueKinds,
  issueStatuses,
  recordedTime,
} from "./coordination-ui.js";
import { rentalPricing, demoProtectionFee } from "./pricing.js";
import {
  financialPage,
  profilePage,
  staffPage,
  staffCasePage,
  wireForecast,
} from "./commerce-ui.js";
import {
  calculator,
  dashboardSummary,
  priceBreakdown,
  rentalRecord,
  rentalStage,
} from "./rental-ui.js";

const $ = (s) => document.querySelector(s);
let user = null,
  isAdmin = false,
  staffRole = null,
  demoAvailable = false,
  categories = [],
  equipment = {},
  commissionBps = 0,
  listings = [],
  mode = "login",
  afterLogin = null,
  detailReturn = "#browse",
  recordReturn = "#dashboard",
  repeatDraft = null;
const projects = [
  [
    "Refresh a patio or deck",
    "",
    "pressure washer",
    "Check hose length, nozzles and an outdoor water connection.",
  ],
  [
    "Hang shelves or build furniture",
    "",
    "drill",
    "Check which bits and batteries the owner includes.",
  ],
  [
    "Move furniture or boxes",
    "",
    "dolly",
    "Check load limits, stairs and whether straps are included.",
  ],
  [
    "Host a gathering",
    "",
    "table",
    "Check table dimensions and how the equipment will fit in your vehicle.",
  ],
  [
    "Tidy a yard",
    "",
    "mower",
    "Ask about charging, fuel or collection bags before pickup.",
  ],
  [
    "Camp for the weekend",
    "",
    "tent",
    "Confirm sleeping capacity and included rainfly, poles and stakes.",
  ],
];
const icons = {
  Cleaning: "✧",
  "Lawn & garden": "♧",
  "Tools & DIY": "⚒",
  Moving: "▧",
  "Parties & events": "♬",
  "Outdoor adventure": "△",
  "Tools and Equipment": "⚒",
  "Tables and Seating": "▧",
  "Event Decorations": "✧",
  "Lighting and Party Equipment": "♬",
};
const money = (cents) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(cents / 100);
const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const today = () => new Date().toISOString().slice(0, 10);
async function api(url, options = {}) {
  let res;
  let data;
  try {
    res = await fetch(url, {
      signal: AbortSignal.timeout(45000),
      ...options,
      headers: { "Content-Type": "application/json", ...options.headers },
    });
    if (res.headers.get("content-type")?.includes("application/json"))
      data = await res.json();
  } catch {
    throw new Error(
      "Couldn’t reach NeighborRent. Check your connection and the latest rental status before retrying.",
    );
  }
  if (res.status === 401 && user && !url.startsWith("/api/auth/")) {
    user = null;
    isAdmin = false;
    staffRole = null;
    account();
    setTimeout(() => {
      if (!user) auth(false, "Your session expired. Sign in to continue.");
    }, 0);
  }
  if (!res.ok || !data) {
    const message =
      res.status === 401
        ? (data?.error ?? "Sign in to continue.")
        : (data?.error ??
          "NeighborRent couldn’t load this request. Try again in a moment.");
    throw Object.assign(new Error(message), { status: res.status });
  }
  return data;
}
const send = (url, data, method = "POST") =>
  api(url, { method, body: JSON.stringify(data) });
function toast(message) {
  $("#toast").textContent = message;
  $("#toast").classList.add("visible");
  setTimeout(() => $("#toast").classList.remove("visible"), 4500);
}
function open(eyebrow, html) {
  $("#modal-eyebrow").textContent = eyebrow;
  $("#modal-content").innerHTML = html;
  const heading = $("#modal-content h2");
  if (heading && !heading.id) heading.id = "modal-title";
  $("#modal").setAttribute("aria-labelledby", heading?.id ?? "modal-eyebrow");
  if (!$("#modal").open) $("#modal").showModal();
}
function error(form, message) {
  form.querySelector(".form-error").textContent = message;
}
function wireForm(id, handler) {
  const form = $(id);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = form.querySelector("[type=submit]");
    button.disabled = true;
    try {
      await handler(Object.fromEntries(new FormData(form)), form);
    } catch (e) {
      error(form, e.message);
    } finally {
      button.disabled = false;
    }
  });
}
function account() {
  $("#account-button").textContent = user ? "Sign out" : "Sign in";
  const staffLink = $("#staff-link");
  staffLink.hidden = !isAdmin;
  if (staffRole) {
    const label = {
      administrator: "Administrator",
      support: "Support representative",
      dispute_specialist: "Dispute specialist",
      finance_manager: "Finance manager",
    }[staffRole];
    staffLink.title = label + " workspace";
  } else {
    staffLink.removeAttribute("title");
  }
}
function auth(register = false, notice = "") {
  mode = register ? "register" : "login";
  open(
    "YOUR NEIGHBORHOOD, CONNECTED",
    `<h2>${register ? "Make yourself at home." : "Welcome back."}</h2><p>One account to rent equipment and share your own.</p>${notice ? `<p role="status">${escape(notice)}</p>` : ""}<form id="auth-form">${register ? '<label>Your name<input name="name" autocomplete="name" maxlength="80" required></label>' : ""}<label>Email<input name="email" type="email" autocomplete="email" required></label><label>Password<input name="password" type="password" minlength="10" maxlength="128" autocomplete="${register ? "new-password" : "current-password"}" required></label><p class="form-error" role="alert"></p><button class="dark full" type="submit">${register ? "Create account" : "Sign in"} →</button></form><p class="switch">${register ? "Already have an account?" : "New around here?"} <button class="text" id="switch-auth">${register ? "Sign in" : "Create an account"}</button></p>${register || !demoAvailable ? "" : '<div class="demo-box"><strong>Try the class demo</strong><p>Shared demo accounts. Use sample information only.</p><button class="outline" id="demo-renter">Try as renter</button> <button class="outline" id="demo-owner">Try as owner</button></div>'}`,
  );
  wireForm("#auth-form", async (data) => {
    const result = await send("/api/auth/" + mode, data);
    user = result.user;
    staffRole = result.staffRole;
    isAdmin = Boolean(staffRole || result.isAdmin);
    account();
    if (afterLogin) {
      const next = afterLogin;
      afterLogin = null;
      await next();
    } else {
      if (!listingRoute()) $("#modal").close();
      await route();
    }
    toast("You’re signed in.");
  });
  $("#switch-auth").onclick = () => auth(!register);
  if (!register && demoAvailable)
    for (const role of ["renter", "owner"])
      $("#demo-" + role).onclick = () => {
        const f = $("#auth-form");
        f.elements.email.value = role + "@example.com";
        f.elements.password.value = "DemoRental3400!";
        f.requestSubmit();
      };
}
const sampleArtwork = [0, 0, 2, 4, 3, 5, 1, 4];
const categoryArtwork = {
  "Tools and Equipment": 2,
  "Tables and Seating": 4,
  "Event Decorations": 4,
  "Lighting and Party Equipment": 4,
};
const artwork = (item) => {
  const illustration = (item.demo ? sampleArtwork[item.id - 1] : undefined)
    ?? categoryArtwork[item.category] ?? Math.max(0, categories.indexOf(item.category));
  return item.photo || `/images/${illustration}.svg`;
};
const availability = (item) =>
  item.overdue
    ? "Awaiting an overdue return"
    : item.paused
      ? "Paused · not accepting requests"
      : `${item.available_from ? "From " + item.available_from : "Flexible start"}${item.available_until ? " · through " + item.available_until : " · no end date set"}`;
function equipmentRating(item, showSample = false) {
  if (!item.review_count && showSample && item.sampleReview) {
    const stars = item.sampleReview.stars;
    return `<p class="equipment-rating"><span aria-hidden="true">${"★".repeat(stars)}${"☆".repeat(5 - stars)}</span> <strong>${stars} / 5</strong> · 1 illustrative sample</p>`;
  }
  if (!item.review_count) return '<p class="fine">No rental reviews yet</p>';
  const stars = Math.round(item.review_average);
  return `<p class="equipment-rating"><span aria-hidden="true">${"★".repeat(stars)}${"☆".repeat(5 - stars)}</span> <strong>${item.review_average.toFixed(1)} / 5</strong> · ${item.review_count} ${item.review_count === 1 ? "review" : "reviews"}</p>`;
}

function equipmentReviewPanel(item) {
  return `<section class="availability-box equipment-reviews"><h3>Equipment reviews</h3>
    ${equipmentRating(item)}
    ${item.equipmentReviews.length ? `<p class="fine">Newest first · up to 30 reviews</p><ul>${item.equipmentReviews.map((review) =>
      `<li><strong>${review.stars} / 5 · ${escape(review.author)}</strong> · ${escape(review.posted)}
        <span class="fine">· ${review.payment === "demo_paid" ? "Completed demo rental" : "Completed test rental"}</span>
        <p class="record-notes">${escape(review.body)}</p></li>`
    ).join("")}</ul>` : ""}
    ${item.sampleReview ? `<p><strong>Illustrative sample · ${item.sampleReview.stars} / 5</strong> · Excluded from the rental rating</p><p>${escape(item.sampleReview.body)}</p>` : ""}
    ${item.reviewableRental ? `<a href="#rental/${item.reviewableRental}/overview">Review your completed rental</a>` : '<p class="fine">Renters can review equipment after completing a rental.</p>'}
  </section>`;
}

function card(item) {
  return `<button class="item-card" data-item="${item.id}"><div class="item-art art-${categories.indexOf(item.category)}"><img class="equipment-photo" src="${escape(artwork(item))}" alt="${escape(item.title)}" loading="lazy"><span class="art-label">${escape(item.category)}</span>${item.demo || !item.photo ? `<span class="sample">${item.demo ? "SAMPLE LISTING" : "CATEGORY"}${!item.photo ? " · ILLUSTRATION" : ""}</span>` : ""}${item.paused ? '<span class="sample">PAUSED</span>' : ""}</div><div class="item-info"><div class="location">⌖ ${escape(item.area)}</div><h3>${escape(item.title)}</h3>${item.distance_miles != null ? `<span class="distance-badge">${distanceLabel(item.distance_miles)}</span>` : ""}${equipmentRating(item, true)}<div class="card-bottom"><span><strong>${money(item.price)}</strong><small> / day</small></span><span class="round-arrow">→</span></div></div></button>`;
}
async function browse() {
  catalogMap?.destroy();
  $("#main").innerHTML =
    `<section class="hero"><div><div class="eyebrow"><span class="tiny-dot"></span> EQUIPMENT RENTAL MARKETPLACE</div><h1>Rent equipment<br><em>from neighbors.</em></h1><p>Find the tools you need, request your dates, and arrange pickup or delivery. Own gear you rarely use? List it and set your daily price.</p><div class="hero-actions"><a class="dark button" href="#equipment">Browse equipment <span>→</span></a><button type="button" class="outline" id="hero-list">List equipment</button></div></div><div class="hero-art"><span class="orbit orbit-one"></span><span class="orbit orbit-two"></span><div class="floating-note note-top">A weekend project?<br><strong>We’ve got the gear.</strong></div><img class="hero-equipment" src="/images/2.svg" alt="Illustration of a cordless drill"><div class="floating-note note-bottom"><span class="green-circle">→</span><div>Good gear. Better neighbors.<br><strong>Your next idea starts here.</strong></div></div><span class="hero-stamp">BORROW LOCAL<br>DO SOMETHING GREAT</span></div></section><section class="catalog" id="equipment"><div class="section-heading"><div class="eyebrow">LESS CLUTTER. MORE POSSIBILITY.</div><h2>What’s on your to-do list?</h2><p>Find the right equipment for a day, a weekend, or your next big idea.</p></div><section class="project-finder"><div><h3>Find equipment for a project</h3><p id="project-tip" aria-live="polite">Choose a project to narrow the catalog.</p></div><div><label for="project-select">Project</label><select id="project-select"><option value="">All projects</option>${projects.map(([name], index) => `<option value="${index}">${name}</option>`).join("")}</select></div></section><form id="search-form" class="search"><label class="search-query">Search equipment<input name="q" placeholder="Pressure washer, drill, party tables…"></label><label>Neighborhood / ZIP<input name="area" placeholder="City, state or ZIP" list="pickup-locations" autocomplete="off"></label><datalist id="pickup-locations"></datalist><button class="dark" type="submit">Search →</button></form><div class="categories"><button class="chip active" data-category="">All equipment</button>${categories.map((c) => `<button class="chip" data-category="${escape(c)}">${icons[c]} ${escape(c)}</button>`).join("")}</div><form id="filters" class="filters"><label class="radius-label">Distance<select name="radius" aria-label="Distance"><option value="">Any distance</option><option value="5">Within 5 miles</option><option value="10">Within 10 miles</option><option value="25">Within 25 miles</option><option value="50">Within 50 miles</option><option value="100">Within 100 miles</option></select></label><label>Sort by<select name="sort"><option value="newest">Newest first</option><option value="nearest">Nearest first</option><option value="oldest">Oldest first</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option></select></label><label>Max $ / day<input type="number" name="max" min="0" placeholder="Any price"></label><label>Pickup date<input name="start" type="date" min="${today()}"></label><label>Return date<input name="end" type="date" min="${today()}"></label><button class="outline" type="submit">Apply filters</button><button class="text" type="reset">Reset</button></form><p class="geo-help">For distance search, enter a city and state or ZIP, then choose a radius. Items without a known pickup area are excluded.</p><section id="equipment-map" aria-label="Equipment map"></section><div class="results-heading"><h3>Explore equipment</h3><span id="result-count"></span></div><p id="search-error" class="form-error" role="alert"></p><div class="grid" id="results" aria-live="polite">Loading equipment…</div></section><section class="share-banner"><span class="share-icon">→</span><div><div class="eyebrow">THAT TOOL SITTING IN YOUR GARAGE?</div><h2>Let it get back to work.</h2><p>List your equipment and connect with people who need it.</p></div><button class="dark" id="share-button">List your first item →</button></section>`;
  let category = "",
    searchVersion = 0;
  const searchForm = $("#search-form");
  const projectSelect = $("#project-select");
  const mapView = catalogMap = rentalMap($("#equipment-map"), id => { detailReturn = "#browse"; location.hash = "listing/" + id; });
  searchForm.elements.area.oninput = () => {
    $("#pickup-locations").replaceChildren(...locationSearch.suggestions(searchForm.elements.area.value).map(({value, label}) => {
      const option = document.createElement("option"); option.value = value; option.label = label; return option;
    }));
  };
  async function search() {
    const version = ++searchVersion;
    const params = new URLSearchParams({
      ...Object.fromEntries(new FormData($("#search-form"))),
      ...Object.fromEntries(new FormData($("#filters"))),
      category,
    });
    if (params.get("radius")) {
      params.set("near", params.get("area")); params.delete("area");
    }
    try {
      const data = await api("/api/listings?" + params);
      if (version !== searchVersion || !searchForm.isConnected) return;
      listings = data;
      mapView.update(listings, params.get("radius") ? distanceOrigin(locationSearch, params.get("near")) : null);
      $("#search-error").textContent = "";
      $("#result-count").textContent =
        `${listings.length} item${listings.length === 1 ? "" : "s"} to explore`;
      $("#results").innerHTML = listings.length
        ? listings.map(card).join("")
        : `<div class="empty"><h3>No equipment found.</h3><p>Try another neighborhood, category, or date range.</p>
        ${interestForm(category)}</div>`;
      if (!listings.length) wireInterest(category);
      $("#results")
        .querySelectorAll("[data-item]")
        .forEach(
          (b) =>
            (b.onclick = () => {
              detailReturn = $(".dashboard") ? "#dashboard" : "#browse";
              location.hash = "listing/" + b.dataset.item;
            }),
        );
    } catch (e) {
      if (version === searchVersion && searchForm.isConnected) {
        mapView.update([]);
        $("#search-error").textContent = e.message;
        $("#results").innerHTML = "";
        $("#result-count").textContent = "";
      }
    }
  }
  function selectCategory(value) {
    category = value;
    document
      .querySelectorAll(".chip[data-category]")
      .forEach((chip) =>
        chip.classList.toggle("active", chip.dataset.category === category),
      );
  }
  projectSelect.onchange = () => {
    const project =
      projectSelect.value === "" ? null : projects[Number(projectSelect.value)];
    selectCategory(project ? project[1] : "");
    searchForm.elements.q.value = project ? project[2] : "";
    $("#project-tip").textContent = project
      ? project[3]
      : "Choose a project to narrow the catalog.";
    search();
  };
  $("#search-form").onsubmit = (e) => {
    e.preventDefault();
    search();
  };
  $("#filters").onsubmit = (e) => {
    e.preventDefault();
    search();
  };
  $("#filters").elements.radius.onchange = () => {
    if ($("#filters").elements.radius.value) $("#filters").elements.sort.value = "nearest";
    else if ($("#filters").elements.sort.value === "nearest") $("#filters").elements.sort.value = "newest";
    search();
  };
  $("#filters").elements.sort.onchange = search;
  $("#filters").elements.max.oninput = search;
  $("#filters").onreset = () => {
    setTimeout(() => {
      if (searchForm.isConnected) search();
    }, 0);
  };
  document.querySelectorAll("[data-category]").forEach(
    (b) =>
      (b.onclick = () => {
        if (projectSelect.value !== "") {
          const project = projects[Number(projectSelect.value)];
          if (searchForm.elements.q.value === project[2])
            searchForm.elements.q.value = "";
          projectSelect.value = "";
          $("#project-tip").textContent =
            "Choose a project to narrow the catalog.";
        }
        selectCategory(b.dataset.category);
        search();
      }),
  );
  $("#share-button").onclick = listItem;
  $("#hero-list").onclick = () => listItem();
  await search();
}
function interestForm(category = "") {
  if (!user)
    return '<button type="button" class="outline" id="interest-sign-in">Sign in to request equipment</button>';
  return `<form id="interest-form">
    <label for="interest-category">Equipment category</label><select id="interest-category" name="category" required>
    <option value="">Choose category</option>${Object.keys(equipment)
      .map(
        (entry) =>
          `<option ${entry === category ? "selected" : ""}>${escape(entry)}</option>`,
      )
      .join("")}</select>
    <label for="interest-item">Equipment wanted</label><select id="interest-item" name="item" required></select>
    <p class="form-error" role="alert"></p><button type="submit" class="outline">Record equipment interest</button></form>`;
}

function wireInterest(category) {
  if ($("#interest-sign-in"))
    $("#interest-sign-in").onclick = () => {
      afterLogin = () => {
        $("#modal").close();
        const button = $("#interest-sign-in");
        if (button) {
          button.outerHTML = interestForm(category);
          wireInterest(category);
        }
      };
      auth();
    };
  const form = $("#interest-form");
  if (!form) return;
  function options() {
    const items = equipment[form.elements.category.value] ?? [];
    form.querySelector("#interest-item").innerHTML =
      '<option value="">Choose equipment</option>' +
      items.map((item) => `<option>${escape(item)}</option>`).join("");
  }
  options();
  form.elements.category.onchange = options;
  wireForm("#interest-form", async (data) => {
    const result = await send("/api/demand", data);
    toast(
      result.recorded
        ? "Equipment interest recorded."
        : result.counted
          ? "This equipment interest is already recorded today."
          : "Shared demo accounts are excluded from demand.",
    );
  });
}

async function detail(id, draft = {}) {
  const item = await api("/api/listings/" + id);
  if (String(id) !== listingRoute()) return;
  const owner = user?.id === item.owner_id;
  const min = item.available_from > today() ? item.available_from : today();
  open(
    item.category,
    `<div class="detail-art"><img class="equipment-photo" src="${escape(artwork(item))}" alt="${escape(item.title)}">${item.demo ? `<small>Sample listing · ${item.photo ? "demonstration image" : "illustration"}</small>` : ""}</div><h2>${escape(item.title)}</h2><p>⌖ ${escape(item.area)} · Listed by <a class="contact-link" href="#profile/${item.owner_id}">${escape(item.owner)}</a></p><p class="description">${escape(item.description)}</p>${item.care_notes ? `<section class="availability-box"><h3>Equipment care and safety</h3><p class="record-notes">${escape(item.care_notes)}</p></section>` : ""}<div class="detail-price"><strong>${money(item.price)}</strong> / day <small>Pickup arranged with owner</small></div><section class="availability-box"><h3>Availability</h3><p>${escape(availability(item))}</p>${item.reserved.length ? `<p>Reserved dates (inclusive):</p><ul>${item.reserved.map((r) => `<li>${escape(r.start)} → ${escape(r.end)}</li>`).join("")}</ul>` : "<p>No upcoming approved reservations.</p>"}<small>Requests require owner approval. Dates are checked again when you submit.</small></section><div class="rental-guide"><strong>A clear handoff, every time</strong><p>Confirm pickup and included accessories with the owner after approval. Photograph the condition together and agree on a return time. After approval, record a demo payment and complete the shared pickup and return checklists. The demo offers no coverage.</p></div><button class="text" id="copy-listing">Copy listing link</button> ${owner ? "" : `<button class="outline" id="save-listing">${item.saved ? "Remove from shortlist" : "Save to shortlist"}</button>`}<details id="comparables"><summary>Compare local daily prices</summary><div id="comparison-results" aria-live="polite"></div></details><div id="share-address" hidden><label>Public listing link<input type="url" id="listing-url" readonly></label></div>
  ${equipmentReviewPanel(item)}
  ${item.delivery_enabled ? `<p class="fine">Owner delivery · ${money(item.delivery_fee)} per reservation · ${escape(item.delivery_areas)}</p>` : ""}
  ${owner ? `<div class="owner-tools"><button class="dark" id="edit-listing">Edit listing</button><button class="outline" id="remove-listing">Remove listing</button><a class="button outline" href="#dashboard" id="manage-requests">Manage requests</a></div><p class="fine">Pausing stops new requests. Approved reservations remain in place.</p>` : item.paused || item.overdue || (item.available_until && item.available_until < today()) ? '<div class="empty">This equipment is not accepting requests right now.</div>' : `<form id="booking-form"><div class="field-row"><label>Pickup date<input name="start" type="date" min="${min}" ${item.available_until ? `max="${item.available_until}"` : ""} value="${escape(draft.start || "")}" required></label><label>Return date<input name="end" type="date" min="${min}" ${item.available_until ? `max="${item.available_until}"` : ""} value="${escape(draft.end || "")}" required></label></div><label>Message to owner<textarea name="message" maxlength="1000" placeholder="What are you working on? When can you pick up?" required>${escape(draft.message || "")}</textarea></label>${bookingOptions(item, draft)}<p id="estimate" aria-live="polite">Choose dates to see your estimated total.</p><div id="quote-breakdown"></div><p class="form-error" role="alert"></p><button class="dark full" type="submit">${user ? "Request to rent" : "Sign in to request"} →</button><small class="fine">Up to 30 days. Both pickup and return days are charged. The owner must approve before demo payment is available. Your requested total is saved even if the daily price later changes.</small></form>`}`,
  );
  if (draft.repeat && $("#booking-form"))
    $("#booking-form").insertAdjacentHTML(
      "afterbegin",
      '<p class="fine">Choose fresh dates to request this item again at its current price and availability.</p>',
    );
  if ($("#save-listing"))
    $("#save-listing").onclick = async () => {
      const save = async () => {
        try {
          await send("/api/saved/" + item.id, { saved: !item.saved }, "PATCH");
          item.saved = !item.saved;
          if ($("#save-listing"))
            $("#save-listing").textContent = item.saved
              ? "Remove from shortlist"
              : "Save to shortlist";
          toast(
            item.saved
              ? "Saved to your shortlist."
              : "Removed from your shortlist.",
          );
        } catch (error) {
          toast(error.message);
        }
      };
      if (user) await save();
      else {
        afterLogin = async () => {
          await save();
          await detail(id, draft);
        };
        auth();
      }
    };
  $("#copy-listing").onclick = async () => {
    const field = $("#listing-url");
    const url = new URL("/listings/" + item.id, location.origin).href;
    $("#share-address").hidden = false;
    field.value = url;
    try {
      await navigator.clipboard.writeText(url);
      toast("Listing link copied.");
    } catch {
      field.focus();
      field.select();
      toast("Select and copy the public listing link.");
    }
  };
  if (owner) {
    $("#edit-listing").onclick = () => listItem(item);
    $("#manage-requests").onclick = () => $("#modal").close();
    $("#remove-listing").onclick = () => {
      open(
        "REMOVE EQUIPMENT",
        `<h2>Remove ${escape(item.title)}?</h2><p>It will disappear from browsing. Pending requests will be declined and past rental history retained. For approved upcoming rentals, wait until the rental ends or ask the renter to cancel first.</p><form id="remove-form"><p class="form-error" role="alert"></p><button type="submit" class="dark">Confirm removal</button> <button type="button" class="outline" id="keep-listing">Keep listing</button></form>`,
      );
      $("#keep-listing").onclick = () => detail(id);
      wireForm("#remove-form", async () => {
        await api("/api/listings/" + id, { method: "DELETE" });
        $("#modal").close();
        location.hash = "dashboard";
        toast("Listing removed. Rental history is retained.");
      });
    };
  }
  const comparison = $("#comparables");
  comparison.ontoggle = async () => {
    const results = comparison.querySelector("#comparison-results");
    if (!comparison.open || results.dataset.loaded) return;
    try {
      const data = await api("/api/listings/" + item.id + "/comparable");
      results.innerHTML = data.count
        ? `<p>Median of ${data.count} matching listing${data.count === 1 ? "" : "s"} in this category and area · <strong>${money(data.median)} / day</strong></p>
        <ul>${data.matches.map((listing) => `<li><a href="#listing/${listing.id}">${escape(listing.title)}</a> · ${money(listing.price)} / day${listing.demo ? " · Demo listing" : ""}</li>`).join("")}</ul>
        <p class="fine">Daily equipment prices only. Availability and add-ons vary.</p>`
        : "<p>No comparable listings in this category and area yet.</p>";
      results.dataset.loaded = "true";
    } catch (e) {
      results.textContent = e.message;
    }
  };
  const form = $("#booking-form");
  if (!form) return;
  function selectedOptions() {
    const delivery = form.elements.fulfillment?.value === "delivery";
    return {
      fulfillment: delivery ? "delivery" : "pickup",
      deliveryArea: delivery ? form.elements.deliveryArea.value : "",
      deliveryAt:
        delivery && form.elements.requestedDelivery.value
          ? form.elements.requestedDelivery.value + "Z"
          : "",
      protection: form.elements.protection.checked,
    };
  }
  function quoteFor(days) {
    const options = selectedOptions();
    const delivery = options.fulfillment === "delivery" ? item.delivery_fee : 0;
    return rentalPricing({
      equipment: days * item.price,
      commissionBps,
      delivery,
      deliveryToOwner: delivery,
      protection: options.protection ? demoProtectionFee : 0,
    });
  }
  function estimate() {
    const start = form.elements.start.value,
      end = form.elements.end.value;
    const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
    const conflict = item.reserved.some(
      (r) => start <= r.end && end >= r.start,
    );
    const options = selectedOptions();
    if (form.elements.deliveryArea) {
      const enabled = options.fulfillment === "delivery";
      form.elements.deliveryArea.disabled = !enabled;
      form.elements.deliveryArea.required = enabled;
      $("#booking-delivery-area").hidden = !enabled;
      $("#booking-delivery-time").hidden = !enabled;
      form.elements.requestedDelivery.disabled = !enabled;
      form.elements.requestedDelivery.required =
        enabled && form.elements.requestedDelivery.dataset.required === "true";
      form.elements.requestedDelivery.min = start ? start + "T00:00" : "";
      form.elements.requestedDelivery.max = end ? end + "T23:59" : "";
    }
    const quote = quoteFor(days);
    $("#estimate").textContent =
      !Number.isFinite(days) || days < 1
        ? "Choose dates to see your estimated total."
        : days > 30
          ? "Choose a rental of 30 days or fewer."
          : conflict
            ? "These dates overlap an approved reservation. Choose another range."
            : `${days} day${days === 1 ? "" : "s"} × ${money(item.price)} = ${money(days * item.price)} equipment · ${money(quote.total)} total · demo payment after approval`;
    $("#quote-breakdown").innerHTML =
      days > 0 && days <= 30 && !conflict
        ? `<details><summary>See price breakdown</summary>${priceBreakdown(
            quote,
            money,
          )}</details>`
        : "";
    form.elements.end.min = start || min;
  }
  form.addEventListener("input", estimate);
  form.addEventListener("change", estimate);
  estimate();
  wireForm("#booking-form", async (data) => {
    if (!user) {
      afterLogin = () => detail(id, data);
      auth();
      return;
    }
    const days = (Date.parse(data.end) - Date.parse(data.start)) / 86400000 + 1;
    try {
      await send("/api/bookings", {
        ...data,
        ...selectedOptions(),
        listingId: item.id,
        expectedTotal: quoteFor(days).total,
      });
    } catch (error) {
      if (error.status === 401) afterLogin = () => detail(id, data);
      throw error;
    }
    $("#modal").close();
    location.hash = "dashboard";
    toast("Request sent! Track the owner’s response in My rentals.");
  });
}
function bookingOptions(item, draft) {
  const policy = listingDelivery(item);
  const restricted =
    policy.weekdays.length > 0 ||
    policy.notice > 0 ||
    policy.from !== "00:00" ||
    policy.until !== "23:59";
  return `<fieldset><legend>Handoff and extras</legend>
    ${
      item.delivery_enabled
        ? `<label>Fulfillment<select name="fulfillment">
      <option value="pickup">Pickup · free</option>
      <option value="delivery" ${draft.fulfillment === "delivery" ? "selected" : ""}>Owner delivery · ${money(item.delivery_fee)}</option>
    </select></label><label id="booking-delivery-area" hidden>Delivery neighborhood or ZIP<select name="deliveryArea">
      <option value="">Choose a service area</option>
      ${item.delivery_areas
        .split(", ")
        .map(
          (area) =>
            `<option value="${escape(area)}" ${draft.deliveryArea === area ? "selected" : ""}>${escape(area)}</option>`,
        )
        .join("")}
    </select></label>
    <label id="booking-delivery-time" hidden>Requested drop-off (UTC)<input type="datetime-local" name="requestedDelivery" value="${escape(draft.requestedDelivery)}" data-required="${restricted}"></label>
    <p class="fine">Service days: ${policy.weekdays.length ? policy.weekdays.map((day) => weekdays[day]).join(", ") : "every day"} · ${policy.from} to ${policy.until} UTC · ${policy.notice} hours’ minimum notice.</p>
    <p class="fine">Delivery covers owner drop-off. Agree on the return arrangement in the rental record.</p>`
        : ""
    }
    <label class="checkbox-label"><input name="protection" type="checkbox" ${draft.protection ? "checked" : ""}>
      Demo protection option · ${money(demoProtectionFee)}</label>
    <p class="fine">Simulates a separate protection fee. No insurance, damage coverage, reimbursement, or claims are provided.</p>
  </fieldset>`;
}

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const listingDelivery = (item) =>
  item.delivery_policy
    ? JSON.parse(item.delivery_policy)
    : { weekdays: [], from: "00:00", until: "23:59", notice: 0 };

function deliverySettings(item) {
  const policy = listingDelivery(item);
  return `<fieldset><legend>Service hours in UTC</legend><p class="fine">Choose operating days. Leave all unchecked for daily delivery.</p>
    <div class="delivery-days">${weekdays
      .map(
        (day, index) => `<label class="checkbox-label">
    <input type="checkbox" name="serviceDay" value="${index}" ${policy.weekdays.includes(index) ? "checked" : ""}>${day}</label>`,
      )
      .join("")}</div>
    <div class="field-row"><label>Open (UTC)<input type="time" name="deliveryFrom" value="${policy.from}" required></label>
    <label>Close (UTC)<input type="time" name="deliveryUntil" value="${policy.until}" required></label>
    <label>Minimum notice (hours)<input type="number" name="deliveryNotice" min="0" max="168" value="${policy.notice}" required></label></div></fieldset>`;
}

function listItem(item = null) {
  if (!user) {
    afterLogin = () => listItem();
    auth();
    return;
  }
  const editing = !!item?.id;
  item = editing ? item : {};
  open(
    editing ? "MANAGE YOUR EQUIPMENT" : "SHARE WHAT YOU HAVE",
    `<h2>${editing ? "Make your listing work for you." : "Give your gear a second job."}</h2><p>${editing ? "Update details, photos, and when neighbors can rent." : "Add an item your neighbors can request to rent."}</p><form id="listing-form"><label>Item name<input name="title" maxlength="100" value="${escape(item.title || "")}" placeholder="e.g. Electric pressure washer" required></label><div class="field-row"><div><label for="listing-category">Category</label><select name="category" id="listing-category">${categories.map((c) => `<option ${c === item.category ? "selected" : ""}>${escape(c)}</option>`).join("")}</select></div><label>Daily price ($)<input name="price" type="number" min="1" max="10000" step="0.01" value="${item.price ? item.price / 100 : ""}" required></label></div><label>Neighborhood or ZIP<input name="area" maxlength="80" value="${escape(item.area || "")}" placeholder="Use an area, not your street address" required></label><label>Pickup ZIP for map (optional)<input name="pickup_zip" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" value="${escape(item.pickup_zip || "")}" placeholder="e.g. 93301"></label><small class="fine">Only the approximate ZIP area is shown on the map. Leave blank to keep the item out of distance search unless its area is recognizable.</small><label>Description & pickup details<textarea name="description" maxlength="2000" placeholder="What’s included, condition, transport needs, and pickup instructions" required>${escape(item.description || "")}</textarea></label><label>Equipment care and safety notes (optional)<textarea name="care_notes" maxlength="1000" placeholder="Setup, safe operation, cleanup or return instructions">${escape(item.care_notes)}</textarea></label><label>Equipment photo (optional)<input id="photo-file" type="file" accept="image/jpeg,image/png,image/webp"></label><small class="fine">JPEG, PNG, or WebP, up to 2 MB. Use a photo you own. Without a photo, a category illustration is displayed.</small><img id="photo-preview" class="photo-preview" src="${escape(artwork(item))}" alt="Listing photo preview"><label class="checkbox-label"><input type="checkbox" name="remove_photo"> Use category illustration instead of uploaded photo</label><fieldset><legend>Owner delivery</legend>
  <label class="checkbox-label"><input type="checkbox" name="delivery_enabled" ${item.delivery_enabled ? "checked" : ""}> Offer owner delivery</label>
  <div id="owner-delivery-fields"><label>Flat delivery fee ($)<input type="number" name="delivery_fee" min="0" max="1000" step="0.01" value="${item.delivery_enabled ? item.delivery_fee / 100 : ""}"></label>
  <label>Delivery neighborhoods or ZIP codes<input name="delivery_areas" maxlength="300" placeholder="Campus area, 12345" value="${escape(item.delivery_areas)}"></label>
  <small class="fine">Separate service areas with commas. Set a single fee for dropping off the equipment.</small>${deliverySettings(item)}</div></fieldset><fieldset><legend>Availability</legend><div class="field-row"><label>Available from<input name="available_from" type="date" value="${escape(item.available_from || "")}"></label><label>Available until<input name="available_until" type="date" value="${escape(item.available_until || "")}"></label></div><p class="fine">Leave dates blank for flexible availability. Bookings cannot overlap approved rentals. Shortening this window declines pending requests outside it; approved rentals must remain included.</p><label class="checkbox-label"><input name="paused" type="checkbox" ${item.paused ? "checked" : ""}> Pause new rental requests</label></fieldset><p class="form-error" role="alert"></p><button class="dark full" type="submit">${editing ? "Save changes" : "Publish listing"} →</button></form>`,
  );
  const deliveryToggle = $("#listing-form").elements.delivery_enabled;
  function deliveryControls() {
    const fields = $("#owner-delivery-fields");
    fields.hidden = !deliveryToggle.checked;
    fields.querySelectorAll("input").forEach((input) => {
      input.disabled = !deliveryToggle.checked;
    });
  }
  deliveryToggle.onchange = deliveryControls;
  deliveryControls();
  let photo = item.photo || "",
    readingPhoto = false;
  $("#photo-file").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (
      file.size > 2 * 1024 * 1024 ||
      !["image/jpeg", "image/png", "image/webp"].includes(file.type)
    ) {
      error(
        $("#listing-form"),
        "Choose a JPEG, PNG, or WebP photo up to 2 MB.",
      );
      e.target.value = "";
      return;
    }
    readingPhoto = true;
    try {
      photo = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error("Unable to read photo."));
        reader.readAsDataURL(file);
      });
      $("#photo-preview").src = photo;
      $("#listing-form").elements.remove_photo.checked = false;
      error($("#listing-form"), "");
    } catch (e) {
      error($("#listing-form"), e.message);
    } finally {
      readingPhoto = false;
    }
  };
  wireForm("#listing-form", async (data, form) => {
    if (readingPhoto) throw new Error("Please wait for your photo to load.");
    await send(
      "/api/listings" + (editing ? "/" + item.id : ""),
      {
        ...data,
        photo: form.elements.remove_photo.checked ? "" : photo,
        paused: form.elements.paused.checked,
        delivery_enabled: form.elements.delivery_enabled.checked,
        delivery_policy: {
          weekdays: new FormData(form).getAll("serviceDay").map(Number),
          from: data.deliveryFrom,
          until: data.deliveryUntil,
          notice: Number(data.deliveryNotice),
        },
      },
      editing ? "PATCH" : "POST",
    );
    $("#modal").close();
    if (editing) {
      location.hash = "dashboard";
      if (location.hash === "#dashboard") await dashboard();
    } else if (location.hash === "#dashboard") await dashboard();
    else {
      location.hash = "browse";
      await browse();
    }
    toast(
      editing
        ? "Listing updated. Existing rental totals are unchanged."
        : "Your equipment is listed and ready for requests.",
    );
  });
}
function requireSignIn(message) {
  if (user) return false;
  $("#main").innerHTML =
    `<section class="signed-out"><h1>Sign in to NeighborRent</h1><p>${message}</p>
    <button class="dark" id="dashboard-signin">Sign in →</button></section>`;
  $("#dashboard-signin").onclick = () => auth();
  return true;
}

function taskHref(id, task, caseId) {
  return `#rental/${id}/${task}${caseId ? "/" + caseId : ""}`;
}

function notificationList(items) {
  return `<ul class="updates-list">${items
    .map(
      (item) => `<li class="${item.read ? "" : "notice-unread"}">
    <a href="${taskHref(item.bookingId, item.task)}" data-notice="${escape(item.key)}"><strong>${escape(item.label)}</strong>
    <span>${escape(item.title)}${item.detail ? " · " + escape(appointmentTime(item.detail)) : ""}</span></a>
    ${!item.read ? '<span class="notice-badge">New</span>' : ""}
  </li>`,
    )
    .join("")}</ul>`;
}

async function inbox() {
  if (requireSignIn("Sign in to see your rental reminders.")) return;
  const items = await api("/api/notifications");
  if (location.hash !== "#notifications" || !user) return;
  $("#main").innerHTML = `<section class="dashboard"><h1>Notifications</h1>
    <p>In-app rental updates refresh while this page is open.</p>
    <p class="fine">Updates appear here only. Email and push delivery are unavailable.</p>
    <button class="outline" id="refresh-inbox">Refresh notifications</button>
    ${items.length ? notificationList(items) : '<p class="empty">You’re caught up.</p>'}</section>`;
  $("#refresh-inbox").onclick = () => inbox().catch((e) => toast(e.message));
}

async function supportPage() {
  if (requireSignIn("Sign in to view and manage cases for your rentals."))
    return;
  const cases = await api("/api/support");
  if (location.hash !== "#support" || !user) return;
  function caseList(title, entries) {
    return `<h2>${title}</h2>${
      entries.length
        ? `<ul class="updates-list">${entries
            .map(
              (issue) => `<li>
      <a href="${taskHref(issue.booking_id, "support", issue.id)}"><strong>${issueKinds[issue.kind]} · ${issueStatuses[issue.status]}</strong>
      <span>${escape(issue.title)} · Rental #${issue.booking_id} · Reported by ${issue.reporter} · ${recordedTime(issue.created_at)}</span></a></li>`,
            )
            .join("")}</ul>`
        : '<p class="empty">No cases here.</p>'
    }`;
  }
  $("#main").innerHTML =
    `<section class="dashboard"><h1>Dispute Resolution Center</h1>
    <p>Open a case to review evidence and history, discuss next steps, or accept a proposed resolution. To file a new case, open the rental record.</p>
    <a href="#dashboard">Go to My rentals</a>
    ${caseList(
      "Open cases",
      cases.filter((issue) => issue.status !== "resolved"),
    )}
    ${caseList(
      "Resolved cases",
      cases.filter((issue) => issue.status === "resolved"),
    )}</section>`;
}

function bookingCard(b, renting) {
  const appointments = ["pickup", "return"]
    .map((phase) => {
      const slot = b.schedule[phase];
      if (!slot.confirmed && !slot.proposal) return "";
      const label =
        phase === "pickup"
          ? b.pricing?.fulfillment === "delivery"
            ? "Delivery"
            : "Pickup"
          : "Return";
      return `<li>${label} · ${slot.confirmed ? appointmentTime(slot.confirmed.appointment_at) + " · Confirmed" : "Awaiting confirmation"}${slot.confirmed && slot.proposal ? " · Change proposed" : ""}</li>`;
    })
    .join("");
  const email = renting ? b.owner_email : b.renter_email;
  const upcoming = b.status === "approved" && b.stage !== "completed";
  return `<article class="request" id="booking-card-${b.id}"><div>
    <span class="status status-${b.status}">${rentalStage(b)}</span>
    ${b.openIssues ? `<span class="issue-count">${b.openIssues} open ${b.openIssues === 1 ? "issue" : "issues"}</span>` : ""}
    <h3>${escape(b.title)}</h3>
    <p>${escape(b.start)} → ${escape(b.end)} · <strong>${money(b.total)}</strong></p>
    <p>${renting ? "Owner: " + escape(b.owner) : "Renter: " + escape(b.renter)} · ${escape(b.area)}</p>
    ${b.delivery ? `<p class="fine">Delivery · ${escape(b.delivery.state.replaceAll("_", " "))}</p>` : ""}
    ${upcoming && appointments ? `<ul class="card-appointments">${appointments}</ul>` : ""}
    <blockquote>${escape(b.message)}</blockquote>
    ${email ? `<p>${renting ? "Owner" : "Renter"} contact: <a class="contact-link" href="mailto:${encodeURIComponent(email)}">${escape(email)}</a></p>` : ""}
    ${!renting && upcoming && b.pricing ? `<p class="fine">Expected owner proceeds · ${money(b.pricing.ownerProceeds)}</p>` : ""}
    </div><div class="request-actions"><button class="outline" data-rental="${b.id}">Rental record</button>
    ${upcoming ? `<a class="button outline" href="${taskHref(b.id, "coordination")}">Coordinate rental</a>` : ""}
    ${renting && b.stage === "completed" && !b.archived ? `<a class="button outline" href="#listing/${b.listing_id}" data-repeat>Rent again</a>` : ""}
    ${!renting && b.status === "pending" ? `<button class="dark" data-booking="${b.id}" data-status="approved">Approve</button><button class="outline" data-booking="${b.id}" data-status="declined">Decline</button>` : ""}
    ${
      renting &&
      b.stage === "reserved" &&
      ["pending", "approved"].includes(b.status)
        ? `<button class="outline" data-booking="${b.id}" data-status="cancelled">Cancel request</button>${b.openIssues ? '<small class="fine">Open cases stay active after cancellation.</small>' : ""}`
        : ""
    }
    </div></article>`;
}

function isHistory(b) {
  return (
    ["declined", "cancelled"].includes(b.status) ||
    b.stage === "completed" ||
    (b.stage === "reserved" && b.end < today() && !b.openIssues)
  );
}

function dashboardSection(bookings, label, renting) {
  const records = bookings.filter((b) => !isHistory(b));
  return `<h2>${label}</h2><div class="request-list">${records.length ? records.map((b) => bookingCard(b, renting)).join("") : '<div class="empty">No current requests.</div>'}</div>`;
}

async function dashboard() {
  if (requireSignIn("Sign in to manage your listings and rental requests."))
    return;
  const data = await api("/api/dashboard");
  if (location.hash !== "#dashboard" || !user) return;
  const renting = data.bookings.filter((b) => b.renter_id === user.id);
  const sharing = data.bookings.filter((b) => b.owner_id === user.id);
  const active = data.bookings.filter((b) => b.stage === "active").length;
  const expected = sharing
    .filter((b) => b.status === "approved" && !isHistory(b) && b.pricing)
    .reduce((sum, b) => sum + b.pricing.ownerProceeds, 0);
  const actions = data.notifications
    .filter((item) => item.priority < 3)
    .slice(0, 4);
  const overview = `<section class="rental-overview"><h2>Rental timeline</h2><div class="timeline-grid">${dashboardSummary(
    data.bookings,
  )
    .map(
      ([label, records]) =>
        `<details><summary><strong>${records.length}</strong> ${label}</summary>${
          records.length
            ? records
                .map(
                  (b) =>
                    `<button class="text" data-rental="${b.id}">${escape(b.title)} · ${escape(b.start)} to ${escape(b.end)}</button>`,
                )
                .join("")
            : "<p>None</p>"
        }</details>`,
    )
    .join("")}</div></section>`;
  const history = data.bookings.filter(isHistory);
  $("#main").innerHTML = `<section class="dashboard">
    <div class="results-heading"><h1>Hi, ${escape(user.name.split(" ")[0])}.</h1><button class="outline" id="refresh-dashboard">Refresh rentals</button></div>
    ${
      user.email === "renter@example.com" || user.email === "owner@example.com"
        ? `<p class="fine">
      Signed in as the demo ${user.email.startsWith("renter") ? "renter" : "owner"}. Open a rental record for payments, handoffs, and disputes.</p>`
        : ""
    }
    <section class="rental-overview"><h2>Next actions</h2>
      ${actions.length ? notificationList(actions) : "<p>No action needed right now.</p>"}
      <div class="dashboard-links"><a href="#notifications">View notifications</a><a href="#support">View support cases</a><a href="#finances">Transactions and earnings</a><a href="#saved">Saved equipment</a><a href="#demand">Owner opportunities</a>${isAdmin ? "" : `<a href="#profile/${user.id}">My profile</a>`}</div>
    </section>
    <div class="dashboard-stats"><div><strong>${data.listings.length}</strong><span>Your listings</span></div>
      <div><strong>${active}</strong><span>Active rentals</span></div>
      <div><strong>${money(expected)}</strong><span>Expected owner proceeds · demo</span></div></div>
    ${overview}
    ${dashboardSection(renting, "Your rental requests", true)}
    ${dashboardSection(sharing, "Requests for your equipment", false)}
    <div class="results-heading"><h2>Your listings</h2><button class="outline" id="dashboard-list">+ List an item</button></div>
    <div class="grid">${data.listings.length ? data.listings.map(card).join("") : '<div class="empty">Have equipment to share? Add your first listing.</div>'}</div>
    <h2>Rental history</h2><div class="request-list">${history.length ? history.map((b) => bookingCard(b, b.renter_id === user.id)).join("") : '<div class="empty">No past rentals yet.</div>'}</div>
  </section>`;
  $("#refresh-dashboard").onclick = () =>
    dashboard().catch((e) => toast(e.message));
  $("#dashboard-list").onclick = listItem;
  document.querySelectorAll("[data-item]").forEach((button) => {
    button.onclick = () => {
      detailReturn = "#dashboard";
      location.hash = "listing/" + button.dataset.item;
    };
  });
  document.querySelectorAll("[data-repeat]").forEach((link) => {
    link.onclick = () => {
      detailReturn = "#dashboard";
      repeatDraft = { id: link.hash.slice(9) };
    };
  });
  document.querySelectorAll("[data-rental]").forEach((button) => {
    button.onclick = () =>
      openRental(button.dataset.rental, null, null, "#dashboard").catch((e) =>
        toast(e.message),
      );
  });
  document.querySelectorAll("[data-booking]").forEach((button) => {
    button.onclick = async () => {
      button.disabled = true;
      try {
        await send(
          "/api/bookings/" + button.dataset.booking,
          { status: button.dataset.status },
          "PATCH",
        );
        await dashboard();
        toast("Request updated.");
      } catch (e) {
        toast(e.message);
        button.disabled = false;
      }
    };
  });
}

function rentalRoute() {
  return /^#rental\/(\d+)\/(overview|coordination|payment|pickup|return|support)(?:\/(\d+))?$/.exec(
    location.hash,
  );
}

function openRental(id, task, caseId, hash) {
  const selectedUser = user;
  return rentalRecord(id, {
    api,
    send,
    open,
    escape,
    money,
    today,
    wireForm,
    toast,
    task,
    caseId,
    current: () => location.hash === hash && user === selectedUser,
    refresh: () =>
      location.hash === "#dashboard" ? dashboard() : Promise.resolve(),
  });
}

async function financesPage() {
  if (requireSignIn("Sign in to view your transactions.")) return;
  const data = await api("/api/finances");
  if (location.hash !== "#finances" || !user) return;
  $("#main").innerHTML = financialPage(data, { escape, money, taskHref });
  wireForecast(data, $("#main"), money);
}

async function showInsights(hash, area = "") {
  if (requireSignIn("Sign in to open this dashboard.")) return;
  const endpoint = {
    "#demand": "/api/demand",
    "#saved": "/api/saved",
    "#intelligence": "/api/admin/intelligence",
    "#analyzer": "/api/finances",
  }[hash];
  const [data, areas] = await Promise.all([
    api(
      hash === "#demand"
        ? endpoint + "?" + new URLSearchParams({ area })
        : endpoint,
    ),
    hash === "#demand" ? api("/api/demand/areas") : [],
  ]);
  if (location.hash !== hash || !user) return;
  const root = $("#main");
  if (hash === "#demand") {
    root.innerHTML = demandPage(data, areas, area, escape);
    $("#demand-area").onchange = (event) =>
      showInsights(hash, event.target.value).catch((e) => toast(e.message));
  }
  if (hash === "#intelligence") {
    root.innerHTML = intelligencePage(data, { escape, money });
    wireDeliveryEstimate(data, root, money);
  }
  if (hash === "#analyzer") {
    root.innerHTML = analyzer(data, escape, money);
    wireAnalyzer(data, root, money);
  }
  if (hash === "#saved") {
    root.innerHTML = `<section class="dashboard"><h1>Saved equipment</h1><p>Your private shortlist.</p>
    ${
      data.length
        ? `<ul class="updates-list">${data
            .map(
              (item) => `<li>
      <div>${
        item.archived
          ? escape(item.title) + " · Removed by owner"
          : `<a href="#listing/${item.id}" data-shortlisted>
        <strong>${escape(item.title)}</strong><span>${escape(item.area)} · ${money(item.price)} per day${item.paused ? " · Paused" : ""}</span></a>`
      }</div>
      <button type="button" class="outline" data-unsave="${item.id}">Remove</button></li>`,
            )
            .join("")}</ul>`
        : '<p class="empty">Save a listing while browsing to compare it later.</p>'
    }
    <a href="#browse">Browse equipment</a></section>`;
    root.querySelectorAll("[data-shortlisted]").forEach((link) => {
      link.onclick = () => {
        detailReturn = "#saved";
      };
    });
    root.querySelectorAll("[data-unsave]").forEach((button) => {
      button.onclick = async () => {
        try {
          await send(
            "/api/saved/" + button.dataset.unsave,
            { saved: false },
            "PATCH",
          );
          await showInsights(hash);
        } catch (error) {
          toast(error.message);
        }
      };
    });
  }
}

async function showProfile(id) {
  const profile = await api("/api/profiles/" + id);
  if (location.hash !== "#profile/" + id) return;
  const own = user?.id === profile.id;
  $("#main").innerHTML = profilePage(profile, own, user?.id, escape);
  if (own)
    wireForm("#profile-form", async (data) => {
      await send("/api/profile", data, "PATCH");
      await showProfile(id);
      toast("Profile updated.");
    });
  $("#main")
    .querySelectorAll("[data-review-report]")
    .forEach((form) => {
      wireForm("#" + form.id, async (data) => {
        await send(`/api/reviews/${form.dataset.reviewReport}/report`, data);
        const message = document.createElement("p");
        message.textContent = "Report submitted for staff review.";
        form.closest("details").replaceWith(message);
      });
    });
}

async function showStaff(caseId) {
  if (requireSignIn("Sign in with your authorized staff account.")) return;
  const hash = caseId ? "#staff-case/" + caseId : "#staff";
  const endpoint = caseId
    ? "/api/admin/cases/" + caseId
    : "/api/admin/overview";
  const data = await api(endpoint);
  if (location.hash !== hash || !user) return;
  $("#main").innerHTML = caseId
    ? staffCasePage(data, escape)
    : staffPage(data, { escape, money });
  if ($("#case-triage"))
    wireForm("#case-triage", async (body) => {
      await send(
        endpoint + "/triage",
        { ...body, deadline: body.deadline ? body.deadline + "Z" : "" },
        "PATCH",
      );
      await showStaff(caseId);
      toast("Case assignment updated.");
    });
  if ($("#claim-case"))
    $("#claim-case").onclick = async () => {
      try {
        const result = await send("/api/admin/claim", {});
        location.hash = "staff-case/" + result.id;
      } catch (error) {
        toast(error.message);
      }
    };
  if ($("#create-staff"))
    wireForm("#create-staff", async (body) => {
      await send("/api/admin/staff", body);
      await showStaff();
      toast("Staff account created.");
    });
  $("#main")
    .querySelectorAll("[data-staff-account]")
    .forEach((form) => {
      wireForm("#" + form.id, async (body) => {
        await send(
          "/api/admin/staff/" + form.dataset.staffAccount,
          { ...body, active: form.elements.active.checked },
          "PATCH",
        );
        await showStaff();
        toast("Staff access updated.");
      });
    });
  $("#main")
    .querySelectorAll("[data-refund],[data-reconcile],[data-transfer]")
    .forEach((button) => {
      button.onclick = async () => {
        button.disabled = true;
        const resultSlot = button.parentElement.querySelector(
          "[data-provider-result]",
        );
        try {
          if (button.dataset.transfer) {
            await send(
              "/api/admin/payments/" + button.dataset.transfer + "/transfer",
              {},
            );
            resultSlot.textContent =
              "Test transfer submitted. Awaiting signed provider confirmation.";
          } else if (button.dataset.refund) {
            await send(
              "/api/admin/payments/" + button.dataset.refund + "/refund",
              {},
            );
            resultSlot.textContent =
              "Refund submitted. Awaiting signed provider confirmation.";
          } else {
            const result = await api(
              "/api/admin/payments/" + button.dataset.reconcile + "/reconcile",
            );
            resultSlot.textContent =
              (result.matches ? "Matched" : "Needs review") +
              " · Local " +
              result.local +
              " · Stripe " +
              result.provider;
          }
        } catch (error) {
          resultSlot.textContent = error.message;
        } finally {
          button.disabled = false;
        }
      };
    });
  if (caseId)
    wireForm("#staff-case-form", async (body) => {
      await send(endpoint, body);
      await showStaff(caseId);
      toast("Staff update saved.");
    });
  $("#main")
    .querySelectorAll("[data-review-moderate]")
    .forEach((form) => {
      wireForm("#" + form.id, async (body) => {
        await send(
          "/api/admin/review-reports/" + form.dataset.reviewModerate,
          body,
        );
        await showStaff();
        toast("Review decision saved.");
      });
    });
}

function listingRoute() {
  const hash = /^#listing\/(\d+)$/.exec(location.hash);
  const path =
    !location.hash && /^\/listings\/(\d+)\/?$/.exec(location.pathname);
  return hash?.[1] || path?.[1];
}
async function route() {
  const id = listingRoute(),
    rental = rentalRoute(),
    hash = location.hash;
  const current =
    hash.startsWith("#staff") || hash === "#intelligence"
      ? "#staff"
      : ["#notifications", "#support"].includes(hash)
        ? hash
        : [
              "#dashboard",
              "#finances",
              "#saved",
              "#demand",
              "#analyzer",
            ].includes(hash) || rental
          ? "#dashboard"
          : "#browse";
  document.querySelectorAll("header nav a").forEach((link) => {
    if (link.hash === current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  try {
    if (!id && !rental && $("#modal").open) $("#modal").close();
    if (rental) {
      if (requireSignIn("Sign in to open this rental record.")) return;
      if (!$("#main").firstElementChild)
        $("#main").innerHTML =
          '<section class="dashboard"><h1>My rentals</h1><a href="#dashboard">Back to My rentals</a></section>';
      await openRental(rental[1], rental[2], rental[3], hash);
    } else if (hash === "#finances") await financesPage();
    else if (["#demand", "#saved", "#intelligence", "#analyzer"].includes(hash))
      await showInsights(hash);
    else if (/^#profile\/\d+$/.test(hash)) await showProfile(hash.slice(9));
    else if (hash === "#staff") await showStaff();
    else if (/^#staff-case\/\d+$/.test(hash)) await showStaff(hash.slice(12));
    else if (hash === "#notifications") await inbox();
    else if (hash === "#support") await supportPage();
    else if (hash === "#dashboard") await dashboard();
    else if (id) {
      if (!$("#results") && !$(".dashboard")) void browse();
      const draft = repeatDraft?.id === id ? { repeat: true } : {};
      repeatDraft = null;
      await detail(id, draft);
    } else if (
      !location.hash ||
      location.hash === "#browse" ||
      location.hash === "#equipment"
    ) {
      await browse();
      if (location.hash === "#equipment") $("#equipment").scrollIntoView();
    } else {
      location.hash = "browse";
    }
  } catch (e) {
    if (
      location.hash !== hash ||
      (e.status === 401 && !user && $("#auth-form"))
    )
      return;
    $("#main").innerHTML =
      `<div class="empty"><h2>We couldn’t load this page.</h2><p>${escape(e.message)}</p><button class="outline" id="retry">Try again</button></div>`;
    $("#retry").onclick = route;
  }
}
$("#modal").addEventListener("close", () => {
  if ($("#modal").open) return;
  if ($("#auth-form")) afterLogin = null;
  if (
    !$("#modal").open &&
    rentalRoute() &&
    $("#modal-content [data-refresh-record]")
  ) {
    location.hash = recordReturn;
  } else if (!$("#modal").open && listingRoute()) {
    if (detailReturn === "#saved") location.hash = "saved";
    else history.replaceState(null, "", "/" + detailReturn);
  }
});
$(".close").onclick = () => $("#modal").close();
$("#modal").addEventListener("click", (e) => {
  if (e.target === $("#modal")) {
    const r = $("#modal").getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      $("#modal").close();
  }
});
$("#list-button").onclick = listItem;
$("#calculator-button").onclick = () =>
  calculator({ open, money, commissionBps });
$("#account-button").onclick = async () => {
  if (!user) {
    auth();
    return;
  }
  try {
    await send("/api/logout", {});
    user = null;
    isAdmin = false;
    staffRole = null;
    account();
    await route();
    toast("Signed out.");
  } catch (e) {
    toast(e.message);
  }
};
document.addEventListener("click", (event) => {
  const link = event.target.closest('a[href^="#rental/"]');
  if (!link) return;
  if (
    ["#dashboard", "#notifications", "#support", "#finances"].includes(
      location.hash,
    )
  )
    recordReturn = location.hash;
  if (link.dataset.notice && user)
    send("/api/notifications/read", { key: link.dataset.notice }).catch(
      () => {},
    );
});
setInterval(() => {
  if (user && location.hash === "#notifications" && !document.hidden)
    inbox().catch(() => {});
}, 30000);
$(".skip-link").onclick = (event) => {
  event.preventDefault();
  $("#main").focus();
};
window.addEventListener("hashchange", route);
async function initialize() {
  $("#account-button").disabled = true;
  $("#list-button").disabled = true;
  $("#main").innerHTML =
    '<p class="empty" role="status">Loading NeighborRent…</p>';
  try {
    const [data, directory] = await Promise.all([api("/api/me"), api("/us-locations.json")]);
    locationSearch = createLocationSearch(directory, []);
    user = data.user;
    staffRole = data.staffRole;
    isAdmin = Boolean(staffRole || data.isAdmin);
    demoAvailable = Boolean(data.demoAvailable);
    categories = data.categories;
    equipment = data.equipment;
    commissionBps = data.commissionBps;
    account();
    $("#account-button").disabled = false;
    $("#list-button").disabled = false;
    await route();
  } catch (e) {
    $("#main").innerHTML =
      '<section class="empty"><h1>Unable to connect</h1><p>Check your connection and try again.</p><button type="button" class="outline" id="retry-startup">Try again</button></section>';
    $("#retry-startup").onclick = initialize;
  }
}
void initialize();
