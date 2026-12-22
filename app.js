'use strict';
const API = 'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/exports/json';
const GEO = 'https://data.geopf.fr/geocodage/search';
const FUELS = { gazole: 'Gazole', e10: 'SP95-E10', sp98: 'SP98', sp95: 'SP95', e85: 'E85', gplc: 'GPL' };
const ROUTE = 'https://data.geopf.fr/navigation/itineraire';
const DAY = 864e5, MAX_AGE = 30, PAGE = 40;

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const eur = n => n.toFixed(3).replace('.', ',');
// Comme sur un totem de station : les millièmes en petit.
const totem = n => { const t = eur(n); return `${t.slice(0, -1)}<sup>${t.slice(-1)}</sup>`; };

const LOGOS = [[/^total/i, '#e3173e'], [/leclerc/i, '#0a66b4', 'L'], [/^intermarch/i, '#d3122a'], [/^carrefour/i, '#1a4fa3'], [/^esso/i, '#12338c'],
  [/(syst.me|super|hyper) u|^u /i, '#3d4d68', 'U'], [/^auchan/i, '#cc1a1a'], [/^avia/i, '#c8102e'], [/^shell/i, '#fbce07', 'S', '#c0111f'],
  [/^(eni|agip)/i, '#ffd200', 'E', '#11151d'], [/^netto/i, '#e2a500', 'N', '#11151d']];
function logo(name) {
  const l = LOGOS.find(x => x[0].test(name));
  return `<div class="logo" aria-hidden="true"${l ? ` style="background:${l[1]};color:${l[3] || '#fff'}"` : ''}>${esc(l?.[2] || name[0].toUpperCase())}</div>`;
}
// Le fichier officiel mélange MAJUSCULES et casse normale.
const tidy = t => { t = String(t ?? ''); return t === t.toUpperCase()
  ? t.toLowerCase().replace(/(^|[\s\-'’/])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/ (De|Du|Des|La|Le|Les|Et|Sur|En|Aux?) /g, m => m.toLowerCase()).replace(/^(\S+ )?(Blvd|Bld|Bvd)\b/, '$1Bd') : t; };
// Litres obtenus pour le budget choisi, au prix donné.
const num = n => n.toFixed(1).replace('.', ',');
const litres = price => num(prefs.budget / price) + ' L';
const nameOf = s => brands.get(s.id) || 'Station';
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage plein ou bloqué */ } },
};

const prefs = { fuel: 'gazole', sort: 'best', radius: 10, budget: 50, conso: 6.5, trip: 2, ...store.get('prefs') };
if (!prefs.v) { prefs.v = 2; prefs.sort = 'best'; }   // le tri « Rentable » devient le choix par défaut
if (!FUELS[prefs.fuel]) prefs.fuel = 'gazole';
let center = null;      // { lat, lon, label, me }
let stations = [];
let brands = new Map();
let shown = [], selected = null, limit = PAGE, request = null, moves = 0, avg = 0;

/* ---------- Carte : créée une fois la position connue, pour ne télécharger que la bonne zone ---------- */
const dark = matchMedia('(prefers-color-scheme: dark)');
const mapStyle = () => `carte-${dark.matches ? 'sombre' : 'clair'}.json`;
let map = null, me = null, pins = [], noPosition = false;

function startMap() {
  if (map || !window.maplibregl || !(center || noPosition)) return;
  if (!$('mapcss')) document.head.insertAdjacentHTML('beforeend', '<link id="mapcss" rel="stylesheet" href="vendor/maplibre-gl.css">');
  try {
    map = new maplibregl.Map({
      container: 'map', style: mapStyle(), maxZoom: 18, fadeDuration: 0,
      dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: { compact: true },
      ...(center ? { center: [center.lon, center.lat], zoom: 11 } : { center: [2.4, 46.6], zoom: 4.6 }),
    });
  } catch { return; }            // pas de WebGL : la liste suffit
  map.touchZoomRotate.disableRotation();
  me = new maplibregl.Marker({ element: Object.assign(document.createElement('div'), { className: 'me' }) });
  // Mention des sources : visible à l'ouverture, puis repliée derrière son bouton.
  map.once('idle', () => setTimeout(() => document.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show'), 3000));
  map.on('dragend', () => { $('here').hidden = false; });
  map.on('zoomend', drawPins);
  map.on('style.load', () => {
    map.addSource('dots', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'dots', type: 'circle', source: 'dots', paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 3, 13, 6],
      'circle-color': dark.matches ? '#8892a6' : '#6d788c',
      'circle-stroke-width': 1.5, 'circle-stroke-color': dark.matches ? '#14171d' : '#ffffff' } });
    drawPins();
  });
  map.on('click', e => {
    const p = e.point, hit = map.getLayer('dots') && map.queryRenderedFeatures([[p.x - 12, p.y - 12], [p.x + 12, p.y + 12]], { layers: ['dots'] })[0];
    if (hit) select(hit.properties.id, true);
  });
  dark.addEventListener('change', () => map.setStyle(mapStyle()));
  frame(0);
}

function frame(duration) {
  if (!map || !center) return;
  me.setLngLat([center.lon, center.lat]).addTo(map);
  const box = new maplibregl.LngLatBounds([center.lon, center.lat], [center.lon, center.lat]);
  for (const s of shown.slice(0, 12)) box.extend([s.geom.lon, s.geom.lat]);
  map.fitBounds(box, { padding: innerWidth < 800 ? { top: 110, bottom: 50, left: 44, right: 44 } : 80, maxZoom: 14, duration });
  $('here').hidden = true;
  drawPins();
}

/* ---------- Données ---------- */
function distance(a, b) {
  const r = Math.PI / 180, x = Math.sin((b.lat - a.lat) * r / 2), y = Math.sin((b.lon - a.lon) * r / 2);
  return 12742 * Math.asin(Math.sqrt(x * x + Math.cos(a.lat * r) * Math.cos(b.lat * r) * y * y));
}
const age = maj => Math.max(0, Math.floor((Date.now() - Date.parse(maj)) / DAY));
const ageText = d => d === 0 ? 'aujourd’hui' : d === 1 ? 'hier' : `il y a ${d} j`;

const stamp = t => new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

const skeleton = () => { $('list').innerHTML = '<li class="wait"></li>'.repeat(5); };

async function load() {
  if (!center) return;
  request?.abort();
  const ctl = request = new AbortController();
  const timer = setTimeout(() => ctl.abort('timeout'), 15000);
  $('list').classList.add('busy');
  $('status').textContent = 'Recherche des prix…';
  startMap();
  if (!stations.length) skeleton();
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

/* ---------- Rentabilité : litres achetés moins litres brûlés pour le trajet ---------- */
const DETOUR = 1.4;            // route / vol d'oiseau, tant que la vraie distance n'est pas connue
const routes = new Map();      // 'lon,lat|id' -> km par la route
const TIE = .2;                // litres
let best = null;
const from = () => `${center.lon.toFixed(3)},${center.lat.toFixed(3)}`;   // ~100 m, comme pour les prix

function rank() {
  const money = prefs.budget || 50;
  for (const s of shown) {
    const real = routes.get(`${from()}|${s.id}`);
    s.exact = real !== undefined;
    s.road = real ?? s.km * DETOUR;
    s.burn = s.road * prefs.trip * prefs.conso / 100;
    s.net = money / s.price - s.burn;
  }
  // À gain presque égal, inutile de rouler plus : la plus proche l'emporte.
  const top = Math.max(...shown.map(s => s.net));
  best = shown.filter(s => s.net >= top - TIE).reduce((a, s) => !a || s.road < a.road ? s : a, null);
  shown.sort({
    best: (a, b) => (b === best) - (a === best) || b.net - a.net,
    price: (a, b) => a.price - b.price || a.road - b.road,
    dist: (a, b) => a.road - b.road,
  }[prefs.sort]);
}

async function route(s) {
  const key = `${from()}|${s.id}`;
  if (routes.has(key)) return;
  const params = new URLSearchParams({ resource: 'bdtopo-osrm', profile: 'car', optimization: 'fastest', start: from(),
    end: `${s.geom.lon},${s.geom.lat}`, getSteps: 'false', getBbox: 'false', distanceUnit: 'kilometer' });
  const res = await fetch(`${ROUTE}?${params}`, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(res.status);
  const km = (await res.json()).distance;
  if (!(km >= 0)) throw new Error('distance absente');
  routes.set(key, km);
}

// Mesure par la route les meilleures candidates, jusqu'à ce que les premières soient toutes vérifiées.
let refining = 0;
async function refine() {
  const run = ++refining;
  for (let turn = 0; turn < 4; turn++) {
    const todo = [...shown].sort((a, b) => b.net - a.net).slice(0, 6).filter(s => !s.exact).slice(0, 5);
    const near = shown.reduce((a, s) => !a || s.road < a.road ? s : a, null);
    if (near && !near.exact && !todo.includes(near)) todo.push(near);
    if (!todo.length) return;
    const done = await Promise.allSettled(todo.map(route));
    if (run !== refining) return;
    rank();
    drawList();
    drawPins();
    if (done.some(d => d.status === 'rejected')) return;   // service indisponible : on garde l'estimation
  }
}

/* ---------- Affichage ---------- */
function render(fit) {
  const f = prefs.fuel;
  shown = stations
    .filter(s => s[f + '_prix'] && age(s[f + '_maj']) <= MAX_AGE)
    .map(s => ({ ...s, price: s[f + '_prix'], days: age(s[f + '_maj']), km: distance(center, s.geom) }));
  rank();
  avg = shown.reduce((t, s) => t + s.price, 0) / shown.length;
  if (!shown.some(s => s.id === selected)) selected = null;

  $('status').innerHTML = shown.length
    ? `${shown.length} station${shown.length > 1 ? 's' : ''} ${center.me ? 'autour de toi' : 'autour de ' + esc(center.label)}, moyenne ${eur(avg)} €`
    : `Aucune station avec du ${FUELS[f]} dans ce rayon. Élargis le rayon ou change de carburant.`;
  drawList();
  if (fit) frame(600);
  else drawPins();
  clearTimeout(render.timer);
  render.timer = setTimeout(refine, 50);
}

function advice() {
  const near = shown.reduce((a, s) => s.road < a.road ? s : a);
  const cheap = shown.reduce((a, s) => s.price < a.price || (s.price === a.price && s.net > a.net) ? s : a);
  const lines = [], plus = best.net - near.net, loss = best.net - cheap.net;
  if (best === near) lines.push('C’est aussi la plus proche.');
  else if (plus >= .05) lines.push(`${num(plus)} L de mieux que la plus proche, pour ${num((best.road - near.road) * prefs.trip)} km de plus.`);
  if (cheap.price < best.price && loss >= .05) lines.push(`Aller à la moins chère (${eur(cheap.price)} €, ${num(cheap.road)} km) te ferait perdre ${num(loss)} L.`);
  return lines.join(' ');
}

function drawList() {
  const tip = shown.length > 1 ? advice() : '';
  $('list').innerHTML = shown.slice(0, limit).map(s => {
    const open = s.id === selected, top = s === best && shown.length > 1;
    return `<li data-id="${s.id}" class="${top ? 'best' : ''}">
<button class="st" aria-expanded="${open}">${logo(nameOf(s))}<div class="inf">${top ? '<em>Meilleur choix</em>' : ''}<strong>${esc(nameOf(s))}</strong>
<span>${esc(tidy(s.adresse))}, ${esc(tidy(s.ville))}</span>
<span class="${s.days > 7 ? 'old' : ''}">${s.exact ? '' : '≈ '}${num(s.road)} km · ${s.days === 0 ? 'prix du jour' : s.days === 1 ? 'prix d’hier' : `prix d’il y a ${s.days} j`}</span></div>
<div class="val"><div class="pr" aria-label="${eur(s.price)} euros">${totem(s.price)}</div>${prefs.budget ? `<span class="lit">${num(Math.max(0, s.net))} L nets</span>` : ''}</div></button>
${top && tip ? `<p class="gain">${tip}</p>` : ''}${open ? detail(s) : ''}</li>`;
  }).join('');
  $('more').hidden = shown.length <= limit;
}

function detail(s) {
  const to = `${s.geom.lat},${s.geom.lon}`;
  const rows = Object.entries(FUELS).filter(([k]) => s[k + '_prix'])
    .map(([k, n]) => `<div><dt>${n}</dt><dd>${eur(s[k + '_prix'])} €</dd>${prefs.budget ? `<dd class="l">${litres(s[k + '_prix'])}</dd>` : ''}<dd>${ageText(age(s[k + '_maj']))}</dd></div>`).join('');
  const extra = [s.horaires_automate_24_24 === 'Oui' ? 'Automate 24h/24' : '', ...[].concat(s.services_service || [])]
    .filter((x, i) => x && !(i && /^Automate CB/.test(x)));
  const sum = prefs.budget ? `<p class="sum">${num(prefs.budget / s.price)} L à la pompe − ${num(s.burn)} L de trajet (${num(s.road * prefs.trip)} km${prefs.trip === 2 ? ' aller-retour' : ''}) = <b>${num(Math.max(0, s.net))} L nets</b>${s.net > 0 ? `, soit ${eur(prefs.budget / s.net)} €/L trajet compris` : ''}</p>` : '';
  return `<div class="det">${sum}<dl>${rows}</dl>${extra.length ? `<p>${extra.map(esc).join(', ')}</p>` : ''}
<div class="go"><a href="https://maps.apple.com/?daddr=${to}" target="_blank" rel="noopener">Plans</a>
<a href="https://waze.com/ul?ll=${to}&navigate=yes" target="_blank" rel="noopener">Waze</a>
<a href="https://www.google.com/maps/dir/?api=1&destination=${to}" target="_blank" rel="noopener">Google Maps</a></div></div>`;
}

function drawPins() {
  if (!map) return;
  for (const p of pins) p.remove();
  pins = [];
  // Étiquette de prix si elle n'en chevauche pas une mieux classée, simple point sinon.
  const placed = [], dots = [];
  const chosen = shown.find(s => s.id === selected);
  for (const s of new Set([chosen, best, ...shown].filter(Boolean))) {
    const at = [s.geom.lon, s.geom.lat], p = map.project(at);
    if (placed.length >= 30 || placed.some(o => Math.abs(o.x - p.x) < 62 && Math.abs(o.y - p.y) < 34)) {
      dots.push({ type: 'Feature', properties: { id: s.id }, geometry: { type: 'Point', coordinates: at } });
      continue;
    }
    placed.push(p);
    const el = document.createElement('div');
    el.className = `pin ${s === chosen ? 'sel' : s === best ? 'top' : ''}`;
    el.textContent = eur(s.price);
    el.title = nameOf(s);
    el.style.zIndex = s === chosen ? 99 : 50 - placed.length;
    el.addEventListener('click', e => { e.stopPropagation(); select(s.id, true); });
    pins.push(new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -4] }).setLngLat(at).addTo(map));
  }
  map.getSource('dots')?.setData({ type: 'FeatureCollection', features: dots });
}

function select(id, fromMap) {
  selected = selected === id && !fromMap ? null : id;
  const i = shown.findIndex(s => s.id === id);
  if (i >= limit) limit = i + 1;
  drawList();
  drawPins();
  if (!selected) return;
  if (!shown[i].exact) route(shown[i]).then(() => { rank(); drawList(); drawPins(); }).catch(() => { /* estimation conservée */ });
  if (fromMap) document.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  else map?.easeTo({ center: [shown[i].geom.lon, shown[i].geom.lat], duration: 400 });
}

/* ---------- Position ---------- */
function goTo(c) { moves++; if (center && distance(center, c) > 1) stations = []; center = c; selected = null; return load(); }

function locate() {
  if (!navigator.geolocation) { $('status').textContent = 'Localisation indisponible ici. Cherche une ville.'; return; }
  const asked = moves;
  $('locate').classList.add('busy');
  if (!center) { $('status').textContent = 'Localisation en cours…'; skeleton(); }
  navigator.geolocation.getCurrentPosition(p => {
    $('locate').classList.remove('busy');
    if (moves !== asked) return;
    $('q').value = '';
    goTo({ lat: p.coords.latitude, lon: p.coords.longitude, me: true });
  }, e => {
    $('locate').classList.remove('busy');
    if (moves !== asked) return;
    noPosition = true;
    if (!center) $('list').innerHTML = '';
    startMap();
    $('status').textContent = e.code === 1
      ? 'Localisation refusée. Autorise-la dans les réglages du navigateur, ou cherche une ville.'
      : 'Position introuvable. Réessaie, ou cherche une ville.';
  }, { timeout: 10000, maximumAge: 300000 });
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
function setBudget(v, typing) {
  prefs.budget = Math.min(999, Math.max(0, parseFloat(String(v).replace(',', '.')) || 0));
  if (!typing) $('amount').value = prefs.budget ? String(prefs.budget).replace('.', ',') : '';
  for (const b of $('budget').querySelectorAll('button')) b.setAttribute('aria-pressed', +b.dataset.v === prefs.budget);
  store.set('prefs', prefs);
  if (shown.length) render();
}
function setConso(v) {
  const n = parseFloat(String(v).replace(',', '.'));
  if (n > 0) prefs.conso = Math.min(40, Math.max(1, n));
  $('conso').value = String(prefs.conso).replace('.', ',');
  store.set('prefs', prefs);
  if (shown.length) render();
}
$('conso').addEventListener('focus', e => e.target.select());
$('conso').addEventListener('change', e => setConso(e.target.value));
$('conso').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
$('trip').addEventListener('change', e => { prefs.trip = +e.target.value; store.set('prefs', prefs); if (shown.length) render(); });
$('amount').addEventListener('input', e => setBudget(e.target.value, true));
$('amount').addEventListener('focus', e => e.target.select());
$('amount').addEventListener('change', e => setBudget(e.target.value));
$('amount').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
$('budget').addEventListener('click', e => { if (e.target.dataset.v) setBudget(e.target.dataset.v); });
$('radius').addEventListener('change', e => { prefs.radius = +e.target.value; syncControls(); load(); });
$('locate').addEventListener('click', locate);
$('here').addEventListener('click', () => { const c = map.getCenter(); goTo({ lat: c.lat, lon: c.lng, label: 'cette zone' }); });
$('more').addEventListener('click', () => { limit += PAGE; drawList(); });
$('list').addEventListener('click', e => { const b = e.target.closest('.st'); if (b) select(+b.parentNode.dataset.id); });

/* ---------- Démarrage : derniers résultats tout de suite, puis position fraîche ---------- */
syncControls();
setBudget(prefs.budget);
setConso(prefs.conso);
$('trip').value = prefs.trip;
if (window.maplibregl) startMap(); else $('maplib').addEventListener('load', startMap);
const last = store.get('last');
if (last?.stations?.length && last.radius === prefs.radius && Date.now() - last.at < DAY) {
  ({ center, stations } = last);
  startMap();
  render(true);
  $('status').textContent = `Prix enregistrés le ${stamp(last.at)}, actualisation en cours…`;
}
fetch('brands.json').then(r => r.json()).then(g => {
  brands = new Map(Object.entries(g).flatMap(([b, ids]) => ids.map(i => [i, b])));
  if (shown.length) { drawList(); drawPins(); }
}).catch(() => { /* sans enseignes, on affiche la ville */ });
locate();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { /* l'app marche aussi sans */ });
