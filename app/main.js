// Devil's Detail: main process. Owns the local replica (SQLite op-log), team sync, Excel import,
// geocoding, mail/outreach, exports and chat; the window only draws. Data folder:
// %APPDATA%\devils-detail (DD_DATA_DIR overrides, which is how two instances run side by side).
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, protocol, net, Notification, session, Menu } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DATA = process.env.DD_DATA_DIR || path.join(app.getPath('appData'), 'devils-detail');
fs.mkdirSync(DATA, { recursive: true });
app.setPath('userData', DATA);
if (process.env.DD_DATA_DIR) app.setName('devils-detail-' + path.basename(DATA));
app.setAppUserModelId('DevilsDetail');
protocol.registerSchemesAsPrivileged([{ scheme: 'ddfile', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

process.on('uncaughtException', e => crashLog('uncaught ' + (e && e.stack || e)));
process.on('unhandledRejection', e => crashLog('unhandled ' + (e && e.stack || e)));
function crashLog(what) { try { fs.appendFileSync(path.join(DATA, 'crash.log'), `${new Date().toISOString()} ${what}\n`); } catch { /* ignore */ } console.error(what); }

const { Store } = require('./lib/store');
const { Sync, newTeamKey, validKey } = require('./lib/sync');
const { Geocoder } = require('./lib/geocoder');
const importer = require('./lib/importer');
const exporter = require('./lib/exporter');
const { Outreach } = require('./lib/outreach');

// ---------------------------------------------------------------- personal settings (never synced)
const SETTINGS = path.join(DATA, 'settings.json');
let settings = {};
try { settings = JSON.parse(fs.readFileSync(SETTINGS, 'utf8')); } catch { settings = {}; }
let saveTimer = null;
function saveSettings() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 300); }
function saveNow() { clearTimeout(saveTimer); try { fs.writeFileSync(SETTINGS + '.tmp', JSON.stringify(settings, null, 2)); fs.renameSync(SETTINGS + '.tmp', SETTINGS); } catch (e) { crashLog('settings ' + e.message); } }
const canEncrypt = () => { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } };
const secret = {
  get(k) {
    const s = (settings.secrets || {})[k]; if (!s) return null;
    try { return s.enc ? safeStorage.decryptString(Buffer.from(s.v, 'base64')) : s.v; } catch { return null; }
  },
  set(k, v) {
    settings.secrets = settings.secrets || {};
    if (v == null) delete settings.secrets[k];
    else settings.secrets[k] = canEncrypt() ? { enc: true, v: safeStorage.encryptString(String(v)).toString('base64') } : { enc: false, v: String(v) };
    saveSettings();
  },
};
function teamKey() {
  if (!settings.teamKey) return null;
  try { return settings.teamKeyEnc && canEncrypt() ? safeStorage.decryptString(Buffer.from(settings.teamKey, 'base64')) : settings.teamKey; } catch { return null; }
}
function setTeamKey(k) {
  if (!k) { delete settings.teamKey; delete settings.teamKeyEnc; }
  else if (canEncrypt()) { settings.teamKey = safeStorage.encryptString(k).toString('base64'); settings.teamKeyEnc = true; }
  else { settings.teamKey = k; settings.teamKeyEnc = false; }
  saveNow();
}

function defaultName() { const u = os.userInfo().username || 'User'; return u.charAt(0).toUpperCase() + u.slice(1); }

let store, sync, geo, outreach, win;
const log = [];
function addLog(msg) { const line = { at: Date.now(), msg }; log.push(line); if (log.length > 300) log.shift(); send('log', line); }
function send(ch, payload) { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); }

// The username is the mail account's display name once a mailbox is connected (PRD §3).
function profile() {
  const acc = outreach && outreach.account;
  const m = outreach && outreach.meeting;
  return {
    name: (acc && acc.name) || settings.name || defaultName(),
    email: acc ? acc.address : '',
    mailboxes: acc ? acc.mailboxes || [] : [],
    meetingUntil: m ? m.until : 0,
    meeting: m ? 'In a meeting' : '',
    status: m ? 'In a meeting until ' + new Date(m.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '',
  };
}
function profileChanged() { store.user = profile().name; if (sync) { sync.profileChanged(); send('peers', sync.online); } }

// ---------------------------------------------------------------- data for the window
const wallOf = hlc => Number(String(hlc || '').split('-')[0]) || 0;
function snapshot() {
  const places = store.all('place');
  const cats = [...store.all('category').values()].map(c => ({ id: c.id, name: c.name, shape: c.shape || 0, color: c.color || null, file: c.file ? { name: c.file.name, at: c.file.at, rows: c.file.rows, hash: c.file.hash } : null }));
  const companies = [];
  const OWN = new Set(['id', 'category', 'status', '_deleted', '_by']);
  for (const c of store.all('company', true).values()) {
    if (!c.category) continue;
    const o = { id: c.id, category: c.category, status: c.status || 'new', x: {}, pk: importer.placeKey(c) };
    for (const [k, v] of Object.entries(c)) {
      if (k.startsWith('x:')) o.x[k.slice(2)] = v;
      else if (!OWN.has(k)) o[k] = v;
    }
    const sb = c._by.status; if (sb) { o.statusBy = sb.user; o.statusAt = wallOf(sb.hlc); }
    const eb = Object.entries(c._by).sort((a, b) => b[1].hlc.localeCompare(a[1].hlc))[0];
    if (eb) { o.editedBy = eb[1].user; o.editedAt = wallOf(eb[1].hlc); }
    if (c.lat != null && c.lon != null) { o.geo = 'manual'; }
    else {
      const p = places.get(importer.placeKey(c));
      if (p && p.lat != null) { o.lat = p.lat; o.lon = p.lon; o.geo = 'ok'; }
      else o.geo = p && p.status === 'failed' ? 'failed' : 'pending';
    }
    companies.push(o);
  }
  return { categories: cats, companies };
}
function messages() {
  const out = [];
  for (const m of store.all('msg').values()) {
    if (!m.company) continue;
    out.push({ id: m.id, company: m.company, dir: m.dir, kind: m.kind, from: m.from, fromName: m.fromName, to: m.to, subject: m.subject, preview: String(m.text || '').replace(/\s+/g, ' ').slice(0, 240), at: m.at, sentBy: m.sentBy, node: m.node, readBy: m.readBy, readAt: m.readAt, mailbox: m.mailbox, replyTo: m.replyTo, template: m.template });
  }
  return out.sort((a, b) => (b.at || 0) - (a.at || 0));
}
const listOf = entity => [...store.all(entity, true).values()].map(o => { const by = o._by; delete o._by; const f = Object.values(by).sort((a, b) => b.hlc.localeCompare(a.hlc))[0]; return { ...o, _user: f && f.user, _at: f && wallOf(f.hlc) }; });

let changeTimer = null;
const changedEntities = new Set();
const changedPlaces = new Set();
let quietUntil = 0;
function onStoreChange(ops, origin) {
  for (const op of ops) { changedEntities.add(op.entity); if (op.entity === 'place') changedPlaces.add(op.eid); }
  if (origin !== 'local' && ops.length >= 500) quietUntil = Date.now() + 2000;
  if (origin !== 'local') notifyChat(ops);
  if (changeTimer) return;
  const fire = () => {
    if (Date.now() < quietUntil) { changeTimer = setTimeout(fire, quietUntil - Date.now() + 50); return; }
    changeTimer = null;
    const ents = [...changedEntities]; changedEntities.clear();
    const keys = [...changedPlaces]; changedPlaces.clear();
    if (ents.length === 1 && ents[0] === 'place') {
      send('places', keys.map(k => { const p = store.get('place', k); return { key: k, lat: p.lat, lon: p.lon, status: p.status }; }));
      return;
    }
    send('changed', { entities: ents });
    if (ents.includes('company')) geo.kick();
  };
  changeTimer = setTimeout(fire, origin === 'local' ? 120 : 300);
}

// ---------------------------------------------------------------- notifications
function notify(title, body, data) {
  if (settings.notify === false) return;
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body: String(body || '').slice(0, 240), silent: false });
    n.on('click', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); send('notify-click', data || {}); } });
    n.show();
  } catch (e) { crashLog('notify ' + e.message); }
}
// Chat: Windows notification for new team messages (always for @mentions) while the window is unfocused.
function notifyChat(ops) {
  const ids = new Set(ops.filter(o => o.entity === 'chat' && o.field === 'text').map(o => o.eid));
  if (!ids.size) return;
  const me = profile().name.toLowerCase();
  for (const id of ids) {
    const m = store.get('chat', id);
    if (!m.text || m.deleted || m.node === store.node || m.edited) continue;
    const mention = String(m.text).toLowerCase().includes('@[' + me + ']');
    if (!mention && (settings.chatNotify === false || (win && win.isFocused()))) continue;
    notify((mention ? '@ ' : '💬 ') + (m.author || 'Team'), String(m.text).replace(/@\[([^\]]+)\]/g, '@$1').replace(/#\[([^\]]+)\]\([^)]*\)/g, '#$1'), { chat: id });
  }
}

// ---------------------------------------------------------------- window
function createWindow() {
  const b = settings.bounds || { width: 1500, height: 940 };
  win = new BrowserWindow({
    ...b, minWidth: 1000, minHeight: 640, backgroundColor: '#010604', title: "Devil's Detail", autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: true },
  });
  if (settings.maximized) win.maximize();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); } });
  // Browser cards: <webview> only for web pages, no node, own session partitions.
  win.webContents.on('will-attach-webview', (e, prefs, params) => {
    delete prefs.preload; prefs.nodeIntegration = false; prefs.contextIsolation = true; prefs.sandbox = true;
    if (params.src && !/^(https?:|about:blank)/i.test(params.src)) e.preventDefault();
    if (params.partition && !/^persist:ddweb-[\w-]{1,60}$/.test(params.partition)) e.preventDefault();
  });
  win.webContents.on('did-attach-webview', (_e, wc) => {
    wc.setWindowOpenHandler(({ url }) => { send('web-open', { id: wc.id, url }); return { action: 'deny' }; });
  });
  const keep = () => { if (!win.isMaximized() && !win.isMinimized()) settings.bounds = win.getBounds(); settings.maximized = win.isMaximized(); };
  win.on('resize', keep); win.on('move', keep);
  win.on('close', () => { keep(); saveNow(); });
  if (process.env.DD_SMOKE) {
    win.webContents.on('console-message', (_e, lvl, msg) => console.log('[renderer]', msg));
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      try {
        if (process.env.DD_SMOKE_JS) {
          const js = fs.existsSync(process.env.DD_SMOKE_JS) ? fs.readFileSync(process.env.DD_SMOKE_JS, 'utf8') : process.env.DD_SMOKE_JS;
          const r = await win.webContents.executeJavaScript(js);
          if (r !== undefined) console.log('smoke result', typeof r === 'string' ? r : JSON.stringify(r));
        }
        await new Promise(r => setTimeout(r, 2500));
        fs.writeFileSync(path.join(DATA, process.env.DD_SMOKE_PNG || 'smoke.png'), (await win.capturePage()).toPNG());
        console.log('smoke screenshot saved');
      } catch (e) { console.error('smoke', e); }
      if (!process.env.DD_SMOKE_STAY) app.quit();
    }, Number(process.env.DD_SMOKE) || 15000));
  }
}

// ---------------------------------------------------------------- import
const imports = new Map();
function preview(file) {
  const buf = fs.readFileSync(file);
  if (buf.length > 100 * 1024 * 1024) throw new Error('File is larger than 100 MB');
  const sheets = importer.read(buf);
  const best = importer.bestSheet(sheets);
  const token = Math.random().toString(36).slice(2);
  imports.set(token, { buf, file, sheets });
  const catName = importer.categoryNameFromFile(file);
  const existing = store.all('category').get(importer.categoryId(catName));
  return {
    token, file: path.basename(file), categoryName: catName, exists: !!existing, best: best.name,
    fields: importer.FIELDS.map(([k, l]) => ({ key: k, label: l })),
    sheets: sheets.map(s => ({ name: s.name, headers: s.headers, rowCount: s.rowCount, mapping: (existing && existing.file && existing.file.sheet === s.name && existing.file.mapping) || importer.detect(s.headers), sample: s.rows.slice(0, 5) })),
  };
}

// ---------------------------------------------------------------- exports
const FORMATS = {
  xlsx: { name: 'Excel workbook', ext: 'xlsx' }, csv: { name: 'CSV', ext: 'csv' }, sql: { name: 'SQL script', ext: 'sql' }, mysql: { name: 'MySQL script', ext: 'sql' },
  pgsql: { name: 'PostgreSQL script', ext: 'sql' }, sqlite: { name: 'SQLite database', ext: 'db' }, json: { name: 'JSON', ext: 'json' }, pdf: { name: 'PDF report', ext: 'pdf' },
};
async function htmlToPdf(html, landscape = true) {
  const tmp = path.join(os.tmpdir(), 'dd-print-' + crypto.randomBytes(6).toString('hex') + '.html');
  fs.writeFileSync(tmp, html);
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    await w.loadFile(tmp);
    return await w.webContents.printToPDF({ landscape, printBackground: true, pageSize: 'A4', margins: { marginType: 'custom', top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 } });
  } finally { w.destroy(); fs.rmSync(tmp, { force: true }); }
}
async function runExport(o) {
  const fmt = FORMATS[o.format];
  if (!fmt && o.format !== 'pgpush') throw new Error('Unknown format');
  if (o.format === 'pgpush') {
    if (!/^postgres(ql)?:\/\//i.test(String(o.conn || ''))) throw new Error('Enter a connection string like postgres://user:password@host:5432/database');
    const { rows, cols } = exporter.collect(store, o);
    const r = await exporter.pushPostgres(o.conn, rows, cols, o.table);
    addLog(`pushed ${r.rows} companies to PostgreSQL table "${r.table}"`);
    return { pushed: r };
  }
  let file = o.file;
  if (!file) {
    const def = `Devils Detail ${o.title ? o.title.replace(/[\\/:*?"<>|]/g, ' ').trim() + ' ' : ''}${new Date().toISOString().slice(0, 10)}.${fmt.ext}`;
    const r = await dialog.showSaveDialog(win, { title: 'Export ' + fmt.name, defaultPath: path.join(app.getPath('documents'), def), filters: [{ name: fmt.name, extensions: [fmt.ext] }] });
    if (r.canceled || !r.filePath) return null;
    file = r.filePath;
  }
  if (o.format === 'pdf') {
    let png = null;
    if (o.mapRect) { try { png = (await win.webContents.capturePage({ x: Math.round(o.mapRect.x), y: Math.round(o.mapRect.y), width: Math.round(o.mapRect.width), height: Math.round(o.mapRect.height) })).toPNG(); } catch { /* no picture */ } }
    fs.writeFileSync(file, await htmlToPdf(exporter.reportHtml(store, o, png)));
    addLog('exported PDF report');
    return { files: [file] };
  }
  const res = exporter.write(store, { ...o, file });
  addLog(`exported ${res.rows} companies as ${fmt.name}`);
  return res;
}

// ---------------------------------------------------------------- chat export
function chatMessages({ from, to } = {}) {
  return listOf('chat').filter(m => m.at && (m.text != null || (m.files && m.files.length))).filter(m => (!from || m.at >= from) && (!to || m.at <= to)).sort((a, b) => a.at - b.at);
}
async function chatExport({ format, from, to, file }) {
  const list = chatMessages({ from, to });
  const ext = { html: 'html', pdf: 'pdf', txt: 'txt', csv: 'csv', json: 'json' }[format];
  if (!ext) throw new Error('Unknown format');
  if (!file) {
    const r = await dialog.showSaveDialog(win, { title: 'Export team chat', defaultPath: path.join(app.getPath('documents'), `Devils Detail chat ${new Date().toISOString().slice(0, 10)}.${ext}`), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (r.canceled || !r.filePath) return null;
    file = r.filePath;
  }
  const plain = t => String(t || '').replace(/@\[([^\]]+)\]/g, '@$1').replace(/#\[([^\]]+)\]\([^)]*\)/g, '#$1');
  const when = ms => new Date(ms).toLocaleString();
  const reactions = m => Object.entries(m).filter(([k, v]) => k.startsWith('r:') && v).reduce((acc, [k, v]) => { const e = k.split(':')[1]; (acc[e] = acc[e] || []).push(v); return acc; }, {});
  if (format === 'json') fs.writeFileSync(file, JSON.stringify(list.map(m => ({ id: m.id, at: new Date(m.at).toISOString(), author: m.author, text: m.deleted ? null : m.text, deleted: !!m.deleted, edited: m.edited ? new Date(m.edited).toISOString() : null, replyTo: m.replyTo || null, files: m.files || [], reactions: reactions(m) })), null, 2));
  else if (format === 'txt') fs.writeFileSync(file, '﻿' + list.map(m => `[${when(m.at)}] ${m.author}: ${m.deleted ? '(deleted)' : plain(m.text)}${m.edited ? ' (edited)' : ''}${(m.files || []).map(f => ` [file: ${f.name}]`).join('')}`).join('\r\n') + '\r\n');
  else if (format === 'csv') fs.writeFileSync(file, exporter.csvOf(list.map(m => ({ at: new Date(m.at).toISOString(), author: m.author, text: m.deleted ? '(deleted)' : plain(m.text), edited: m.edited ? 'yes' : '', files: (m.files || []).map(f => f.name).join('; '), reactions: Object.entries(reactions(m)).map(([e, w]) => `${e} ${w.join(', ')}`).join('; ') })), [['at', 'Time'], ['author', 'Author'], ['text', 'Message'], ['edited', 'Edited'], ['files', 'Files'], ['reactions', 'Reactions']]));
  else {
    const e = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const parts = [];
    let day = '';
    for (const m of list) {
      const d = new Date(m.at).toDateString();
      if (d !== day) { day = d; parts.push(`<h3>${e(d)}</h3>`); }
      const files = [];
      for (const f of m.files || []) {
        const buf = (await sync.fetchFile(f.hash, 8000)) || null;
        if (buf && /^image\//.test(f.mime) && buf.length < 8 * 1024 * 1024) files.push(`<img src="data:${e(f.mime)};base64,${buf.toString('base64')}" alt="${e(f.name)}">`);
        else files.push(`<div class="file">📎 ${e(f.name)} (${Math.round((f.size || 0) / 1024)} KB)</div>`);
      }
      const rx = Object.entries(reactions(m)).map(([em, w]) => `<span class="rx" title="${e(w.join(', '))}">${em} ${w.length}</span>`).join('');
      parts.push(`<div class="m"><b>${e(m.author)}</b> <span class="t">${e(new Date(m.at).toLocaleTimeString())}${m.edited ? ' · edited' : ''}</span><div>${m.deleted ? '<i>message deleted</i>' : e(plain(m.text)).replace(/\n/g, '<br>')}</div>${files.join('')}${rx ? `<div>${rx}</div>` : ''}</div>`);
    }
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Devil's Detail team chat</title><style>body{font:13px "Segoe UI","Segoe UI Emoji",sans-serif;max-width:860px;margin:20px auto;color:#111}h1{font-size:20px}h3{font-size:12px;color:#666;border-bottom:1px solid #ddd;margin:18px 0 6px}.m{margin:6px 0 10px}.t{color:#888;font-size:11px}img{max-width:420px;max-height:320px;display:block;margin:4px 0;border-radius:6px}.rx{display:inline-block;border:1px solid #ddd;border-radius:10px;padding:0 6px;margin-right:4px;font-size:12px}.file{color:#555}</style></head><body><h1>Devil's Detail · team chat</h1><div class="t">${list.length} messages · exported ${e(new Date().toLocaleString())}</div>${parts.join('\n')}</body></html>`;
    if (format === 'pdf') fs.writeFileSync(file, await htmlToPdf(html, false)); else fs.writeFileSync(file, html);
  }
  return { files: [file], count: list.length };
}

// ---------------------------------------------------------------- radio (radio-browser.info)
let radioCache = null, radioLoading = null, radioServers = null;
async function radioMirrors() {
  if (radioServers) return radioServers;
  let names = [];
  try { names = (await require('dns').promises.resolveSrv('_api._tcp.radio-browser.info')).map(r => r.name); } catch { /* fall back */ }
  for (const h of ['de1', 'de2', 'all']) { const n = `${h}.api.radio-browser.info`; if (!names.includes(n)) names.push(n); }
  radioServers = names.map(n => `https://${n}`);
  return radioServers;
}
async function radioFetch(q, timeoutMs = 20000) {
  for (const base of await radioMirrors()) {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try { const res = await net.fetch(base + q, { headers: { 'User-Agent': 'DevilsDetail/0.2', Accept: 'application/json' }, signal: ctrl.signal }); if (res.ok) return await res.json(); } catch { /* next */ } finally { clearTimeout(t); }
  }
  throw new Error('No radio server answered');
}
async function radioStations() {
  if (radioCache && Date.now() - radioCache.t < 6 * 3600e3) return radioCache.list;
  if (!radioLoading) radioLoading = (async () => {
    const raw = await radioFetch('/json/stations/search?has_geo_info=true&hidebroken=true&is_https=true&order=clickcount&reverse=true&limit=2500');
    const seen = new Set(); const list = [];
    for (const s of Array.isArray(raw) ? raw : []) {
      const lat = +s.geo_lat, lon = +s.geo_long, url = String(s.url_resolved || s.url || '');
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (!lat && !lon)) continue;
      if (!/^https:\/\//i.test(url) || s.hls === 1 || /\.m3u8(\?|$)/i.test(url)) continue;
      const key = String(s.name || '').trim().toLowerCase() + '|' + url; if (seen.has(key)) continue; seen.add(key);
      list.push({ id: String(s.stationuuid || ''), name: String(s.name || 'Radio').trim().slice(0, 80), url, lat: Math.round(lat * 1000) / 1000, lon: Math.round(lon * 1000) / 1000, country: String(s.country || ''), tags: String(s.tags || '').split(',').slice(0, 3).join(', ') });
    }
    radioCache = { t: Date.now(), list };
    return list;
  })().finally(() => { radioLoading = null; });
  return radioLoading;
}

// ---------------------------------------------------------------- IPC
const PERSONAL = ['view', 'layers', 'theme', 'schemes', 'windows', 'pcards', 'focus', 'reel', 'tour', 'chatSeenAt', 'notify', 'chatNotify', 'recentEmoji', 'skin', 'radio', 'grid', 'scan', 'panel', 'emailFilter', 'tableCols', 'mediaPause', 'radioVol'];
function personal() { const o = {}; for (const k of PERSONAL) if (k in settings) o[k] = settings[k]; return o; }

function handlers() {
  const h = (ch, fn) => ipcMain.handle(ch, (_e, arg) => fn(arg));
  h('state', () => ({ node: store.node, profile: profile(), team: !!teamKey(), online: sync.online, geocode: geo.status(), log, outreach: outreach.status(), settings: personal() }));
  h('snapshot', () => snapshot());
  h('messages', () => messages());
  h('message:get', id => { const m = store.get('msg', String(id)); if (!m.company) return null; delete m._by; return m; });
  h('import:pick', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Import a database', properties: ['openFile'], filters: [{ name: 'Spreadsheets', extensions: ['xlsx', 'xlsm', 'xls', 'csv'] }] });
    return r.canceled || !r.filePaths[0] ? null : preview(r.filePaths[0]);
  });
  h('import:file', file => { if (!/\.(xlsx|xlsm|xls|csv)$/i.test(String(file))) throw new Error('Drop an .xlsx, .xls or .csv file'); return preview(file); });
  h('import:run', ({ token, sheet, mapping, categoryName }) => {
    const job = imports.get(token);
    if (!job) throw new Error('Import expired, choose the file again');
    const s = job.sheets.find(x => x.name === sheet);
    if (!s) throw new Error('Sheet not found');
    const name = String(categoryName || '').trim() || importer.categoryNameFromFile(job.file);
    const records = importer.toRecords(s, mapping);
    const fileHash = store.putFile(job.buf);
    const res = importer.importRecords(store, { categoryName: name, fileHash, fileName: path.basename(job.file), sheetName: sheet, mapping, records });
    imports.delete(token);
    addLog(`imported "${name}": ${res.added} new, ${res.updated} updated${res.dups ? `, ${res.dups} duplicates flagged` : ''}`);
    geo.kick();
    return res;
  });

  // Company editing (card + table). Every edit is a synced, stamped op.
  const FIELD_RE = /^(x:.{1,80}|[a-z][a-zA-Z]{1,20})$/;
  const okId = id => /^p[0-9a-f]+$/.test(String(id));
  h('company:set', ({ id, field, value }) => { if (!okId(id) || !FIELD_RE.test(field)) throw new Error('bad field'); store.write([['company', id, field, value]]); return true; });
  h('company:setMany', ({ ids, field, value }) => { if (!Array.isArray(ids) || !FIELD_RE.test(field)) throw new Error('bad field'); store.write(ids.filter(okId).map(id => ['company', id, field, value])); return ids.length; });
  h('company:add', ({ category, fields }) => {
    if (!store.get('category', category).name) throw new Error('Pick a category');
    const id = 'p' + crypto.randomBytes(8).toString('hex');
    const ch = [['company', id, 'category', category], ['company', id, 'status', 'new']];
    for (const [k, v] of Object.entries(fields || {})) if (FIELD_RE.test(k) && v !== '' && v != null) ch.push(['company', id, k, v]);
    store.write(ch); return id;
  });
  h('company:delete', ids => { const list = [].concat(ids).filter(okId); store.write(list.map(id => ['company', id, '_deleted', true])); addLog(`deleted ${list.length} compan${list.length === 1 ? 'y' : 'ies'}`); return list.length; });
  h('company:restore', ids => { const list = [].concat(ids).filter(okId); store.write(list.map(id => ['company', id, '_deleted', null])); return list.length; });
  h('company:place', ({ id, lat, lon }) => {
    if (lat == null) { store.write([['company', id, 'lat', null], ['company', id, 'lon', null]]); return true; }
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) throw new Error('bad position');
    store.write([['company', id, 'lat', +lat], ['company', id, 'lon', +lon]]); return true;
  });
  h('company:history', ({ id, field }) => store.history('company', id, field));
  h('category:set', ({ id, field, value }) => { if (!['name', 'shape', 'color'].includes(field)) throw new Error('bad field'); store.write([['category', id, field, value]]); return true; });
  h('category:delete', id => {
    const list = [...store.all('company').values()].filter(c => c.category === id).map(c => ['company', c.id, '_deleted', true]);
    store.write([...list, ['category', id, '_deleted', true]]); addLog(`deleted a category and its ${list.length} companies`); return list.length;
  });
  h('place:retry', key => { store.write([['place', key, 'status', null]]); geo.kick(); return true; });

  // Team
  h('team:create', async () => { const k = newTeamKey(); setTeamKey(k); await sync.join(k); addLog('created a new team'); return k; });
  h('team:join', async k => { k = String(k || '').trim(); if (!validKey(k)) throw new Error('That is not a Devil\'s Detail team key'); setTeamKey(k); await sync.join(k); addLog('joined team'); return true; });
  h('team:key', () => teamKey());
  h('team:leave', async () => { setTeamKey(null); await sync.leave(); addLog('left the team'); return true; });
  h('profile:set', ({ name }) => { settings.name = String(name || '').trim().slice(0, 60) || undefined; saveSettings(); profileChanged(); return profile(); });
  h('geocode:pause', v => { geo.pause(v); return geo.status(); });
  h('settings:set', patch => { for (const k of PERSONAL) if (k in patch) settings[k] = patch[k]; saveSettings(); return true; });
  h('open:external', url => { if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url)) shell.openExternal(url); });
  h('signal', data => { if (data && typeof data === 'object') sync.signal({ type: String(data.type || '').slice(0, 20) }); return true; });

  // Export
  h('export:run', o => runExport(o || {}));
  h('export:show', f => { if (f && fs.existsSync(f)) shell.showItemInFolder(f); });

  // Colour schemes (personal) as JSON files
  h('scheme:export', async s => {
    const r = await dialog.showSaveDialog(win, { title: 'Export colour scheme', defaultPath: path.join(app.getPath('documents'), (String(s.name || 'scheme').replace(/[\\/:*?"<>|]/g, ' ')) + '.ddtheme.json'), filters: [{ name: 'Colour scheme', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, JSON.stringify({ devilsDetailScheme: 1, ...s }, null, 2)); return r.filePath;
  });
  h('scheme:import', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Import colour scheme', properties: ['openFile'], filters: [{ name: 'Colour scheme', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const j = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
    if (!j || typeof j !== 'object' || !j.map || !j.status) throw new Error('That file is not a Devil\'s Detail colour scheme');
    return j;
  });

  // Templates (shared)
  h('templates', () => listOf('template'));
  h('template:save', t => {
    const id = t.id && /^t[0-9a-f]+$/.test(t.id) ? t.id : 't' + crypto.randomBytes(8).toString('hex');
    store.write(['name', 'category', 'subject', 'body', 'unsubscribe'].map(k => ['template', id, k, k === 'category' ? (t[k] || null) : String(t[k] || '').slice(0, 20000)]));
    return id;
  });
  h('template:delete', id => { store.write([['template', id, '_deleted', true]]); return true; });

  // Outreach
  h('outreach:status', () => outreach.status());
  h('outreach:connect', ({ kind, ...opts }) => outreach.connect(kind, opts));
  h('outreach:disconnect', () => outreach.disconnect());
  h('outreach:config', patch => outreach.setConfig(patch || {}));
  h('outreach:checkAi', async key => { await require('./lib/ai').check(String(key || secret.get('aiKey') || '')); return true; });
  h('outreach:preview', o => outreach.preview(o));
  h('outreach:start', o => outreach.start(o));
  h('outreach:resume', () => outreach.resumeQueue());
  h('outreach:pause', () => outreach.pause('paused'));
  h('outreach:clear', () => outreach.clearQueue());
  h('outreach:decide', o => outreach.decide(o));
  h('outreach:check', () => outreach.checkReplies());
  h('outreach:read', mid => outreach.markRead(mid));
  h('outreach:outcome', ({ id, outcome }) => outreach.setOutcome(id, outcome));
  h('outreach:reply', o => outreach.reply(o));
  h('outreach:sendOne', o => outreach.sendOne(o));
  h('outreach:schedule', o => outreach.schedule(o));
  h('outreach:testReply', ({ id, text }) => outreach.testReply(id, text));
  h('outreach:testMeeting', min => outreach.testMeeting(min));

  // Team chat (shared, one channel)
  h('chat:list', () => chatMessages());
  h('chat:send', ({ text, replyTo, files }) => {
    text = String(text || '').slice(0, 8000);
    files = (Array.isArray(files) ? files : []).slice(0, 10).filter(f => store.hasFile(f.hash)).map(f => ({ hash: f.hash, name: String(f.name || 'file').slice(0, 200), size: +f.size || 0, mime: String(f.mime || 'application/octet-stream').slice(0, 100) }));
    if (!text.trim() && !files.length) throw new Error('Empty message');
    const id = 'k' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
    store.write([['chat', id, 'author', store.user], ['chat', id, 'node', store.node], ['chat', id, 'at', Date.now()], ['chat', id, 'replyTo', replyTo || null], ['chat', id, 'files', files], ['chat', id, 'text', text]]);
    return id;
  });
  const ownChat = id => { const m = store.get('chat', id); if (m.node !== store.node) throw new Error('You can only change your own messages'); return m; };
  h('chat:edit', ({ id, text }) => { ownChat(id); store.write([['chat', id, 'text', String(text || '').slice(0, 8000)], ['chat', id, 'edited', Date.now()]]); return true; });
  h('chat:delete', id => { ownChat(id); store.write([['chat', id, 'deleted', true], ['chat', id, 'text', ''], ['chat', id, 'files', []]]); return true; });
  h('chat:react', ({ id, emoji, on }) => { if (String(emoji).length > 16) throw new Error('bad emoji'); store.write([['chat', id, 'r:' + emoji + ':' + store.node, on ? store.user : null]]); return true; });
  h('chat:seen', at => { const cur = store.get('seen', store.node); if (!cur.chat || at > cur.chat) store.write([['seen', store.node, 'chat', at], ['seen', store.node, 'name', store.user]]); return true; });
  h('chat:seenList', () => listOf('seen'));
  h('chat:export', o => chatExport(o || {}));
  h('file:put', ({ name, mime, data, path: p }) => {
    let buf;
    if (p) { const st = fs.statSync(p); if (st.size > 25 * 1024 * 1024) throw new Error('Files can be up to 25 MB'); buf = fs.readFileSync(p); name = name || path.basename(p); }
    else buf = Buffer.from(data);
    if (buf.length > 25 * 1024 * 1024) throw new Error('Files can be up to 25 MB');
    return { hash: store.putFile(buf), name: String(name || 'file'), size: buf.length, mime: String(mime || 'application/octet-stream') };
  });
  h('file:save', async ({ hash, name }) => {
    const buf = await sync.fetchFile(hash, 30000); if (!buf) throw new Error('No teammate with that file is online');
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), String(name || 'file').replace(/[\\/:*?"<>|]/g, '_')) });
    if (r.canceled || !r.filePath) return null; fs.writeFileSync(r.filePath, buf); return r.filePath;
  });

  // Shared map cards (notes, offices, clients, projects)
  h('cards', () => listOf('card'));
  h('card:save', c => {
    const id = c.id && /^n[0-9a-f]+$/.test(c.id) ? c.id : 'n' + crypto.randomBytes(8).toString('hex');
    const ch = [];
    for (const k of ['kind', 'title', 'text', 'lat', 'lon', 'status', 'place', 'links', 'parent']) if (k in c) ch.push(['card', id, k, c[k] === undefined ? null : c[k]]);
    if (!store.get('card', id).kind) ch.push(['card', id, 'createdBy', store.user], ['card', id, 'createdAt', Date.now()]);
    store.write(ch); return id;
  });
  h('card:delete', id => { store.write([['card', id, '_deleted', true]]); return true; });

  // Radio
  h('radio:stations', () => radioStations());
  h('radio:click', uuid => { if (/^[0-9a-f-]{36}$/i.test(String(uuid))) radioFetch(`/json/url/${uuid}`, 8000).catch(() => {}); return true; });

  // API cards: JSON fetched here (the page's CSP blocks other origins).
  h('fetch:json', async url => {
    if (!/^https?:\/\//i.test(String(url))) throw new Error('Only http(s) addresses');
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 15000);
    try { const r = await net.fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json', 'User-Agent': 'DevilsDetail/0.2' } }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); } finally { clearTimeout(t); }
  });
  // Test hooks (only with DD_SMOKE): screenshots and a shared folder for two-instance tests.
  if (process.env.DD_SMOKE) {
    const shared = process.env.DD_SMOKE_SHARED || DATA;
    h('smoke:shot', async name => { const f = path.join(DATA, String(name).replace(/[^\w.-]/g, '_') + '.png'); fs.writeFileSync(f, (await win.capturePage()).toPNG()); return f; });
    h('smoke:put', ({ k, v }) => { fs.writeFileSync(path.join(shared, 'smoke-' + String(k).replace(/\W/g, '_')), JSON.stringify(v)); return true; });
    h('smoke:get', k => { try { return JSON.parse(fs.readFileSync(path.join(shared, 'smoke-' + String(k).replace(/\W/g, '_')), 'utf8')); } catch { return null; } });
    h('smoke:dir', () => ({ data: DATA, shared }));
  }
  h('web:clear', part => { if (/^persist:ddweb-[\w-]{1,60}$/.test(part)) return session.fromPartition(part).clearStorageData(); });
}

// ---------------------------------------------------------------- start
app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  store = new Store(DATA);
  store.user = settings.name || defaultName();
  sync = new Sync(store, { getProfile: profile, onPeers: list => { send('peers', list); geo && geo.kick(); }, onLog: addLog, onSignal: s => send('signal', s) });
  geo = new Geocoder(store, { peers: () => sync.online.map(p => p.node), onProgress: s => send('geocode', s) });
  outreach = new Outreach({
    store, sync, settings, saveSettings, secret, send, log: addLog, notify, dataDir: DATA, onProfile: profileChanged,
    openBrowser: url => shell.openExternal(url),
  });
  store.onChange(onStoreChange);
  // Files by content hash (chat attachments, Excel sources); fetched from a teammate if missing here.
  protocol.handle('ddfile', async req => {
    const u = new URL(req.url);
    const hash = u.hostname;
    if (!/^[0-9a-f]{64}$/.test(hash)) return new Response('bad', { status: 400 });
    const buf = await sync.fetchFile(hash, 20000);
    if (!buf) return new Response('missing', { status: 404 });
    const type = u.searchParams.get('t') || 'application/octet-stream';
    return new Response(buf, { headers: { 'Content-Type': /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : 'application/octet-stream', 'Cache-Control': 'max-age=31536000' } });
  });
  handlers();
  createWindow();
  const k = teamKey();
  if (k) sync.join(k).catch(e => addLog('could not join team: ' + e.message));
  if (process.env.DD_NO_GEOCODE) geo.pause(true); // tests: never call Nominatim
  setTimeout(() => geo.kick(), 3000);
  outreach.resume();
});

app.on('window-all-closed', async () => { saveNow(); try { await sync.leave(); } catch { /* closing */ } app.quit(); });
