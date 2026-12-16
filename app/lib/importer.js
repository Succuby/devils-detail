// Excel / CSV import: read a workbook, guess which column is which, and write the rows as ops.
// File name = category. Same company (same category + name + city) always gets the same id, so
// re-importing merges, and two PCs importing the same file converge on the same records.
const path = require('path');
const crypto = require('crypto');
const XLSX = require('xlsx');
const Countries = require('./countries');

// Order matters: "Contact email" is an email and "Contact number" a phone, not a contact name.
const FIELDS = [
  ['email', 'Email', /e-?mail/i],
  ['phone', 'Phone', /phone|tel\b|telefon|mobile|contact number|^number$/i],
  ['website', 'Website', /web|site|url|link/i],
  ['contact', 'Contact name', /contact\s*(name|person)?$|person|^name$|^contact name/i],
  ['name', 'Company', /company|business|firm|organi[sz]ation|^name of|^denumire|^nume/i],
  ['country', 'Country', /country|^land$|^tara$|^ţara$|^țara$/i],
  ['county', 'County', /county|region|state|province|jude[tţț]|district|bundesland/i],
  ['city', 'City', /city|town|locality|^ort$|^oras|municipality|village/i],
  ['address', 'Address', /address|street|adres|stra[sß]e|^addr/i],
  ['type', 'Business type', /^category$|type|industry|sector|activity/i],
];
const FIELD_LABELS = Object.fromEntries(FIELDS.map(([k, l]) => [k, l]));

const sha = (s, n = 16) => crypto.createHash('sha1').update(s).digest('hex').slice(0, n);
const clean = v => (v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim());
const norm = s => Countries.norm(s);

function categoryNameFromFile(file) {
  return path.basename(file).replace(/\.(xlsx|xlsm|xls|csv)$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function categoryId(name) { return 'c' + sha(norm(name), 12); }
function placeKey(c) { return [norm(c.country), norm(c.county), norm(c.city)].join('|'); }

function read(buf) {
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: true });
  const sheets = wb.SheetNames.map(name => {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', raw: false });
    // Header = first row with at least two filled cells.
    let h = rows.findIndex(r => r.filter(c => clean(c)).length >= 2);
    if (h < 0) h = 0;
    const headers = (rows[h] || []).map((c, i) => clean(c) || 'Column ' + (i + 1));
    return { name, headers, rows: rows.slice(h + 1), rowCount: rows.length - h - 1 };
  });
  return sheets;
}

function detect(headers) {
  const mapping = {};
  const used = new Set();
  for (const h of headers) {
    const hit = FIELDS.find(([k, , re]) => !used.has(k) && re.test(h));
    if (hit) { mapping[h] = hit[0]; used.add(hit[0]); } else mapping[h] = 'x:' + h;
  }
  return mapping;
}

// Picks the sheet that looks most like a company list (most mapped columns, then most rows).
function bestSheet(sheets) {
  let best = sheets[0], score = -1;
  for (const s of sheets) {
    const m = detect(s.headers);
    const sc = Object.values(m).filter(v => !v.startsWith('x:')).length * 100000 + s.rowCount;
    if (sc > score) { score = sc; best = s; }
  }
  return best;
}

// Turns raw sheet rows into clean records. Skips note rows (only one cell filled, no place, no contact).
function toRecords(sheet, mapping) {
  const out = [];
  for (const row of sheet.rows) {
    const rec = {};
    sheet.headers.forEach((h, i) => {
      const key = mapping[h];
      if (!key || key === 'skip') return;
      const v = clean(row[i]);
      if (v) rec[key] = v;
    });
    const filled = Object.keys(rec).length;
    if (!filled || (filled === 1 && !rec.email && !rec.phone) || (!rec.name && !rec.email)) continue;
    if (!rec.city && !rec.country && !rec.address && !rec.email && !rec.phone) continue;
    // Email: keep the address; anything else ("Not listed", "See website") becomes a note.
    if (rec.email) {
      const m = rec.email.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
      if (m) rec.email = m[0].toLowerCase(); else { rec['x:Email note'] = rec.email; delete rec.email; }
    }
    // Google Maps listing links are not the company's website.
    if (rec.website && /google\.[a-z.]+\/maps|maps\.google\.|goo\.gl\/maps/i.test(rec.website)) { rec.maps = rec.website; delete rec.website; }
    out.push(rec);
  }
  return out;
}

// Writes records as ops. Only fields that differ from what is stored are written (re-imports stay small).
function importRecords(store, { categoryName, fileHash, fileName, sheetName, mapping, records }) {
  const cid = categoryId(categoryName);
  const cats = store.all('category');
  const existing = store.all('company');
  const byEmail = new Map();
  for (const c of existing.values()) if (c.category === cid && c.email) byEmail.set(c.email, c.id);

  const changes = [];
  const cat = cats.get(cid);
  if (!cat) {
    changes.push(['category', cid, 'name', categoryName]);
    changes.push(['category', cid, 'shape', cats.size % 6]);
    changes.push(['category', cid, 'createdAt', new Date().toISOString()]);
  }
  changes.push(['category', cid, 'file', { hash: fileHash, name: fileName, sheet: sheetName, mapping, at: new Date().toISOString(), rows: records.length }]);

  const seen = new Map();
  let added = 0, updated = 0, dups = 0;
  for (const rec of records) {
    const key = norm(rec.name || rec.email) + '|' + norm(rec.city);
    let id = 'p' + sha(cid + '|' + key);
    if (seen.has(id)) { dups++; id = 'p' + sha(cid + '|' + key + '|' + seen.get(id)); rec.dup = true; }
    seen.set(id, (seen.get(id) || 0) + 1);
    if (!existing.has(id) && rec.email && byEmail.has(rec.email)) id = byEmail.get(rec.email);
    const old = existing.get(id);
    rec.category = cid;
    let changed = false;
    for (const [f, v] of Object.entries(rec)) {
      if (old && JSON.stringify(old[f]) === JSON.stringify(v)) continue;
      changes.push(['company', id, f, v]);
      changed = true;
    }
    if (!old) { changes.push(['company', id, 'status', 'new']); added++; } else if (changed) updated++;
  }
  store.write(changes);
  return { categoryId: cid, categoryName, added, updated, dups, total: records.length };
}

module.exports = { read, detect, bestSheet, toRecords, importRecords, categoryNameFromFile, categoryId, placeKey, FIELDS, FIELD_LABELS };
