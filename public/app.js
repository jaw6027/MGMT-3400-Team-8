import { rentalPricing } from "./pricing.js";
import {
  calculator,
  dashboardSummary,
  priceBreakdown,
  rentalRecord,
  rentalStage,
} from "./rental-ui.js";

const $ = (s) => document.querySelector(s);
let user = null,
  categories = [],
  commissionBps = 0,
  listings = [],
  mode = "login",
  afterLogin = null,
  detailReturn = "#browse";
const projects = [
  [
    "Refresh a patio or deck",
    "Cleaning",
    "pressure washer",
    "Check hose length, nozzles and an outdoor water connection.",
  ],
  [
    "Hang shelves or build furniture",
    "Tools & DIY",
    "drill",
    "Check which bits and batteries the owner includes.",
  ],
  [
    "Move furniture or boxes",
    "Moving",
    "dolly",
    "Check load limits, stairs and whether straps are included.",
  ],
  [
    "Host a gathering",
    "Parties & events",
    "",
    "Check table dimensions and how the equipment will fit in your vehicle.",
  ],
  [
    "Tidy a yard",
    "Lawn & garden",
    "",
    "Ask about charging, fuel or collection bags before pickup.",
  ],
  [
    "Camp for the weekend",
    "Outdoor adventure",
    "",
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
  const res = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const data = await res.json();
  if (!res.ok)
    throw new Error(data.error || "Could not complete your request.");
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
}
function auth(register = false) {
  mode = register ? "register" : "login";
  open(
    "YOUR NEIGHBORHOOD, CONNECTED",
    `<h2>${register ? "Make yourself at home." : "Welcome back."}</h2><p>One account to rent equipment and share your own.</p><form id="auth-form">${register ? '<label>Your name<input name="name" autocomplete="name" maxlength="80" required></label>' : ""}<label>Email<input name="email" type="email" autocomplete="email" required></label><label>Password<input name="password" type="password" minlength="10" maxlength="128" autocomplete="${register ? "new-password" : "current-password"}" required></label><p class="form-error" role="alert"></p><button class="dark full" type="submit">${register ? "Create account" : "Sign in"} →</button></form><p class="switch">${register ? "Already have an account?" : "New around here?"} <button class="text" id="switch-auth">${register ? "Sign in" : "Create an account"}</button></p>${register ? "" : '<div class="demo-box"><strong>Try the class demo</strong><p>Shared demo accounts. Use sample information only.</p><button class="outline" id="demo-renter">Try as renter</button> <button class="outline" id="demo-owner">Try as owner</button></div>'}`,
  );
  wireForm("#auth-form", async (data) => {
    const result = await send("/api/auth/" + mode, data);
    user = result.user;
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
  if (!register)
    for (const role of ["renter", "owner"])
      $("#demo-" + role).onclick = () => {
        const f = $("#auth-form");
        f.elements.email.value = role + "@example.com";
        f.elements.password.value = "DemoRental3400!";
        f.requestSubmit();
      };
}
const artwork = (item) =>
  item.photo || `/images/${Math.max(0, categories.indexOf(item.category))}.svg`;
const availability = (item) =>
  item.overdue
    ? "Awaiting an overdue return"
    : item.paused
      ? "Paused · not accepting requests"
      : `${item.available_from ? "From " + item.available_from : "Flexible start"}${item.available_until ? " · through " + item.available_until : " · no end date set"}`;
function card(item) {
  return `<button class="item-card" data-item="${item.id}"><div class="item-art art-${categories.indexOf(item.category)}"><img class="equipment-photo" src="${escape(artwork(item))}" alt="${escape(item.title)}" loading="lazy"><span class="art-label">${escape(item.category)}</span>${item.demo || !item.photo ? `<span class="sample">${item.demo ? "SAMPLE LISTING" : "CATEGORY"}${!item.photo ? " · ILLUSTRATION" : ""}</span>` : ""}${item.paused ? '<span class="sample">PAUSED</span>' : ""}</div><div class="item-info"><div class="location">⌖ ${escape(item.area)}</div><h3>${escape(item.title)}</h3><div class="card-bottom"><span><strong>${money(item.price)}</strong><small> / day</small></span><span class="round-arrow">→</span></div></div></button>`;
}
async function browse() {
  $("#main").innerHTML =
    `<section class="hero"><div><div class="eyebrow"><span class="tiny-dot"></span> BIG IDEAS. NEARBY EQUIPMENT.</div><h1>Own the moment.<br><em>Rent the gear.</em></h1><p>The tools for your next project are closer than you think.<br>Rent from people nearby, or put your own equipment to work.</p><a class="dark button" href="#equipment">Find your next rental <span>→</span></a><div class="hero-notes"><span>↔ Rent from neighbors</span><span>✧ Make more with less</span></div></div><div class="hero-art"><span class="orbit orbit-one"></span><span class="orbit orbit-two"></span><div class="floating-note note-top">A weekend project?<br><strong>We’ve got the gear.</strong></div><img class="hero-equipment" src="/images/2.svg" alt="Illustration of a cordless drill"><div class="floating-note note-bottom"><span class="green-circle">→</span><div>Good gear. Better neighbors.<br><strong>Your next idea starts here.</strong></div></div><span class="hero-stamp">BORROW LOCAL<br>DO SOMETHING GREAT</span></div></section><section class="catalog" id="equipment"><div class="section-heading"><div class="eyebrow">LESS CLUTTER. MORE POSSIBILITY.</div><h2>What’s on your to-do list?</h2><p>Find the right equipment for a day, a weekend, or your next big idea.</p></div><section class="project-finder"><div><h3>Find equipment for a project</h3><p id="project-tip" aria-live="polite">Choose a project to narrow the catalog.</p></div><div><label for="project-select">Project</label><select id="project-select"><option value="">All projects</option>${projects.map(([name], index) => `<option value="${index}">${name}</option>`).join("")}</select></div></section><form id="search-form" class="search"><label class="search-query">Search equipment<input name="q" placeholder="Pressure washer, drill, party tables…"></label><label>Neighborhood / ZIP<input name="area" placeholder="Any area"></label><button class="dark" type="submit">Search →</button></form><div class="categories"><button class="chip active" data-category="">All equipment</button>${categories.map((c) => `<button class="chip" data-category="${escape(c)}">${icons[c]} ${escape(c)}</button>`).join("")}</div><form id="filters" class="filters"><label>Sort by<select name="sort"><option value="newest">Newest first</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option></select></label><label>Max $ / day<input type="number" name="max" min="0" placeholder="Any price"></label><label>Pickup date<input name="start" type="date" min="${today()}"></label><label>Return date<input name="end" type="date" min="${today()}"></label><button class="outline" type="submit">Apply filters</button><button class="text" type="reset">Reset</button></form><div class="results-heading"><h3>Explore equipment</h3><span id="result-count"></span></div><p id="search-error" class="form-error" role="alert"></p><div class="grid" id="results" aria-live="polite">Loading equipment…</div></section><section class="share-banner"><span class="share-icon">→</span><div><div class="eyebrow">THAT TOOL SITTING IN YOUR GARAGE?</div><h2>Let it get back to work.</h2><p>List your equipment and connect with people who need it.</p></div><button class="dark" id="share-button">List your first item →</button></section>`;
  let category = "",
    searchVersion = 0;
  const searchForm = $("#search-form");
  const projectSelect = $("#project-select");
  async function search() {
    const version = ++searchVersion;
    const params = new URLSearchParams({
      ...Object.fromEntries(new FormData($("#search-form"))),
      ...Object.fromEntries(new FormData($("#filters"))),
      category,
    });
    try {
      const data = await api("/api/listings?" + params);
      if (version !== searchVersion || !searchForm.isConnected) return;
      listings = data;
      $("#search-error").textContent = "";
      $("#result-count").textContent =
        `${listings.length} item${listings.length === 1 ? "" : "s"} to explore`;
      $("#results").innerHTML = listings.length
        ? listings.map(card).join("")
        : '<div class="empty"><h3>No equipment found.</h3><p>Try another neighborhood, category, or date range.</p></div>';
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
  await search();
}
async function detail(id, draft = {}) {
  const item = await api("/api/listings/" + id);
  if (String(id) !== listingRoute()) return;
  const owner = user?.id === item.owner_id;
  const min = item.available_from > today() ? item.available_from : today();
  open(
    item.category,
    `<div class="detail-art"><img class="equipment-photo" src="${escape(artwork(item))}" alt="${escape(item.title)}">${item.demo ? "<small>Sample listing · illustration · class demo</small>" : ""}</div><h2>${escape(item.title)}</h2><p>⌖ ${escape(item.area)} · Listed by ${escape(item.owner)}</p><p class="description">${escape(item.description)}</p><div class="detail-price"><strong>${money(item.price)}</strong> / day <small>Pickup arranged with owner</small></div><section class="availability-box"><h3>Availability</h3><p>${escape(availability(item))}</p>${item.reserved.length ? `<p>Reserved dates (inclusive):</p><ul>${item.reserved.map((r) => `<li>${escape(r.start)} → ${escape(r.end)}</li>`).join("")}</ul>` : "<p>No upcoming approved reservations.</p>"}<small>Requests require owner approval. Dates are checked again when you submit.</small></section><div class="rental-guide"><strong>A clear handoff, every time</strong><p>Confirm pickup and included accessories with the owner after approval. Photograph the condition together and agree on a return time. After approval, record a demo payment and complete the shared pickup and return checklists. The demo offers no coverage.</p></div><button class="text" id="copy-listing">Copy listing link</button><div id="share-address" hidden><label>Public listing link<input type="url" id="listing-url" readonly></label></div>
  ${owner ? `<div class="owner-tools"><button class="dark" id="edit-listing">Edit listing</button><button class="outline" id="remove-listing">Remove listing</button><a class="button outline" href="#dashboard" id="manage-requests">Manage requests</a></div><p class="fine">Pausing stops new requests. Approved reservations remain in place.</p>` : item.paused || item.overdue || (item.available_until && item.available_until < today()) ? '<div class="empty">This equipment is not accepting requests right now.</div>' : `<form id="booking-form"><div class="field-row"><label>Pickup date<input name="start" type="date" min="${min}" ${item.available_until ? `max="${item.available_until}"` : ""} value="${escape(draft.start || "")}" required></label><label>Return date<input name="end" type="date" min="${min}" ${item.available_until ? `max="${item.available_until}"` : ""} value="${escape(draft.end || "")}" required></label></div><label>Message to owner<textarea name="message" maxlength="1000" placeholder="What are you working on? When can you pick up?" required>${escape(draft.message || "")}</textarea></label><p id="estimate" aria-live="polite">Choose dates to see your estimated total.</p><div id="quote-breakdown"></div><p class="form-error" role="alert"></p><button class="dark full" type="submit">${user ? "Request to rent" : "Sign in to request"} →</button><small class="fine">Up to 30 days. Both pickup and return days are charged. The owner must approve before demo payment is available. Your requested total is saved even if the daily price later changes.</small></form>`}`,
  );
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
  const form = $("#booking-form");
  if (!form) return;
  function estimate() {
    const start = form.elements.start.value,
      end = form.elements.end.value;
    const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
    const conflict = item.reserved.some(
      (r) => start <= r.end && end >= r.start,
    );
    $("#estimate").textContent =
      !Number.isFinite(days) || days < 1
        ? "Choose dates to see your estimated total."
        : days > 30
          ? "Choose a rental of 30 days or fewer."
          : conflict
            ? "These dates overlap an approved reservation. Choose another range."
            : `${days} day${days === 1 ? "" : "s"} × ${money(item.price)} = ${money(days * item.price)} · demo payment after approval`;
    $("#quote-breakdown").innerHTML =
      days > 0 && days <= 30 && !conflict
        ? `<details><summary>See price breakdown</summary>${priceBreakdown(
            rentalPricing({
              equipment: days * item.price,
              commissionBps,
            }),
            money,
          )}</details>`
        : "";
    form.elements.end.min = start || min;
  }
  for (const n of ["start", "end"]) form.elements[n].oninput = estimate;
  estimate();
  wireForm("#booking-form", async (data) => {
    if (!user) {
      afterLogin = () => detail(id, data);
      auth();
      return;
    }
    await send("/api/bookings", { ...data, listingId: item.id });
    $("#modal").close();
    location.hash = "dashboard";
    toast("Request sent! Track the owner’s response in My rentals.");
  });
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
    `<h2>${editing ? "Make your listing work for you." : "Give your gear a second job."}</h2><p>${editing ? "Update details, photos, and when neighbors can rent." : "Add an item your neighbors can request to rent."}</p><form id="listing-form"><label>Item name<input name="title" maxlength="100" value="${escape(item.title || "")}" placeholder="e.g. Electric pressure washer" required></label><div class="field-row"><label>Category<select name="category">${categories.map((c) => `<option ${c === item.category ? "selected" : ""}>${escape(c)}</option>`).join("")}</select></label><label>Daily price ($)<input name="price" type="number" min="1" max="10000" step="0.01" value="${item.price ? item.price / 100 : ""}" required></label></div><label>Neighborhood or ZIP<input name="area" maxlength="80" value="${escape(item.area || "")}" placeholder="Use an area, not your street address" required></label><label>Description & pickup details<textarea name="description" maxlength="2000" placeholder="What’s included, condition, transport needs, and pickup instructions" required>${escape(item.description || "")}</textarea></label><label>Equipment photo (optional)<input id="photo-file" type="file" accept="image/jpeg,image/png,image/webp"></label><small class="fine">JPEG, PNG, or WebP, up to 2 MB. Use a photo you own. Without a photo, a category illustration is displayed.</small><img id="photo-preview" class="photo-preview" src="${escape(artwork(item))}" alt="Listing photo preview"><label class="checkbox-label"><input type="checkbox" name="remove_photo"> Use category illustration instead of uploaded photo</label><fieldset><legend>Availability</legend><div class="field-row"><label>Available from<input name="available_from" type="date" value="${escape(item.available_from || "")}"></label><label>Available until<input name="available_until" type="date" value="${escape(item.available_until || "")}"></label></div><p class="fine">Leave dates blank for flexible availability. Bookings cannot overlap approved rentals. Shortening this window declines pending requests outside it; approved rentals must remain included.</p><label class="checkbox-label"><input name="paused" type="checkbox" ${item.paused ? "checked" : ""}> Pause new rental requests</label></fieldset><p class="form-error" role="alert"></p><button class="dark full" type="submit">${editing ? "Save changes" : "Publish listing"} →</button></form>`,
  );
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
async function dashboard() {
  if (!user) {
    $("#main").innerHTML =
      '<section class="signed-out"><div class="eyebrow">YOUR NEXT PROJECT STARTS HERE</div><h1>Rent. Share. Repeat.</h1><p>Sign in to manage your listings and rental requests.</p><button class="dark" id="dashboard-signin">Sign in →</button></section>';
    $("#dashboard-signin").onclick = () => auth();
    return;
  }
  const data = await api("/api/dashboard");
  if (location.hash !== "#dashboard" || !user) return;
  const groups = dashboardSummary(data.bookings);
  const listed = (records) =>
    records.length
      ? records
          .map(
            ({ id, title, start, end }) =>
              `<button class="text" data-rental="${id}">${escape(title)} · ${escape(start)} to ${escape(end)}</button>`,
          )
          .join("")
      : "<p>None</p>";
  const overview = `<section class="rental-overview"><h2>Rental timeline</h2><div class="timeline-grid">${groups
    .map(
      ([label, records]) =>
        `<details><summary><strong>${records.length}</strong> ${label}</summary>${listed(records)}</details>`,
    )
    .join("")}</div></section>`;
  $("#main").innerHTML =
    `<section class="dashboard"><div class="eyebrow">YOUR NEIGHBORRENT</div><h1>Hi, ${escape(user.name.split(" ")[0])}.</h1><p>Keep your projects and your equipment moving.</p><div class="dashboard-stats"><div><strong>${data.listings.length}</strong><span>Your listings</span></div><div><strong>${data.bookings.filter((b) => b.renter_id === user.id).length}</strong><span>Rental requests sent</span></div><div><strong>${data.bookings.filter((b) => b.owner_id === user.id && b.status === "pending").length}</strong><span>Requests to review</span></div></div>${overview}${[
      "Renting",
      "Sharing",
    ]
      .map((side) => {
        const records = data.bookings.filter((b) =>
          side === "Renting" ? b.renter_id === user.id : b.owner_id === user.id,
        );
        return `<h2>${side === "Renting" ? "Your rental requests" : "Requests for your equipment"}</h2>${side === "Sharing" ? '<p class="fine">Approving a request blocks those dates and declines overlapping pending requests. Contact details are shared after approval to arrange pickup.</p>' : ""}<div class="request-list">${records.length ? records.map((b) => `<article class="request"><div><span class="status status-${b.status}">${rentalStage(b)}</span>${b.openIssues ? `<span class="issue-count">${b.openIssues} open ${b.openIssues === 1 ? "issue" : "issues"}</span>` : ""}<h3>${escape(b.title)}</h3><p>${escape(b.start)} → ${escape(b.end)} · <strong>${money(b.total)}</strong></p><p>${side === "Renting" ? "Owner: " + escape(b.owner) : "Renter: " + escape(b.renter)} · ${escape(b.area)}</p><blockquote>${escape(b.message)}</blockquote>${b.status === "approved" ? `<p>Arrange pickup: <a class="contact-link" href="mailto:${encodeURIComponent(side === "Renting" ? b.owner_email : b.renter_email)}">${escape(side === "Renting" ? b.owner_email : b.renter_email)}</a></p>` : ""}</div><div class="request-actions"><button class="outline" data-rental="${b.id}">Rental record</button>${side === "Sharing" && b.status === "pending" ? `<button class="dark" data-booking="${b.id}" data-status="approved">Approve</button><button class="outline" data-booking="${b.id}" data-status="declined">Decline</button>` : ""}${side === "Renting" && b.stage === "reserved" && b.start >= today() && ["pending", "approved"].includes(b.status) ? `<button class="outline" data-booking="${b.id}" data-status="cancelled">Cancel request</button>` : ""}</div></article>`).join("") : '<div class="empty">No requests here yet.</div>'}</div>`;
      })
      .join(
        "",
      )}<div class="results-heading"><h2>Your listings</h2><button class="outline" id="dashboard-list">+ List an item</button></div><div class="grid">${data.listings.length ? data.listings.map(card).join("") : '<div class="empty">Have equipment to share? Add your first listing.</div>'}</div></section>`;
  $("#dashboard-list").onclick = listItem;
  listings = data.listings;
  document.querySelectorAll("[data-item]").forEach(
    (b) =>
      (b.onclick = () => {
        detailReturn = $(".dashboard") ? "#dashboard" : "#browse";
        location.hash = "listing/" + b.dataset.item;
      }),
  );
  document.querySelectorAll("[data-rental]").forEach((button) => {
    button.onclick = () =>
      rentalRecord(button.dataset.rental, {
        api,
        send,
        open,
        escape,
        money,
        today,
        wireForm,
        toast,
        refresh: dashboard,
      }).catch((e) => toast(e.message));
  });
  document.querySelectorAll("[data-booking]").forEach(
    (b) =>
      (b.onclick = async () => {
        b.disabled = true;
        try {
          await send(
            "/api/bookings/" + b.dataset.booking,
            { status: b.dataset.status },
            "PATCH",
          );
          await dashboard();
          toast("Request updated.");
        } catch (e) {
          toast(e.message);
          b.disabled = false;
        }
      }),
  );
}
function listingRoute() {
  const hash = /^#listing\/(\d+)$/.exec(location.hash);
  const path =
    !location.hash && /^\/listings\/(\d+)\/?$/.exec(location.pathname);
  return hash?.[1] || path?.[1];
}
async function route() {
  const id = listingRoute();
  try {
    if (!id && $("#modal").open) $("#modal").close();
    if (location.hash === "#dashboard") await dashboard();
    else if (id) {
      if (!$("#results") && !$(".dashboard")) void browse();
      await detail(id);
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
    $("#main").innerHTML =
      `<div class="empty"><h2>We couldn’t load this page.</h2><p>${escape(e.message)}</p><button class="outline" id="retry">Try again</button></div>`;
    $("#retry").onclick = route;
  }
}
$("#modal").addEventListener("close", () => {
  if (!$("#modal").open && listingRoute()) {
    history.replaceState(null, "", "/" + detailReturn);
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
    account();
    await route();
    toast("Signed out.");
  } catch (e) {
    toast(e.message);
  }
};
window.addEventListener("hashchange", route);
(async () => {
  try {
    const data = await api("/api/me");
    user = data.user;
    categories = data.categories;
    commissionBps = data.commissionBps;
    account();
    await route();
  } catch (e) {
    $("#main").textContent =
      "Unable to connect. Refresh the page to try again.";
  }
})();
