// Offline place lookup from the bundled GeoNames list (data/gazetteer.json.gz, CC BY 4.0).
// Puts most pins on the map at import time; Nominatim only handles what this cannot resolve.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const Countries = require('./countries');

const FILE = path.join(__dirname, '..', 'data', 'gazetteer.json.gz');
const norm = s => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[łŁ]/g, 'l').replace(/ß/g, 'ss').replace(/[đ]/g, 'd').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// Words that differ between how a spreadsheet and GeoNames name the same region or town.
const GENERIC = /\b(county|region|regional|unit|of|the|province|provincia|voivodeship|wojewodztwo|judetul|judet|oblast|departement|department|district|kraj|megye|vármegye|varmegye|land|state|municipality|municipio|comune|gmina|grad|city|town|mesto|obcina|opcina|zupanija|landkreis|kreis|bezirk|autonomous|community|comunidad|autonoma|metropolitan|capital|greater|area|statistical|gemeinde|marktgemeinde|stadt|maakond|novads|mestska cast)\b/g;
const core = s => norm(s).replace(GENERIC, ' ').replace(/\s+/g, ' ').trim();

let G = null;
function load() {
  if (G) return G;
  if (!fs.existsSync(FILE)) { G = { places: [], index: new Map(), admin1: {} }; return G; }
  const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(FILE)).toString('utf8'));
  const index = new Map();
  const add = (k, i) => { if (!k) return; const l = index.get(k); if (!l) index.set(k, [i]); else if (l[l.length - 1] !== i) l.push(i); };
  data.places.forEach((p, i) => {
    add(norm(p[0]), i);
    if (p[7]) for (const a of p[7].split('|')) add(a, i);
  });
  const admin1 = {};
  for (const [code, names] of Object.entries(data.admin1)) admin1[code] = names.split('|').map(core).filter(Boolean);
  G = { places: data.places, index, admin1 };
  return G;
}

// Spellings to try for a city cell: as written, then without postcodes, brackets, districts, suffixes.
function cityVariants(city) {
  const out = [];
  const push = s => { const n = norm(s); if (n && !out.includes(n)) out.push(n); };
  const c = String(city || '');
  push(c);
  push(c.replace(/\(.*?\)/g, ''));
  push(c.replace(/^\s*[\d\s-]{3,}\s*/, '').replace(/\s*[\d\s-]{3,}\s*$/, ''));
  push(c.split(/[,/]| - /)[0]);
  push(c.replace(/\b(sector|district|bezirk|arrondissement)\b.*$/i, ''));
  push(core(c));
  // "Castrop-Rauxel-Ickern" -> "Castrop-Rauxel" -> "Castrop": districts written onto the town name.
  const parts = c.replace(/\(.*?\)/g, '').split(/\s*-\s*/);
  for (let n = parts.length - 1; n >= 1; n--) push(parts.slice(0, n).join('-'));
  // "Praha 4", "Pardubice III": numbered city districts.
  push(c.replace(/\s+(\d{1,2}|[IVX]{1,4})$/, ''));
  // Abbreviated saints: St. Pölten / St. Wendel (Sankt), Saint-…, Ag. / Αγ. (Agios / Άγιος).
  if (/^St\.?\s/i.test(c)) { push(c.replace(/^St\.?\s*/i, 'Sankt ')); push(c.replace(/^St\.?\s*/i, 'Saint-')); push(c.replace(/^St\.?\s*/i, 'Saint ')); }
  if (/^Ag\.?\s/i.test(c)) { push(c.replace(/^Ag\.?\s*/i, 'Agios ')); push(c.replace(/^Ag\.?\s*/i, 'Agia ')); }
  if (/^Αγ\.?\s/.test(c)) { push(c.replace(/^Αγ\.?\s*/, 'Άγιος ')); push(c.replace(/^Αγ\.?\s*/, 'Αγία ')); }
  return out;
}

function countyMatches(code, county) {
  const want = core(county);
  if (!want || want.length < 3) return false;
  const names = load().admin1[code] || [];
  return names.some(n => n && (n === want || (n.length >= 4 && want.includes(n)) || (want.length >= 4 && n.includes(want))));
}

// Returns { lat, lon, label, how } or null when not found / too ambiguous to trust.
function lookup({ country, county, city }) {
  const g = load();
  if (!g.places.length || !city) return null;
  const ctry = Countries.lookup(country);
  if (!ctry) return null;
  for (const v of cityVariants(city)) {
    const ids = (g.index.get(v) || []).filter(i => g.places[i][3] === ctry.iso);
    if (!ids.length) continue;
    const scored = ids.map(i => {
      const p = g.places[i];
      const inCounty = county ? countyMatches(p[3] + '.' + p[4], county) : false;
      const primary = norm(p[0]) === v; // its main name, not just an alternate spelling
      return { p, inCounty, score: (inCounty ? 1e10 : 0) + (primary ? 1e9 : 0) + (p[6] ? 0 : 1e8) + p[5] };
    }).sort((a, b) => b.score - a.score);
    const best = scored[0];
    // Several towns share this name and the county doesn't say which: let Nominatim decide.
    if (county && !best.inCounty && scored.length > 1 && scored[1].p[5] * 3 > best.p[5]) return null;
    const region = (g.admin1[best.p[3] + '.' + best.p[4]] || [])[0] || '';
    return { lat: best.p[1], lon: best.p[2], label: [best.p[0], region, ctry.name].filter(Boolean).join(', '), how: best.inCounty ? 'geonames+county' : 'geonames' };
  }
  return null;
}

module.exports = { lookup, load, unload: () => { G = null; }, available: () => fs.existsSync(FILE) };
