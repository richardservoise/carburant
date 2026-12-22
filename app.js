'use strict';
const API = 'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/exports/json';
const GEO = 'https://data.geopf.fr/geocodage/search';
const FUELS = { gazole: 'Gazole', e10: 'SP95-E10', sp98: 'SP98', sp95: 'SP95', e85: 'E85', gplc: 'GPL' };
const DAY = 864e5, MAX_AGE = 30, PAGE = 40;

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const eur = n => n.toFixed(3).replace('.', ',');
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage plein ou bloqué */ } },
};

const prefs = { fuel: 'gazole', sort: 'price', radius: 10, ...store.get('prefs') };
if (!FUELS[prefs.fuel]) prefs.fuel = 'gazole';
let center = null;      // { lat, lon, label, me }
let stations = [];
let brands = new Map();
let shown = [], selected = null, limit = PAGE, request = null, moves = 0;

/* ---------- Carte ---------- */
const map = L.map('map', { zoomControl: false, preferCanvas: true }).setView([46.6, 2.4], 5);
L.tileLayer('https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
  { maxZoom: 18, attribution: '© IGN' }).addTo(map);
map.attributionControl.setPrefix(false).setPosition('topright');
const pins = L.layerGroup().addTo(map);
const me = L.marker([0, 0], { icon: L.divIcon({ className: 'me', iconSize: [18, 18] }), interactive: false, keyboard: false });
map.on('dragend', () => { $('here').hidden = false; });

/* ---------- Données ---------- */
function distance(a, b) {
  const r = Math.PI / 180, x = Math.sin((b.lat - a.lat) * r / 2), y = Math.sin((b.lon - a.lon) * r / 2);
  return 12742 * Math.asin(Math.sqrt(x * x + Math.cos(a.lat * r) * Math.cos(b.lat * r) * y * y));
}
const age = maj => Math.max(0, Math.floor((Date.now() - Date.parse(maj)) / DAY));
const ageText = d => d === 0 ? 'aujourd’hui' : d === 1 ? 'hier' : `il y a ${d} j`;

const stamp = t => new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

async function load() {
  if (!center) return;
  request?.abort();
  const ctl = request = new AbortController();
  const timer = setTimeout(() => ctl.abort('timeout'), 15000);
  $('list').classList.add('busy');
  $('status').textContent = 'Recherche des prix…';
  const fields = Object.keys(FUELS).flatMap(f => [f + '_prix', f + '_maj']);
  const params = new URLSearchParams({
    // Position arrondie à ~100 m : inutile d'envoyer plus précis.
    where: `within_distance(geom, geom'POINT(${center.lon.toFixed(3)} ${center.lat.toFixed(3)})', ${prefs.radius}km)`,
    select: ['id', 'adresse', 'cp', 'ville', 'geom', 'horaires_automate_24_24', 'services_service', ...fields].join(','),
    limit: '-1',
  });
  try {
    const res = await fetch(`${API}?${params}`, { signal: ctl.signal });
    if (!res.ok) throw new Error(res.status);
    stations = (await res.json()).filter(s => s.geom);
    store.set('last', { center, radius: prefs.radius, stations, at: Date.now() });
    limit = PAGE;
    render(true);
  } catch {
    if (request !== ctl) return;   // remplacée par une recherche plus récente
    const last = store.get('last');
    const same = last && distance(last.center, center) < 1 && last.radius === prefs.radius;
    stations = same ? last.stations : [];
    render(true);
    $('status').textContent = same
      ? `Prix enregistrés le ${stamp(last.at)} : le service officiel ne répond pas.`
      : 'Le service officiel des prix ne répond pas. Vérifie ta connexion, puis relance la localisation.';
  } finally {
    clearTimeout(timer);
    if (request === ctl) $('list').classList.remove('busy');
  }
}

/* ---------- Affichage ---------- */
function render(fit) {
  const f = prefs.fuel;
  shown = stations
    .filter(s => s[f + '_prix'] && age(s[f + '_maj']) <= MAX_AGE)
    .map(s => ({ ...s, price: s[f + '_prix'], days: age(s[f + '_maj']), km: distance(center, s.geom) }));
  shown.sort((a, b) => prefs.sort === 'price' ? a.price - b.price || a.km - b.km : a.km - b.km);
  const avg = shown.reduce((t, s) => t + s.price, 0) / shown.length;
  const min = Math.min(...shown.map(s => s.price));
  for (const s of shown) s.level = s.price === min || s.price < avg - .03 ? 'low' : s.price > avg + .06 ? 'high' : '';
  if (!shown.some(s => s.id === selected)) selected = null;

  $('status').innerHTML = shown.length
    ? `<b>${shown.length} station${shown.length > 1 ? 's' : ''}</b> ${center.me ? 'autour de toi' : 'autour de ' + esc(center.label)}, moyenne ${eur(avg)} €`
    : `Aucune station avec du ${FUELS[f]} dans ce rayon. Élargis le rayon ou change de carburant.`;
  drawList(min);
  drawPins();
  if (fit) {
    me.setLatLng([center.lat, center.lon]).addTo(map);
    const near = shown.slice(0, 15).map(s => [s.geom.lat, s.geom.lon]);
    map.fitBounds([[center.lat, center.lon], ...near], { padding: [40, 40], maxZoom: 14 });
    $('here').hidden = true;
  }
}

function drawList(min = Math.min(...shown.map(s => s.price))) {
  $('list').innerHTML = shown.slice(0, limit).map(s => {
    const open = s.id === selected;
    return `<li data-id="${s.id}" class="${s.price === min ? 'best' : ''}">
<button class="st" aria-expanded="${open}"><div class="inf"><strong>${esc(brands.get(s.id) || 'Station ' + s.ville)}</strong>
<span>${s.km.toFixed(1).replace('.', ',')} km · ${esc(s.adresse)}, ${esc(s.ville)}</span>
<span class="${s.days > 7 ? 'old' : ''}">Prix mis à jour ${ageText(s.days)}</span></div>
<div class="pr ${s.level}">${eur(s.price)}<small> €</small></div></button>${open ? detail(s) : ''}</li>`;
  }).join('');
  $('more').hidden = shown.length <= limit;
}

function detail(s) {
  const to = `${s.geom.lat},${s.geom.lon}`;
  const rows = Object.entries(FUELS).filter(([k]) => s[k + '_prix'])
    .map(([k, n]) => `<dt>${n}</dt><dd>${eur(s[k + '_prix'])} €</dd><dd class="m">${ageText(age(s[k + '_maj']))}</dd>`).join('');
  const extra = [s.horaires_automate_24_24 === 'Oui' ? 'Automate 24h/24' : '', ...[].concat(s.services_service || [])]
    .filter((x, i) => x && !(i && /^Automate CB/.test(x)));
  return `<div class="det"><dl>${rows}</dl>${extra.length ? `<p>${extra.map(esc).join(', ')}</p>` : ''}
<div class="go"><a href="https://maps.apple.com/?daddr=${to}" target="_blank" rel="noopener">Plans</a>
<a href="https://waze.com/ul?ll=${to}&navigate=yes" target="_blank" rel="noopener">Waze</a>
<a href="https://www.google.com/maps/dir/?api=1&destination=${to}" target="_blank" rel="noopener">Google Maps</a></div></div>`;
}

function drawPins() {
  pins.clearLayers();
  // Étiquette de prix si elle ne chevauche pas une mieux classée, simple point sinon.
  const placed = [];
  const free = s => {
    const p = map.latLngToLayerPoint([s.geom.lat, s.geom.lon]);
    if (placed.some(o => Math.abs(o.x - p.x) < 56 && Math.abs(o.y - p.y) < 28)) return false;
    placed.push(p);
    return true;
  };
  const chosen = shown.find(s => s.id === selected);
  if (chosen) free(chosen);
  shown.forEach((s, i) => {
    const at = [s.geom.lat, s.geom.lon], sel = s === chosen;
    const m = sel || (placed.length < 40 && free(s))
      ? L.marker(at, { icon: L.divIcon({ className: `pin ${s.level} ${sel ? 'sel' : ''}`, html: `<span>${eur(s.price)}</span>`, iconSize: null }), zIndexOffset: sel ? 9999 : 1000 - i, title: brands.get(s.id) || s.ville })
      : L.circleMarker(at, { radius: 5, weight: 1, color: '#fff', fillColor: s.level === 'low' ? '#00734f' : '#5a6964', fillOpacity: .9 });
    m.on('click', () => select(s.id, true)).addTo(pins);
  });
}
map.on('zoomend', () => { if (shown.length) drawPins(); });

function select(id, fromMap) {
  selected = selected === id && !fromMap ? null : id;
  const i = shown.findIndex(s => s.id === id);
  if (i >= limit) limit = i + 1;
  drawList();
  drawPins();
  if (!selected) return;
  if (fromMap) document.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  else map.panTo([shown[i].geom.lat, shown[i].geom.lon]);
}

/* ---------- Position ---------- */
function goTo(c) { moves++; center = c; selected = null; return load(); }

function locate() {
  if (!navigator.geolocation) { $('status').textContent = 'Localisation indisponible ici. Cherche une ville.'; return; }
  const asked = moves;
  $('locate').classList.add('busy');
  if (!center) $('status').textContent = 'Localisation en cours…';
  navigator.geolocation.getCurrentPosition(p => {
    $('locate').classList.remove('busy');
    if (moves !== asked) return;
    $('q').value = '';
    goTo({ lat: p.coords.latitude, lon: p.coords.longitude, me: true });
  }, e => {
    $('locate').classList.remove('busy');
    if (moves !== asked) return;
    $('status').textContent = e.code === 1
      ? 'Localisation refusée. Autorise-la dans les réglages du navigateur, ou cherche une ville.'
      : 'Position introuvable. Réessaie, ou cherche une ville.';
  }, { timeout: 10000, maximumAge: 60000 });
}

$('search').addEventListener('submit', async e => {
  e.preventDefault();
  const q = $('q').value.trim();
  if (q.length < 3) return;
  $('q').blur();
  $('status').textContent = 'Recherche du lieu…';
  try {
    const res = await fetch(`${GEO}?${new URLSearchParams({ q, limit: '1' })}`);
    if (!res.ok) throw new Error(res.status);
    const hit = (await res.json()).features[0];
    if (!hit) { $('status').textContent = 'Lieu introuvable. Essaie avec le code postal.'; return; }
    const [lon, lat] = hit.geometry.coordinates;
    goTo({ lat, lon, label: hit.properties.label });
  } catch { $('status').textContent = 'La recherche de lieu ne répond pas. Réessaie dans un instant.'; }
});

/* ---------- Commandes ---------- */
$('fuels').innerHTML = Object.entries(FUELS).map(([k, n]) => `<button data-v="${k}">${n}</button>`).join('');
function syncControls() {
  for (const [id, key] of [['fuels', 'fuel'], ['sort', 'sort']])
    for (const b of $(id).children) b.setAttribute('aria-pressed', b.dataset.v === prefs[key]);
  $('radius').value = prefs.radius;
  store.set('prefs', prefs);
}
for (const [id, key] of [['fuels', 'fuel'], ['sort', 'sort']])
  $(id).addEventListener('click', e => {
    const v = e.target.dataset.v;
    if (!v) return;
    prefs[key] = v; limit = PAGE;
    syncControls();
    if (center && stations.length) render();
  });
$('radius').addEventListener('change', e => { prefs.radius = +e.target.value; syncControls(); load(); });
$('locate').addEventListener('click', locate);
$('here').addEventListener('click', () => { const c = map.getCenter(); goTo({ lat: c.lat, lon: c.lng, label: 'ce point de la carte' }); });
$('more').addEventListener('click', () => { limit += PAGE; drawList(); });
$('list').addEventListener('click', e => { const b = e.target.closest('.st'); if (b) select(+b.parentNode.dataset.id); });

/* ---------- Démarrage : derniers résultats tout de suite, puis position fraîche ---------- */
syncControls();
const last = store.get('last');
if (last?.stations?.length && last.radius === prefs.radius && Date.now() - last.at < DAY) {
  ({ center, stations } = last);
  render(true);
  $('status').textContent = `Prix enregistrés le ${stamp(last.at)}, actualisation en cours…`;
}
fetch('brands.json').then(r => r.json()).then(g => {
  brands = new Map(Object.entries(g).flatMap(([b, ids]) => ids.map(i => [i, b])));
  if (shown.length) { drawList(); drawPins(); }
}).catch(() => { /* sans enseignes, on affiche la ville */ });
locate();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { /* l'app marche aussi sans */ });
