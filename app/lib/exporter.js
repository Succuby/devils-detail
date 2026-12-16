// Exports: Excel, CSV, SQL (generic / MySQL), PostgreSQL (.sql with COPY, or a direct push),
// SQLite .db and JSON. PDF is drawn by main.js (it needs a window). Rows come from the store, so
// exports always hold the team's current data, never a stale copy from the window.
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const Countries = require('./countries');
const { placeKey } = require('./importer');

const BASE = [
  ['category', 'Category'], ['name', 'Company'], ['contact', 'Contact name'], ['email', 'Email'], ['phone', 'Phone'],
  ['website', 'Website'], ['type', 'Business type'], ['address', 'Address'], ['city', 'City'], ['county', 'County'],
  ['country', 'Country'], ['continent', 'Continent'], ['subregion', 'Sub-region'], ['lat', 'Latitude'], ['lon', 'Longitude'], ['maps', 'Maps link'],
];
const OUTREACH = [
  ['status', 'Status'], ['sent_by', 'Sent by'], ['sent_at', 'Sent at'], ['replied_at', 'Replied at'], ['outcome', 'Outcome'],
  ['outcome_by', 'Outcome by'], ['do_not_contact', 'Do not contact'], ['scheduled', 'Next outreach'],
];
const STATUS_LABEL = { new: 'Not contacted', emailed: 'Emailed', replied: 'Replied, unread', read: 'Replied, read', potential: 'Potential sale', notinterested: 'Not interested' };
const wallOf = hlc => Number(String(hlc || '').split('-')[0]) || 0;
const iso = ms => (ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 19) : '');

// Rows for the chosen companies: [{ column key: value }], plus the column list.
function collect(store, { ids, categories, history }) {
  const cats = store.all('category');
  const places = store.all('place');
  const msgs = [...store.all('msg').values()];
  const lastOut = new Map(), lastIn = new Map();
  for (const m of msgs) {
    const map = m.dir === 'in' ? lastIn : lastOut;
    const o = map.get(m.company); if (!o || (m.at || 0) > (o.at || 0)) map.set(m.company, m);
  }
  const want = ids ? new Set(ids) : null;
  const catSet = categories && categories.length ? new Set(categories) : null;
  const custom = new Set();
  const rows = [];
  for (const c of store.all('company', true).values()) {
    if (want && !want.has(c.id)) continue;
    if (catSet && !catSet.has(c.category)) continue;
    const ctry = Countries.lookup(c.country);
    let lat = c.lat, lon = c.lon;
    if (lat == null) { const p = places.get(placeKey(c)); if (p && p.lat != null) { lat = p.lat; lon = p.lon; } }
    const r = {
      _cat: c.category, id: c.id, category: (cats.get(c.category) || {}).name || '', name: c.name, contact: c.contact, email: c.email, phone: c.phone,
      website: c.website, type: c.type, address: c.address, city: c.city, county: c.county, country: ctry ? ctry.name : c.country,
      continent: ctry ? ctry.continent : '', subregion: ctry ? ctry.sub : '', lat, lon, maps: c.maps,
    };
    for (const [k, v] of Object.entries(c)) if (k.startsWith('x:')) { custom.add(k.slice(2)); r['x:' + k.slice(2)] = v; }
    if (history) {
      const o = lastOut.get(c.id), i = lastIn.get(c.id);
      r.status = STATUS_LABEL[c.status || 'new'] || c.status;
      r.sent_by = o ? o.sentBy || o.from : '';
      r.sent_at = o ? iso(o.at) : '';
      r.replied_at = i ? iso(i.at) : '';
      r.outcome = c.status === 'potential' ? 'Potential sale' : c.status === 'notinterested' ? 'Not interested' : '';
      r.outcome_by = r.outcome && c._by.status ? c._by.status.user + ' · ' + iso(wallOf(c._by.status.hlc)) : '';
      r.do_not_contact = c.dnc ? 'yes' : '';
      r.scheduled = c.schedule && c.schedule.at ? iso(c.schedule.at) : '';
    }
    rows.push(r);
  }
  rows.sort((a, b) => (a.category || '').localeCompare(b.category || '') || (a.name || '').localeCompare(b.name || ''));
  const cols = [...BASE, ...[...custom].sort().map(k => ['x:' + k, k]), ...(history ? OUTREACH : [])];
  return { rows, cols };
}

const cell = v => (v === undefined || v === null ? '' : v);
function sheetOf(rows, cols) {
  return XLSX.utils.aoa_to_sheet([cols.map(c => c[1]), ...rows.map(r => cols.map(([k]) => cell(r[k])))]);
}
const safeSheet = (n, used) => {
  let s = String(n || 'Sheet').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || 'Sheet';
  let i = 2; const b = s; while (used.has(s)) s = (b.slice(0, 28) + ' ' + i++).slice(0, 31);
  used.add(s); return s;
};
function groups(rows) { const g = new Map(); for (const r of rows) { if (!g.has(r.category)) g.set(r.category, []); g.get(r.category).push(r); } return g; }

function csvOf(rows, cols) {
  const q = v => { v = String(cell(v)); return /[",\n\r;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  return '﻿' + [cols.map(c => q(c[1])), ...rows.map(r => cols.map(([k]) => q(r[k])))].map(l => l.join(',')).join('\r\n') + '\r\n';
}

// SQL column names: lower snake case, unique.
function sqlCols(cols) {
  const used = new Set();
  return cols.map(([k, label]) => {
    let n = (k.startsWith('x:') ? 'x_' + label : k).toLowerCase().normalize('NFKD').replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'col';
    let b = n, i = 2; while (used.has(n)) n = b + '_' + i++;
    used.add(n); return n;
  });
}
const NUM = new Set(['lat', 'lon']);
function sqlScript(rows, cols, dialect) {
  const names = sqlCols(cols);
  const qi = n => (dialect === 'mysql' ? '`' + n + '`' : '"' + n + '"');
  const lit = (v, k) => {
    if (v === undefined || v === null || v === '') return 'NULL';
    if (NUM.has(k) && Number.isFinite(+v)) return String(+v);
    const s = String(v).replace(/'/g, "''");
    return "'" + (dialect === 'mysql' ? s.replace(/\\/g, '\\\\') : s) + "'";
  };
  const out = [];
  out.push(`-- Devil's Detail export, ${new Date().toISOString()} · ${rows.length} companies`);
  if (dialect === 'mysql') out.push('SET NAMES utf8mb4;');
  out.push(`DROP TABLE IF EXISTS ${qi('companies')};`);
  out.push(`CREATE TABLE ${qi('companies')} (\n  ${qi('id')} VARCHAR(40) PRIMARY KEY,\n` + names.map((n, i) => `  ${qi(n)} ${NUM.has(cols[i][0]) ? (dialect === 'pg' ? 'DOUBLE PRECISION' : 'DOUBLE') : 'TEXT'}`).join(',\n') + `\n)${dialect === 'mysql' ? ' DEFAULT CHARSET=utf8mb4' : ''};`);
  if (dialect === 'pg') {
    const esc = v => (v === undefined || v === null || v === '' ? '\\N' : String(v).replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\n/g, '\\n').replace(/\r/g, '\\r'));
    out.push(`COPY "companies" ("id", ${names.map(n => '"' + n + '"').join(', ')}) FROM stdin;`);
    for (const r of rows) out.push([r.id, ...cols.map(([k]) => r[k])].map(esc).join('\t'));
    out.push('\\.');
  } else {
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200);
      out.push(`INSERT INTO ${qi('companies')} (${qi('id')}, ${names.map(qi).join(', ')}) VALUES\n` + chunk.map(r => '(' + [lit(r.id), ...cols.map(([k]) => lit(r[k], k))].join(', ') + ')').join(',\n') + ';');
    }
  }
  return out.join('\n') + '\n';
}

function sqliteDb(file, rows, cols) {
  const Database = require('better-sqlite3');
  if (fs.existsSync(file)) fs.unlinkSync(file);
  const db = new Database(file);
  const names = sqlCols(cols);
  db.exec(`CREATE TABLE companies ("id" TEXT PRIMARY KEY, ${names.map((n, i) => `"${n}" ${NUM.has(cols[i][0]) ? 'REAL' : 'TEXT'}`).join(', ')})`);
  const ins = db.prepare(`INSERT INTO companies VALUES (${['?', ...names.map(() => '?')].join(', ')})`);
  db.transaction(() => { for (const r of rows) ins.run(r.id, ...cols.map(([k]) => { const v = r[k]; return v === undefined || v === '' ? null : NUM.has(k) ? +v : String(v); })); })();
  db.close();
}

async function pushPostgres(conn, rows, cols, table = 'companies') {
  const { Client } = require('pg');
  const client = new Client({ connectionString: conn, connectionTimeoutMillis: 15000 });
  await client.connect();
  try {
    const t = String(table || 'companies').replace(/[^\w]/g, '_').slice(0, 60) || 'companies';
    const names = sqlCols(cols);
    await client.query('BEGIN');
    await client.query(`DROP TABLE IF EXISTS "${t}"`);
    await client.query(`CREATE TABLE "${t}" ("id" TEXT PRIMARY KEY, ${names.map((n, i) => `"${n}" ${NUM.has(cols[i][0]) ? 'DOUBLE PRECISION' : 'TEXT'}`).join(', ')})`);
    const per = Math.max(1, Math.floor(30000 / (names.length + 1)));
    for (let i = 0; i < rows.length; i += per) {
      const chunk = rows.slice(i, i + per);
      const vals = []; const ph = [];
      chunk.forEach((r, j) => {
        const row = [r.id, ...cols.map(([k]) => { const v = r[k]; return v === undefined || v === '' ? null : NUM.has(k) ? +v : String(v); })];
        ph.push('(' + row.map((_, x) => '$' + (j * row.length + x + 1)).join(', ') + ')');
        vals.push(...row);
      });
      await client.query(`INSERT INTO "${t}" ("id", ${names.map(n => '"' + n + '"').join(', ')}) VALUES ${ph.join(', ')}`, vals);
    }
    await client.query('COMMIT');
    return { table: t, rows: rows.length };
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { await client.end().catch(() => {}); }
}

// Writes the export. opts: { format, file, split ('combined' | 'per-category'), ids, categories, history }.
// Per-category CSV writes one file per category next to the chosen name.
function write(store, opts) {
  const { rows, cols } = collect(store, opts);
  const f = opts.file;
  const files = [];
  switch (opts.format) {
    case 'xlsx': {
      const wb = XLSX.utils.book_new(); const used = new Set();
      if (opts.split === 'per-category') for (const [cat, list] of groups(rows)) XLSX.utils.book_append_sheet(wb, sheetOf(list, cols.filter(c => c[0] !== 'category')), safeSheet(cat, used));
      else XLSX.utils.book_append_sheet(wb, sheetOf(rows, cols), 'Companies');
      if (!wb.SheetNames.length) XLSX.utils.book_append_sheet(wb, sheetOf([], cols), 'Companies');
      XLSX.writeFile(wb, f); files.push(f); break;
    }
    case 'csv': {
      if (opts.split === 'per-category') {
        const base = f.replace(/\.csv$/i, '');
        for (const [cat, list] of groups(rows)) { const p = `${base} - ${String(cat).replace(/[\\/:*?"<>|]/g, ' ').trim()}.csv`; fs.writeFileSync(p, csvOf(list, cols)); files.push(p); }
        if (!files.length) { fs.writeFileSync(f, csvOf([], cols)); files.push(f); }
      } else { fs.writeFileSync(f, csvOf(rows, cols)); files.push(f); }
      break;
    }
    case 'sql': fs.writeFileSync(f, sqlScript(rows, cols, 'generic')); files.push(f); break;
    case 'mysql': fs.writeFileSync(f, sqlScript(rows, cols, 'mysql')); files.push(f); break;
    case 'pgsql': fs.writeFileSync(f, sqlScript(rows, cols, 'pg')); files.push(f); break;
    case 'sqlite': sqliteDb(f, rows, cols); files.push(f); break;
    case 'json': {
      const out = rows.map(r => { const o = { id: r.id }; for (const [k, l] of cols) if (r[k] !== undefined && r[k] !== '') o[k.startsWith('x:') ? l : k] = r[k]; return o; });
      fs.writeFileSync(f, JSON.stringify({ exported: new Date().toISOString(), count: out.length, companies: out }, null, 2)); files.push(f); break;
    }
    default: throw new Error('Unknown format ' + opts.format);
  }
  return { files, rows: rows.length };
}

// HTML report for the PDF export (a table plus the map picture).
function reportHtml(store, opts, mapPng) {
  const { rows, cols } = collect(store, opts);
  const show = cols.filter(([k]) => ['category', 'name', 'contact', 'email', 'phone', 'city', 'country', 'status', 'sent_by', 'replied_at', 'outcome'].includes(k));
  const e = s => String(cell(s)).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const counts = {}; for (const r of rows) counts[r.status || ''] = (counts[r.status || ''] || 0) + 1;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body{font:10px "Segoe UI",sans-serif;color:#111;margin:0}h1{font-size:18px;margin:0 0 4px}.m{color:#555;margin-bottom:10px}
    img{width:100%;border:1px solid #ccc;margin-bottom:10px}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #ddd;padding:3px 5px;text-align:left;vertical-align:top}
    th{background:#eee}tr{page-break-inside:avoid}</style></head><body>
    <h1>Devil's Detail · ${e(opts.title || 'Companies')}</h1>
    <div class="m">${rows.length.toLocaleString()} companies · exported ${new Date().toLocaleString()}${opts.history ? ' · ' + Object.entries(counts).filter(([k]) => k).map(([k, n]) => `${e(k)}: ${n}`).join(' · ') : ''}</div>
    ${mapPng ? `<img src="data:image/png;base64,${mapPng.toString('base64')}">` : ''}
    <table><thead><tr>${show.map(c => `<th>${e(c[1])}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(r => `<tr>${show.map(([k]) => `<td>${e(r[k])}</td>`).join('')}</tr>`).join('')}
    </tbody></table></body></html>`;
}

module.exports = { collect, write, pushPostgres, reportHtml, sqlScript, csvOf, STATUS_LABEL };
