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
coordinates = {}
postal_coordinates = {}

def point(lat, lon):
    try:
        lat, lon = float(lat), float(lon)
        return (round(lat, 5), round(lon, 5)) if -90 <= lat <= 90 and -180 <= lon <= 180 else (None, None)
    except (ValueError, TypeError):
        return (None, None)


def add_postal(code, city, state, county, lat, lon):
    if not re.fullmatch(r"[0-9]{5}", code) or not city or state not in states:
        return
    place = (city, state, county)
    places.add(place)
    postal_places.add((code, place))
    coords = point(lat, lon)
    if coords[0] is not None:
        coordinates[place] = coords
        postal_coordinates[(code, place)] = coords


with open(cities_file, newline="", encoding="utf-8-sig") as cities:
    for row in csv.DictReader(cities):
        state = row["STATE_CODE"].strip()
        states[state] = row["STATE_NAME"].strip()
        place = (row["CITY"].strip(), state, row["COUNTY"].strip())
        places.add(place)
        coordinates[place] = point(row["LATITUDE"], row["LONGITUDE"])

with zipfile.ZipFile(postal_archive) as archive:
    with io.TextIOWrapper(archive.open("zipcodes.us.csv"), encoding="utf-8-sig") as postal:
        for row in csv.DictReader(postal):
            add_postal(row["zipcode"], row["place"], row["state_code"], row["province"], row["latitude"], row["longitude"])

# Prefer the newer export where a ZIP is present in both sources.
known_zips = {code for code, _ in postal_places}
with open(extra_zips_file, newline="", encoding="utf-8-sig") as extra:
    for row in csv.DictReader(extra):
        if row["code"] not in known_zips:
            add_postal(row["code"], row["city"], row["state"], row["county"].title(), row["lat"], row["lon"])

place_rows = sorted(places)
ids = {place: index for index, place in enumerate(place_rows)}
data = {
    "states": dict(sorted(states.items())),
    "places": [(*place, *coordinates.get(place, (None, None))) for place in place_rows],
    "zips": [(code, ids[place], *postal_coordinates.get((code, place), (None, None))) for code, place in sorted(postal_places)],
}
Path(output).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
print(f"{len(states)} states/DC, {len(place_rows)} place records, {len({code for code, _ in postal_places})} ZIP codes")
