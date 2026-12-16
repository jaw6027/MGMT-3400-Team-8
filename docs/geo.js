// Distances are straight-line miles between approximate area centers.
export function validPoint(point) {
  return point && Number.isFinite(point.latitude) && Number.isFinite(point.longitude) &&
    Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180;
}
export function milesBetween(a, b) {
  if (!validPoint(a) || !validPoint(b)) return null;
  const rad = value => value * Math.PI / 180;
  const lat = rad(b.latitude - a.latitude), lon = rad(b.longitude - a.longitude);
  const h = Math.sin(lat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(lon / 2) ** 2;
  return 3958.7613 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}
export function distanceLabel(miles) {
  return miles < 0.1 ? 'Less than 0.1 mi away' : `${miles.toFixed(1)} mi away`;
}
export function distanceOrigin(search, query) {
  const matches = search.find(query);
  const places = matches.filter(entry => validPoint(entry) && ['zip', 'city', 'neighborhood'].includes(entry.type));
  if (/^\d{5}(?:[ -]\d{4})?$/.test(query.trim()) && places.length) return places[0];
  const unique = new Map(places.map(entry => [`${entry.state}:${entry.city ?? entry.name}`, entry]));
  if (unique.size !== 1) throw new Error(matches.length
    ? 'Choose a specific city and state or ZIP code for distance search.'
    : 'Location not found. Enter a city and state or a five-digit ZIP code.');
  return unique.values().next().value;
}
export function locateListing(search, item) {
  // Never interpret an owner's street address or invent a position for an unlocated item.
  const query = item.pickup_zip || item.zip || (item.city && item.state ? `${item.city}, ${item.state}` : item.area);
  if (!query) return null;
  try {
    const entry = distanceOrigin(search, query);
    return { latitude: entry.latitude, longitude: entry.longitude, approximate: true, label: search.label(entry) };
  } catch { return null; }
}
