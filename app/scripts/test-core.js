// Headless check of the core: import a spreadsheet into replica A, sync it to replica B over
// Hyperswarm, edit on B, and confirm both converge. Optionally geocode a few places live.
// Run:  set ELECTRON_RUN_AS_NODE=1 && electron scripts/test-core.js <file.xlsx> [--geo]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../lib/store');
const { Sync, newTeamKey } = require('../lib/sync');
const { Geocoder } = require('../lib/geocoder');
const importer = require('../lib/importer');

const file = process.argv[2];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dd-test-'));
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1; };

(async () => {
  const A = new Store(path.join(tmp, 'A')); A.user = 'Anna';
  const B = new Store(path.join(tmp, 'B')); B.user = 'Mihai';

  let t = Date.now();
  const buf = fs.readFileSync(file);
  const sheets = importer.read(buf);
  const sheet = importer.bestSheet(sheets);
  const mapping = importer.detect(sheet.headers);
  console.log('sheet', sheet.name, 'rows', sheet.rowCount, '\nmapping', mapping);
  const recs = importer.toRecords(sheet, mapping);
  const res = importer.importRecords(A, { categoryName: importer.categoryNameFromFile(file), fileHash: A.putFile(buf), fileName: path.basename(file), sheetName: sheet.name, mapping, records: recs });
  console.log('import', res, (Date.now() - t) + 'ms');
  ok(res.added === recs.length, `all ${recs.length} records added`);
  const opsA = A.db.prepare('SELECT COUNT(*) n FROM ops').get().n;
  console.log('ops in A', opsA);

  // Re-import: nothing should change.
  const again = importer.importRecords(A, { categoryName: importer.categoryNameFromFile(file), fileHash: A.putFile(buf), fileName: path.basename(file), sheetName: sheet.name, mapping, records: importer.toRecords(sheet, mapping) });
  ok(again.added === 0 && again.updated === 0, 're-import merges (0 new, 0 updated)');

  const sample = [...A.all('company').values()][0];
  console.log('sample company', sample);

  // Sync A <-> B.
  const key = newTeamKey();
  const sa = new Sync(A, { getProfile: () => ({ name: 'Anna' }), onLog: m => console.log('  A:', m) });
  const sb = new Sync(B, { getProfile: () => ({ name: 'Mihai' }), onLog: m => console.log('  B:', m) });
  t = Date.now();
  await sa.join(key); await sb.join(key);
  const target = A.db.prepare('SELECT COUNT(*) n FROM ops').get().n;
  for (let i = 0; i < 120; i++) {
    const n = B.db.prepare('SELECT COUNT(*) n FROM ops').get().n;
    if (n >= target) break;
    await sleep(1000);
  }
  const nB = B.db.prepare('SELECT COUNT(*) n FROM ops').get().n;
  ok(nB === target, `B received all ${target} ops in ${((Date.now() - t) / 1000).toFixed(1)}s`);
  ok(B.all('company').size === A.all('company').size, `B has ${B.all('company').size} companies`);

  // Live edit on B shows on A; concurrent edits resolve last-writer-wins.
  B.write([['company', sample.id, 'status', 'emailed']]);
  await sleep(1500);
  ok(A.get('company', sample.id).status === 'emailed', 'edit on B reached A live');
  ok(A.get('company', sample.id)._by.status.user === 'Mihai', 'edit stamped with the author name');
  A.write([['company', sample.id, 'x:Note', 'from A']]);
  B.write([['company', sample.id, 'x:Note', 'from B']]);
  await sleep(1500);
  ok(A.get('company', sample.id)['x:Note'] === B.get('company', sample.id)['x:Note'], 'concurrent edits converge: ' + A.get('company', sample.id)['x:Note']);
  ok(A.history('company', sample.id, 'x:Note').length === 2, 'history keeps the overwritten value');

  // Offline catch-up: B leaves, both edit, B rejoins.
  await sb.leave();
  A.write([['company', sample.id, 'contact', 'Offline edit A']]);
  const other = [...A.all('company').values()][1];
  B.write([['company', other.id, 'contact', 'Offline edit B']]);
  await sb.join(key);
  for (let i = 0; i < 60; i++) { if (B.get('company', sample.id).contact === 'Offline edit A' && A.get('company', other.id).contact === 'Offline edit B') break; await sleep(1000); }
  ok(B.get('company', sample.id).contact === 'Offline edit A' && A.get('company', other.id).contact === 'Offline edit B', 'offline edits converge both ways after reconnect');
  ok(!!(await sb.fetchFile(A.all('category').values().next().value.file.hash)), 'source Excel file fetched from peer by hash');

  if (process.argv.includes('--geo')) {
    const g = new Geocoder(A, {});
    const todo = g.todo();
    console.log('places to locate:', todo.length);
    for (const p of todo.slice(0, 4)) { const r = await g.lookup(p); console.log('  ', p.city, p.county, p.country, '->', r); }
  }
  await sa.leave(); await sb.leave();
  A.db.close(); B.db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('done');
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
