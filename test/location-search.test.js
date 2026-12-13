import assert from "node:assert/strict";
import { test } from "node:test";
import directory from "../docs/us-locations.json" with { type: "json" };
import catalog from "../docs/catalog.json" with { type: "json" };
import { createLocationSearch } from "../docs/location-search.js";

const search = createLocationSearch(directory, catalog);
const matchingListings = (query) => catalog.filter((item) =>
  search.find(query).some((place) => search.matches(item, place)),
);

test("the nationwide directory resolves US cities, small towns, counties, states and ZIP codes", () => {
  assert.ok(Object.keys(directory.states).length >= 51);
  assert.ok(new Set(directory.zips.map(([zip]) => zip)).size > 42000);
  for (const [query, label] of [
    ["San Diego, California", "San Diego, CA"],
    ["New York, New York", "New York, NY"],
    ["Houston Texas", "Houston, TX"],
    ["Miami FL", "Miami, FL"],
    ["Ten Sleep, Wyoming", "Ten Sleep, WY"],
    ["Washington, DC", "Washington, DC"],
    ["Alaska", "Alaska"],
    ["Orleans Parish, Louisiana", "Orleans Parish, LA"],
    ["00501-0001", "00501 · Holtsville, NY"],
  ]) {
    assert.ok(search.find(query).map(search.label).includes(label), query);
    assert.deepEqual(matchingListings(query), [], query);
  }
  assert.deepEqual(search.find("99999"), []);
  assert.deepEqual(search.suggestions("Ten Sle").map(({ value }) => value), ["Ten Sleep, WY"]);
});

test("the directory filters by the assigned sample location without substituting nearby inventory", () => {
  assert.ok(matchingListings("Bakersfield, California").every((item) => item.city === "Bakersfield"));
  assert.equal(matchingListings("California").length, 20);
  assert.equal(matchingListings("Kern County, CA").length, 13);
  assert.deepEqual(matchingListings("Echo Park, Los Angeles, CA").map(({ id }) => id), [20]);
  assert.deepEqual(matchingListings("93311").map(({ id }) => id), [4, 12, 14, 18, 19]);
  assert.deepEqual(matchingListings("90210"), []);
  assert.ok(catalog.every((item) => search.find(item.zip).length), "All listing ZIP codes are in the directory");
});
