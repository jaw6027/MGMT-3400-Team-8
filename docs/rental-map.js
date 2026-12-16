import { validPoint, distanceLabel } from './geo.js';

// Leaflet is bundled locally; base tiles are requested only when the user opens the map.
export function rentalMap(host, onSelect) {
  host.innerHTML = `<div class="map-toolbar"><button type="button" class="outline map-toggle" aria-expanded="false">Show map</button><span class="map-summary" role="status"></span></div><div class="rental-map" role="region" aria-label="Equipment pickup areas" hidden></div><p class="map-note" hidden>Approximate pickup areas, not street addresses. Blue dot: search center. Distances are straight-line estimates. Map tiles need internet. © OpenStreetMap contributors.</p>`;
  const canvas = host.querySelector('.rental-map'), button = host.querySelector('button');
  const summary = host.querySelector('.map-summary'), note = host.querySelector('.map-note');
  let map, markers, center, items = [], visible = false;
  function draw() {
    if (!visible || !host.isConnected) return;
    if (!globalThis.L) { summary.textContent = 'Map unavailable. Equipment and distance search still work.'; return; }
    if (!map) {
      map = L.map(canvas, { scrollWheelZoom: false });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).on('tileerror', () => { summary.textContent = 'Base map unavailable. Pickup markers and distance results are still shown.'; }).addTo(map);
      markers = L.featureGroup().addTo(map);
    }
    markers.clearLayers();
    const positions = new Map();
    for (const item of items) {
      if (!validPoint(item.location)) continue;
      const point = item.location, key = `${point.latitude},${point.longitude}`;
      const group = positions.get(key) ?? [];
      group.push(item); positions.set(key, group);
    }
    for (const group of positions.values()) {
      const { latitude, longitude } = group[0].location;
      const popup = document.createElement('div'); popup.className = 'map-popup';
      const label = document.createElement('strong'); label.textContent = group[0].location.label; popup.append(label);
      for (const item of group) {
        const link = document.createElement('button'); link.type = 'button'; link.className = 'text';
        link.textContent = `${item.title} · $${(item.price / 100).toFixed(2)}/day${item.distance_miles != null ? ' · ' + distanceLabel(item.distance_miles) : ''}`;
        link.onclick = () => onSelect(item.id); popup.append(link);
      }
      const marker = L.circleMarker([latitude, longitude], { radius: group.length > 1 ? 11 : 8, color: '#183c32', fillColor: '#d5ed97', fillOpacity: 1, weight: 2 })
        .bindTooltip(`${group.length} item${group.length === 1 ? '' : 's'} · ${group[0].location.label}`)
        .bindPopup(popup);
      marker.on('add', () => {
      const target = marker.getElement();
      target.setAttribute('tabindex', '0');
      target.setAttribute('role', 'button');
      target.setAttribute('aria-label', `${group.length} equipment listing${group.length === 1 ? '' : 's'} near ${group[0].location.label}`);
      target.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          marker.openPopup();
          popup.querySelector('button')?.focus();
        }
      });
      });
      marker.addTo(markers);
    }
    if (validPoint(center)) L.circleMarker([center.latitude, center.longitude], {radius: 5, color:'#fff', fillColor:'#2763b6', fillOpacity:1, weight:2, interactive:false}).bindTooltip('Search center').addTo(markers);
    map.invalidateSize();
    if (markers.getLayers().length) map.fitBounds(markers.getBounds().pad(0.2), { maxZoom: 12 });
    else map.setView([39.5, -98.35], 4);
  }
  button.onclick = () => {
    visible = !visible; canvas.hidden = note.hidden = !visible;
    button.textContent = visible ? 'Hide map' : 'Show map'; button.setAttribute('aria-expanded', String(visible)); draw();
  };
  return {
    destroy() { map?.remove(); map = null; },
    update(nextItems, origin = null) {
      items = nextItems; center = origin;
      const count = items.filter(item => validPoint(item.location)).length;
      summary.textContent = `${count} of ${items.length} matching items mapped${count < items.length ? ' · Other items need a pickup ZIP' : ''}.`;
      draw();
    },
  };
}
