// Builds data/gazetteer.json.gz from GeoNames dumps (CC BY 4.0, https://www.geonames.org):
//   cities500.txt         every populated place with 500+ people
//   admin1CodesASCII.txt  first-level region names (county / state / voivodeship…)
// Run: node scripts/build-gazetteer.js <dir with the two files>
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const dir = process.argv[2];
if (!dir) { console.error('usage: build-gazetteer.js <geonames dir>'); process.exit(1); }
const norm = s => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[łŁ]/g, 'l').replace(/ß/g, 'ss').replace(/[đ]/g, 'd').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// Scripts the European source files use: Latin, Cyrillic (BG, RS…) and Greek.
const latin = s => /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}0-9\s'’.\-(),/]+$/u.test(s);

const admin1 = {};
for (const line of fs.readFileSync(path.join(dir, 'admin1CodesASCII.txt'), 'utf8').split('\n')) {
  const [code, name, ascii] = line.split('\t');
  if (code) admin1[code] = [...new Set([name, ascii].filter(Boolean))].join('|');
}

const SKIP = new Set(['PPLH', 'PPLQ', 'PPLW', 'PPLCH']); // historical, abandoned, destroyed
const places = [];
let alts = 0;
for (const line of fs.readFileSync(path.join(dir, 'cities500.txt'), 'utf8').split('\n')) {
  const c = line.split('\t');
  if (c.length < 15 || SKIP.has(c[7])) continue;
  const name = c[1];
  const own = new Set([norm(name), norm(c[2])]);
  // Alternate names in European scripts (local spellings, English exonyms): what spreadsheets contain.
  const extra = [];
  for (const a of (c[3] || '').split(',')) {
    if (!a || a.length > 40 || !latin(a)) continue;
    const n = norm(a);
    if (n && !own.has(n)) { own.add(n); extra.push(n); }
  }
  alts += extra.length;
  // [name, lat, lon, country, admin1, population, kind, alternates]
  places.push([name, +(+c[4]).toFixed(5), +(+c[5]).toFixed(5), c[8], c[10], +c[14] || 0, c[7] === 'PPLX' ? 1 : 0, extra.join('|')]);
}

const out = path.join(__dirname, '..', 'data', 'gazetteer.json.gz');
fs.mkdirSync(path.dirname(out), { recursive: true });
const json = JSON.stringify({ source: 'GeoNames cities500 + admin1CodesASCII, CC BY 4.0, geonames.org', built: new Date().toISOString(), admin1, places });
fs.writeFileSync(out, zlib.gzipSync(json, { level: 9 }));
console.log(`${places.length} places, ${alts} alternate names, ${(json.length / 1e6).toFixed(1)} MB json -> ${(fs.statSync(out).size / 1e6).toFixed(1)} MB gz`);
