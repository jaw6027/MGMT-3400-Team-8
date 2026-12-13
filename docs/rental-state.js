const rentalsStorage = "mgmt-3400-team-8-neighborrent-demo-rentals";

export function rentalKey({ listingId, start, end }) {
  return `${listingId}:${start}:${end}`;
}

function requestLines(request) {
  return request.items ?? [{ ...request, quantity: 1 }];
}

export function readDemoState() {
  const raw = localStorage.getItem(rentalsStorage);
  if (raw === null) return { cart: [], requests: [] };
  const saved = JSON.parse(raw);
  if (Array.isArray(saved)) {
    return { cart: [], requests: saved.map((request) => ({
      ...request,
      items: requestLines(request),
      status: request.status ?? "Submitted",
    })) };
  }
  if (!Array.isArray(saved?.cart) || !Array.isArray(saved?.requests))
    throw new Error("The saved demo data could not be read.");
  return saved;
}

export function writeDemoState(state) {
  const record = JSON.stringify(state);
  localStorage.setItem(rentalsStorage, record);
  if (localStorage.getItem(rentalsStorage) !== record)
    throw new Error("The browser could not confirm the save.");
}

export function makeDemoRequest(state, items, { pricing, paymentMethod = null } = {}) {
  const keys = items.map(rentalKey);
  if (keys.some((key) => state.requests.some((request) =>
    requestLines(request).some((item) => rentalKey(item) === key)))) {
    throw new Error("You already submitted a demo request for this equipment on these dates.");
  }
  const number = state.nextOrderNumber ?? 1;
  return {
    id: keys.sort().join("|"),
    orderNumber: `NR-DEMO-${String(number).padStart(4, "0")}`,
    items,
    total: pricing?.estimatedTotal ?? items.reduce((total, item) => total + item.total, 0),
    pricing: pricing ?? null,
    paymentMethod,
    status: "Submitted",
  };
}
