import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const docs = new URL("../docs/", import.meta.url);
const read = (file) => readFile(new URL(file, docs), "utf8");
const output = resolve(process.argv[2] ?? "NeighborRent-Interactive-Demo.html");
const [template, styles, demoStyles, app, pricing, rentalState, locationSearch, catalogText, directoryText, directoryNotes, directoryLicenses, geo, mapScript, mapStyles, leafletScript, leafletStyles] =
  await Promise.all(["index.html", "styles.css", "demo.css", "app.js", "pricing.js", "rental-state.js", "location-search.js", "catalog.json", "us-locations.json", "location-data.md", "location-data-licenses.txt", "geo.js", "rental-map.js", "map.css", "vendor/leaflet.js", "vendor/leaflet.css"].map(read));
const catalog = JSON.parse(catalogText);
const types = { svg: "image/svg+xml", jpg: "image/jpeg", webp: "image/webp" };
const images = Object.fromEntries(await Promise.all(
  [...new Set(["2.svg", ...catalog.map((item) => item.image)])].map(async (name) => {
    const content = await readFile(new URL("images/" + name, docs));
    return [name, `data:${types[name.split(".").at(-1)]};base64,${content.toString("base64")}`];
  }),
));

function replaceOnce(source, token, replacement) {
  if (source.split(token).length !== 2) throw new Error("Expected one occurrence of " + token);
  return source.replace(token, () => replacement);
}

const data = JSON.stringify({ catalog, images, locationDirectory: JSON.parse(directoryText) }).replaceAll("<", "\\u003c");
const attribution = JSON.stringify(directoryNotes + "\n" + directoryLicenses).replaceAll("<", "\\u003c");
const script = [pricing, rentalState, locationSearch, geo, mapScript.replace(/^import .*;$/gm, ""), app.replace(/^import .*;$/gm, "")]
  .join("\n").replace(/^export /gm, "");
if (/<\/script/i.test(script)) throw new Error("Inline script contains an HTML closing tag.");

let html = replaceOnce(template, '<link rel="stylesheet" href="./styles.css">', `<style>\n${styles}\n</style>`);
html = replaceOnce(html, '<link rel="stylesheet" href="./demo.css">', `<style>\n${demoStyles}\n</style>`);
html = replaceOnce(html, '<script type="module" src="./app.js"></script>', "");
html = replaceOnce(html, '<link rel="stylesheet" href="./map.css">', `<style>${mapStyles}</style>`);
html = replaceOnce(html, '<link rel="stylesheet" href="./vendor/leaflet.css">', `<style>${leafletStyles}</style>`);
html = replaceOnce(html, '<script src="./vendor/leaflet.js"></script>', `<script>${leafletScript.replace(/\/\/# sourceMappingURL=.*$/gm, "")}</script>`);
html = replaceOnce(html, 'src="./images/2.svg"', `src="${images["2.svg"]}"`);
html = replaceOnce(html, 'href="./images/2.svg"', `href="${images["2.svg"]}"`);
html = html.replaceAll('href="./"', 'href="#main"');
html = replaceOnce(html, "</body>",
  `<script type="application/json" id="embedded-demo">${data}</script>\n<script type="application/json" id="location-attribution">${attribution}</script>\n<script>\n${script}\n</script>\n</body>`);
await writeFile(output, html);
console.log("Standalone demo written to " + output);
