"""Build the offline location index from the CSV and ZIP sources in docs/location-data.md."""
import csv
import io
import json
import re
import sys
import zipfile
from pathlib import Path

cities_file, postal_archive, extra_zips_file, output = sys.argv[1:]
states = {}
places = set()
postal_places = set()


def add_postal(code, city, state, county):
    if not re.fullmatch(r"[0-9]{5}", code) or not city or state not in states:
        return
    place = (city, state, county)
    places.add(place)
    postal_places.add((code, place))


with open(cities_file, newline="", encoding="utf-8-sig") as cities:
    for row in csv.DictReader(cities):
        state = row["STATE_CODE"].strip()
        states[state] = row["STATE_NAME"].strip()
        places.add((row["CITY"].strip(), state, row["COUNTY"].strip()))

with zipfile.ZipFile(postal_archive) as archive:
    with io.TextIOWrapper(archive.open("zipcodes.us.csv"), encoding="utf-8-sig") as postal:
        for row in csv.DictReader(postal):
            add_postal(row["zipcode"], row["place"], row["state_code"], row["province"])

# Prefer the newer export where a ZIP is present in both sources.
known_zips = {code for code, _ in postal_places}
with open(extra_zips_file, newline="", encoding="utf-8-sig") as extra:
    for row in csv.DictReader(extra):
        if row["code"] not in known_zips:
            add_postal(row["code"], row["city"], row["state"], row["county"].title())

place_rows = sorted(places)
ids = {place: index for index, place in enumerate(place_rows)}
data = {
    "states": dict(sorted(states.items())),
    "places": place_rows,
    "zips": [(code, ids[place]) for code, place in sorted(postal_places)],
}
Path(output).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
print(f"{len(states)} states/DC, {len(place_rows)} place records, {len({code for code, _ in postal_places})} ZIP codes")
