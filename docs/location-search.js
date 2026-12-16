export const locationText = (value) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "")
  .toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

const countySuffix = /\s+(?:city and borough|census area|planning region|county|parish|borough|municipality)$/;
const countyText = (name) => locationText(name).replace(countySuffix, "");

export function createLocationSearch(directory, listings) {
  const stateNames = new Map();
  const cities = new Map();
  const counties = new Map();
  const neighborhoods = new Map();
  const zips = new Map();

  function index(table, key, entry) {
    if (!key) return;
    const bucket = table.get(key) ?? new Map();
    const identity = `${entry.type}:${entry.state}:${entry.city ?? ""}`;
    if (!bucket.has(identity)) bucket.set(identity, entry);
    table.set(key, bucket);
  }

  for (const [state, name] of Object.entries(directory.states)) {
    const entry = { type: "state", name, state };
    stateNames.set(locationText(name), entry);
    stateNames.set(locationText(state), entry);
  }
  for (const [name, state, county, latitude, longitude] of directory.places) {
    index(cities, locationText(name), { type: "city", name, state, city: name, latitude, longitude });
    index(counties, countyText(county), { type: "county", name: county, state });
  }
  for (const [zip, placeId, latitude, longitude] of directory.zips) {
    const [name, state] = directory.places[placeId];
    index(zips, zip, { type: "zip", name, state, city: name, zip, latitude, longitude });
  }
  for (const item of listings) {
    const center = [...(zips.get(item.zip)?.values() ?? [])][0];
    const entry = { type: "neighborhood", name: item.area, state: item.state, city: item.city, latitude: center?.latitude, longitude: center?.longitude };
    index(neighborhoods, locationText(item.area), entry);
    index(neighborhoods, locationText(`${item.area} ${item.city}`), entry);
  }

  function parseQuery(query) {
    const text = locationText(query);
    if (stateNames.has(text)) return { name: "", state: stateNames.get(text).state };
    const parts = text.split(" ");
    for (let length = Math.min(parts.length - 1, 3); length > 0; length--) {
      const suffix = parts.slice(-length).join(" ");
      const state = stateNames.get(suffix)?.state;
      if (state) return { name: parts.slice(0, -length).join(" "), state };
    }
    return { name: text, state: "" };
  }

  function find(query) {
    const text = query.trim();
    const postal = /^(\d{5})(?:[ -]\d{4})?$/.exec(text);
    if (postal) return [...(zips.get(postal[1])?.values() ?? [])];
    const { name, state } = parseQuery(text);
    if (!name) return state ? [stateNames.get(locationText(state))] : [];
    const countyOnly = countySuffix.test(name);
    const countyResults = counties.get(countyText(name));
    const inState = (entry) => !state || entry.state === state;
    const placeResults = [
      ...(neighborhoods.get(name)?.values() ?? []),
      ...(cities.get(name)?.values() ?? []),
    ].filter(inState);
    return countyOnly || !placeResults.length
      ? [...(countyResults?.values() ?? [])].filter(inState)
      : placeResults;
  }

  function label(entry) {
    if (entry.type === "state") return entry.name;
    const suffix = entry.state === "LA" ? " Parish" : " County";
    const place = entry.type === "county" && !countySuffix.test(locationText(entry.name))
      ? entry.name + suffix : entry.name;
    const postal = entry.type === "zip" ? `${entry.zip} · ` : "";
    return `${postal}${place}, ${entry.state}`;
  }

  function suggestions(query) {
    const text = query.trim();
    const term = locationText(text);
    if (term.length < 2) return [];
    if (/^\d{2,5}$/.test(term)) {
      return [...zips.entries()].filter(([zip]) => zip.startsWith(term)).slice(0, 8)
        .map(([zip, matches]) => ({ value: zip, label: label(matches.values().next().value) }));
    }
    const { name, state } = parseQuery(text);
    const results = new Map();
    const add = (entry) => {
      const value = label(entry);
      if (results.size < 8) results.set(value, { value, label: "" });
    };
    find(text).forEach(add);
    if (!state) {
      for (const entry of new Set(stateNames.values())) {
        if (locationText(entry.name).startsWith(term)) add(entry);
      }
    }
    if (!name) return [...results.values()];
    for (const table of [neighborhoods, cities, counties]) {
      for (const [key, entries] of table) {
        if (results.size === 8) break;
        if (!key.startsWith(name)) continue;
        for (const entry of entries.values()) {
          if (!state || state === entry.state) add(entry);
        }
      }
    }
    return [...results.values()];
  }

  function matches(item, entry) {
    if (item.state !== entry.state) return false;
    switch (entry.type) {
      case "state": return true;
      case "zip": return item.zip === entry.zip;
      case "city": return locationText(item.city) === locationText(entry.name);
      case "county": return countyText(item.county) === countyText(entry.name);
      case "neighborhood":
        return locationText(item.area) === locationText(entry.name) &&
          locationText(item.city) === locationText(entry.city);
      default: return false;
    }
  }

  return { find, suggestions, label, matches };
}
