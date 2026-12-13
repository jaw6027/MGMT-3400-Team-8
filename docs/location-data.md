# Offline United States location directory

NeighborRent uses a bundled lookup covering all 50 states and Washington, DC, with more than 32,000 place records and 42,000 ZIP codes. The source also includes Puerto Rico place records. The lookup is a snapshot, so new or retired postal codes and informal neighborhood names can differ from current local usage. Demo listings have a city, state, county, neighborhood, and sample ZIP. The demo does not infer an address from the user's device.

The directory combines the following sources, with coordinates and unrelated fields omitted.

- U.S. Cities Database by Kelvin S. do Prado, [MIT license](https://github.com/kelvins/US-Cities-Database/blob/894e5af1436b7222c024c8c6d1565a3a7557bdec/LICENSE). [Pinned city CSV](https://raw.githubusercontent.com/kelvins/US-Cities-Database/894e5af1436b7222c024c8c6d1565a3a7557bdec/csv/us_cities.csv)
- [GeoNames](https://www.geonames.org/) postal codes, redistributed by zauberware under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Pinned U.S. postal archive](https://raw.githubusercontent.com/zauberware/postal-codes-json-xml-csv/b10e9ee35a8ed552cb19733b71b047a2185a5a12/data/US.zip)
- Free Zipcode Data by Midwire Technologies, LLC, derived from GeoNames and supplemented only where the newer GeoNames export lacks a ZIP. The software is distributed under the [MIT license](https://github.com/midwire/free_zipcode_data/blob/develop/LICENSE.md). Postal data retains [GeoNames attribution](https://www.geonames.org/) under CC BY. [Pinned supplementary CSV](https://raw.githubusercontent.com/midwire/free_zipcode_data/659910544ca9c998988d10cda0291241561db066/all_us_zipcodes.csv)

To regenerate, download the three pinned files and run:

```sh
python scripts/build-us-locations.py us_cities.csv US.zip all_us_zipcodes.csv docs/us-locations.json
```

The standalone build embeds the resulting directory. Searches use exact location matches and never invent demo listings for a valid location.
