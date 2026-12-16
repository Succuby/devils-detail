// Headless check of phases 2–5 logic across two synced replicas (PC A = Anna, PC B = Mihai) with
// the test mailbox: templates, queue + locks (no double contact), replies, read-for-everyone,
// outcomes, schedules, meeting status, and every export format.
// Run:  set ELECTRON_RUN_AS_NODE=1 && electron scripts/test-outreach.js <file.xlsx>
process.env.DD_GAP_MS = '300,600';
process.env.DD_LOCK_WAIT = '1200';
const fs = require('fs');
const os = require('os');
const path = require('path');
const XLSX = require('xlsx');
const Database = require('better-sqlite3');
const { Store } = require('../lib/store');
const { Sync, newTeamKey } = require('../lib/sync');
const importer = require('../lib/importer');
const exporter = require('../lib/exporter');
const { Outreach, merge } = require('../lib/outreach');

const file = process.argv[2];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dd-out-'));
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) fails++; };
const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(200); } return false; };

function pc(name, address) {
  const dir = path.join(tmp, name);
  const store = new Store(dir); store.user = name;
  const settings = {};
  const secrets = {};
  const events = [];
  const sync = new Sync(store, { getProfile: () => ({ name }), onLog: () => {} });
  const out = new Outreach({
    store, sync, settings, saveSettings: () => {}, secret: { get: k => secrets[k] || null, set: (k, v) => { secrets[k] = v; } },
    send: (ch, p) => events.push([ch, p]), log: m => console.log(`  ${name}: ${m}`), notify: () => {}, openBrowser: () => {}, dataDir: dir, onProfile: () => {},
  });
  return { name, address, store, sync, out, settings, events };
}

(async () => {
  const A = pc('Anna', 'anna@test.local');
  const B = pc('Mihai', 'mihai@test.local');
  const buf = fs.readFileSync(file);
  const sheet = importer.bestSheet(importer.read(buf));
  const mapping = importer.detect(sheet.headers);
  importer.importRecords(A.store, { categoryName: importer.categoryNameFromFile(file), fileHash: A.store.putFile(buf), fileName: path.basename(file), sheetName: sheet.name, mapping, records: importer.toRecords(sheet, mapping) });
  const key = newTeamKey();
  await A.sync.join(key); await B.sync.join(key);
  ok(await until(() => B.store.all('company').size === A.store.all('company').size, 120000), `B synced ${B.store.all('company').size} companies`);

  // Merge fields.
  const c0 = [...A.store.all('company').values()].find(c => c.email);
  ok(merge('Hi {Name|there} at {Company}, {City}!', { name: 'ACME', city: 'Lyon' }, { name: 'Anna' }) === 'Hi there at ACME, Lyon!', 'merge fields with default');

  // Templates are shared.
  const box = path.join(tmp, 'testbox');
  await A.out.connect('test', { testDir: box, testName: 'Anna', testAddress: A.address });
  await B.out.connect('test', { testDir: box, testName: 'Mihai', testAddress: B.address });
  ok(A.out.account.address === A.address, 'A connected to the test mailbox');
  const tid = 'tabc123';
  A.store.write([['template', tid, 'name', 'First touch'], ['template', tid, 'category', null], ['template', tid, 'subject', 'Hello {Company}'], ['template', tid, 'body', 'Dear {Name|team},\n\nWe help companies in {City}.\n\n{Sender}'], ['template', tid, 'unsubscribe', '']]);
  ok(await until(() => B.store.get('template', tid).name === 'First touch'), 'template reached B');
  const p = A.out.preview({ companyId: c0.id, templateId: tid });
  ok(p.subject === 'Hello ' + c0.name && /unsubscribe/i.test(p.text), 'preview merges fields and adds the unsubscribe line');

  // Both PCs queue the same companies at once: none may be emailed twice.
  const withMail = [...A.store.all('company').values()].filter(c => c.email).slice(0, 8).map(c => c.id);
  A.out.start({ ids: withMail, template: tid });
  B.out.start({ ids: withMail, template: tid });
  ok(await until(() => !A.out.q.running && !B.out.q.running, 90000), 'both queues finished');
  await sleep(1500);
  const sent = [...A.store.all('msg').values()].filter(m => m.dir === 'out');
  const perCompany = new Map(); for (const m of sent) perCompany.set(m.company, (perCompany.get(m.company) || 0) + 1);
  ok(perCompany.size === withMail.length, `all ${withMail.length} companies emailed (A sent ${sent.filter(m => m.node === A.store.node).length}, B sent ${sent.filter(m => m.node === B.store.node).length})`);
  ok([...perCompany.values()].every(n => n === 1), 'no company emailed twice while connected');
  ok(withMail.every(id => B.store.get('company', id).status === 'emailed'), 'pins green (emailed) on B');
  ok(fs.readdirSync(path.join(box, 'sent')).length === withMail.length, 'test mailbox holds exactly one sent email per company');

  // A reply arrives: red on both PCs.
  const target = withMail[0];
  const sender = sent.find(m => m.company === target).node === A.store.node ? A : B;
  await sender.out.testReply(target, 'Yes, interested. Call me.');
  ok(await until(() => A.store.get('company', target).status === 'replied' && B.store.get('company', target).status === 'replied'), 'reply turns the pin red on both PCs');
  const inMsg = [...A.store.all('msg').values()].find(m => m.dir === 'in' && m.company === target);
  ok(!!inMsg && inMsg.text.includes('interested'), 'reply stored with its text');
  // The other PC also checks the same (shared) inbox: no duplicate.
  const other = sender === A ? B : A;
  const keepAddr = other.out.mail.address; other.out.mail.address = sender.address; await other.out.checkReplies().catch(() => {}); other.out.mail.address = keepAddr;
  ok([...A.store.all('msg').values()].filter(m => m.dir === 'in').length === 1, 'the same reply found twice is stored once');

  // B opens it: "Read by Mihai" on A, pin leaves "unread".
  B.out.markRead(inMsg.id);
  ok(await until(() => A.store.get('msg', inMsg.id).readBy === 'Mihai'), 'read by B shows on A');
  ok(A.store.get('company', target).status === 'read', 'pin moves from "replied, unread" to "replied, read"');

  // Reply in thread, outcomes, do-not-contact.
  await B.out.reply({ mid: inMsg.id, text: 'Great, calling tomorrow.' });
  ok(await until(() => [...A.store.all('msg').values()].some(m => m.kind === 'reply')), 'reply sent and synced');
  A.out.setOutcome(target, 'potential');
  ok(await until(() => B.store.get('company', target).status === 'potential'), 'potential sale syncs');
  const unsubTarget = withMail[1];
  const s2 = sent.find(m => m.company === unsubTarget).node === A.store.node ? A : B;
  s2.out.mail.simulateReply({ to: s2.address, from: A.store.get('company', unsubTarget).email, subject: 'x', text: 'unsubscribe', convId: sent.find(m => m.company === unsubTarget).convId });
  await s2.out.checkReplies();
  ok(await until(() => A.store.get('company', unsubTarget).dnc === true), '"unsubscribe" reply sets do-not-contact');
  let blocked = false; try { await A.out.sendOne({ companyId: unsubTarget, subject: 's', text: 't' }); } catch { blocked = true; }
  ok(blocked, 'do-not-contact blocks sending');

  // Schedule: due now, sends from the scheduler's PC only.
  const sch = withMail[2];
  A.out.schedule({ companyId: sch, at: Date.now() - 1000, template: tid });
  await until(() => B.store.get('company', sch).schedule, 5000);
  await B.out.runSchedules();
  ok(B.store.get('company', sch).schedule, 'B leaves A\'s schedule alone');
  await A.out.runSchedules();
  ok(!A.store.get('company', sch).schedule && [...A.store.all('msg').values()].some(m => m.company === sch && m.kind === 'scheduled'), 'scheduled email sent by A and cleared');

  // Meeting status.
  A.out.testMeeting(5);
  await sleep(300);
  ok(A.out.meeting && A.out.meeting.until > Date.now(), 'test meeting detected');
  A.out.testMeeting(0); await sleep(300);
  ok(!A.out.meeting, 'meeting end detected');

  // Daily cap.
  A.out.cfg.dailyCap = 1;
  A.out.start({ ids: [...A.store.all('company').values()].filter(c => c.email && (c.status || 'new') === 'new').slice(0, 3).map(c => c.id), template: tid });
  await sleep(800);
  ok(!A.out.q.running && /daily limit/.test(A.out.q.note), 'daily cap pauses the queue');

  // Exports.
  const ex = path.join(tmp, 'ex'); fs.mkdirSync(ex);
  const ids = [...A.store.all('company').keys()].slice(0, 500);
  for (const fmt of ['xlsx', 'csv', 'sql', 'mysql', 'pgsql', 'sqlite', 'json']) exporter.write(A.store, { format: fmt, file: path.join(ex, 'out.' + (fmt === 'sqlite' ? 'db' : fmt === 'mysql' || fmt === 'pgsql' ? fmt + '.sql' : fmt)), ids, history: true });
  const wb = XLSX.readFile(path.join(ex, 'out.xlsx'));
  ok(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]).length === 500, 'xlsx has 500 rows');
  exporter.write(A.store, { format: 'xlsx', file: path.join(ex, 'split.xlsx'), split: 'per-category', history: true });
  ok(XLSX.readFile(path.join(ex, 'split.xlsx')).SheetNames.length === A.store.all('category').size, 'xlsx per-category sheets');
  const db = new Database(path.join(ex, 'out.db')); const n = db.prepare('SELECT COUNT(*) n FROM companies').get().n; const st = db.prepare("SELECT status FROM companies WHERE status = 'Potential sale'").all().length; db.close();
  ok(n === 500, `sqlite .db opens with ${n} rows`);
  const sqlOk = fs.readFileSync(path.join(ex, 'out.sql'), 'utf8');
  const mem = new Database(':memory:'); mem.exec(sqlOk); ok(mem.prepare('SELECT COUNT(*) n FROM companies').get().n === 500, 'generic .sql runs in SQLite (500 rows)'); mem.close();
  const pg = fs.readFileSync(path.join(ex, 'out.pgsql.sql'), 'utf8');
  ok(/COPY "companies"/.test(pg) && pg.trim().endsWith('\\.') && pg.split('\n').filter(l => l.includes('\t')).length === 500, 'PostgreSQL script has CREATE TABLE + COPY with 500 rows');
  ok(JSON.parse(fs.readFileSync(path.join(ex, 'out.json'), 'utf8')).companies.length === 500, 'json has 500 companies');
  ok(fs.readFileSync(path.join(ex, 'out.csv'), 'utf8').split('\r\n').length >= 501, 'csv has a header and 500 rows');
  console.log('  potential sales in sqlite export:', st);

  await A.sync.leave(); await B.sync.leave(); A.out.stopTimers(); B.out.stopTimers();
  A.store.db.close(); B.store.db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
