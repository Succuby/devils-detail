// Core window logic: holds the companies and messages, applies the live search, feeds the map and
// panels, and gives the other modules (table, mail, chat, cards…) one shared App object.
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cleanErr = e => String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  const STATUS = DDMap.STATUS;
  const statusLabel = k => (STATUS.find(s => s[0] === k) || STATUS[0])[1];
  const statusColor = k => Schemes.color(k || 'new') || '#3b82f6';
  const fmtTime = ms => { if (!ms) return ''; const d = new Date(ms), now = new Date(); return d.toDateString() === now.toDateString() ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };

  const S = { companies: [], byId: new Map(), categories: [], catById: new Map(), layers: {}, statusOff: new Set(), filtered: [], profile: {}, online: [], settings: {}, node: '' };
  const M = { list: [], byCompany: new Map(), unread: [], byId: new Map() };
  const F = { q: '', continent: '', sub: '', country: '', county: '', city: '', address: '', type: '', user: '' };

  // ------------------------------------------------------------ events between modules
  const ev = new Map();
  const on = (name, fn) => { if (!ev.has(name)) ev.set(name, []); ev.get(name).push(fn); };
  const emit = (name, data) => { for (const fn of ev.get(name) || []) { try { fn(data); } catch (e) { console.error(name, e); } } };

  // ------------------------------------------------------------ data
  function prep(c) {
    const ctry = Countries.lookup(c.country);
    c._continent = ctry ? ctry.continent : (c.country ? 'Other' : '');
    c._sub = ctry ? ctry.sub : (c.country ? 'Other' : '');
    c._country = ctry ? ctry.name : (c.country || '');
    c._hay = [c.name, c.contact, c.email, c.phone, c.website, c.type, c.city, c.county, c.country, c.address, c.notes, ...Object.values(c.x || {})].filter(Boolean).join(' \u0001 ').toLowerCase();
    c._addr = [c.address, c.city].filter(Boolean).join(' ').toLowerCase();
    return c;
  }
  async function load() {
    const snap = await dd.snapshot();
    S.categories = snap.categories.sort((a, b) => a.name.localeCompare(b.name));
    S.catById = new Map(S.categories.map(c => [c.id, c]));
    S.companies = snap.companies.map(prep);
    S.byId = new Map(S.companies.map(c => [c.id, c]));
    for (const c of S.categories) if (!(c.id in S.layers)) S.layers[c.id] = true;
    renderLayers();
    apply();
    emit('data');
    if (cardId) { if (S.byId.has(cardId)) renderCard(cardId); else closePane('card'); }
  }
  async function loadMessages() {
    M.list = await dd.messages();
    M.byId = new Map(M.list.map(m => [m.id, m]));
    M.byCompany = new Map();
    for (const m of M.list) { if (!M.byCompany.has(m.company)) M.byCompany.set(m.company, []); M.byCompany.get(m.company).push(m); }
    M.unread = M.list.filter(m => m.dir === 'in' && !m.readBy);
    const b = $('#mailBadge'); b.hidden = !M.unread.length; b.textContent = M.unread.length > 99 ? '99+' : M.unread.length;
    emit('messages');
    if (cardId && S.byId.has(cardId)) renderCard(cardId);
  }

  // ------------------------------------------------------------ filtering
  const base = c => S.layers[c.category] !== false && !S.statusOff.has(c.status || 'new');
  function matches(c, skip) {
    if (F.continent && skip !== 'continent' && c._continent !== F.continent) return false;
    if (F.sub && skip !== 'sub' && c._sub !== F.sub) return false;
    if (F.country && skip !== 'country' && c._country !== F.country) return false;
    if (F.county && skip !== 'county' && (c.county || '') !== F.county) return false;
    if (F.city && skip !== 'city' && (c.city || '') !== F.city) return false;
    if (F.type && skip !== 'type' && (c.type || '') !== F.type) return false;
    if (F.user && skip !== 'user' && (c.lastSentBy || '') !== F.user) return false;
    if (F.address && !c._addr.includes(F.address)) return false;
    if (F.q) for (const w of F.q) if (!c._hay.includes(w)) return false;
    return true;
  }
  const ORDER = ['continent', 'sub', 'country', 'county', 'city'];
  const FKEY = { continent: '_continent', sub: '_sub', country: '_country', county: 'county', city: 'city', type: 'type', user: 'lastSentBy' };
  function fillFacets(pool) {
    for (const k of [...ORDER, 'type', 'user']) {
      const el = $('#f-' + k);
      const above = k === 'type' || k === 'user' ? ORDER : ORDER.slice(0, ORDER.indexOf(k));
      const counts = new Map();
      for (const c of pool) {
        if (above.some(a => F[a] && (c[FKEY[a]] || '') !== F[a])) continue;
        const v = c[FKEY[k]] || '';
        if (v) counts.set(v, (counts.get(v) || 0) + 1);
      }
      if (F[k] && !counts.has(F[k])) counts.set(F[k], 0);
      const opts = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
      el.innerHTML = `<option value="">All${opts.length ? ` (${opts.length})` : ''}</option>` + opts.map(([v, n]) => `<option value="${esc(v)}"${v === F[k] ? ' selected' : ''}>${esc(v)} · ${n}</option>`).join('');
    }
  }
  let applyTimer = null;
  function applySoon() { clearTimeout(applyTimer); applyTimer = setTimeout(apply, 110); }
  function apply() {
    const pool = S.companies.filter(base);
    S.filtered = pool.filter(c => matches(c));
    fillFacets(S.companies.filter(c => S.layers[c.category] !== false));
    $('#count').textContent = S.companies.length ? `${S.filtered.length.toLocaleString()} of ${S.companies.length.toLocaleString()}` : '';
    const per = new Map();
    for (const c of S.companies) if (!S.statusOff.has(c.status || 'new') && matches(c)) per.set(c.category, (per.get(c.category) || 0) + 1);
    document.querySelectorAll('.layer').forEach(el => { el.querySelector('.ct').textContent = (per.get(el.dataset.id) || 0).toLocaleString(); });
    DDMap.setData(features(S.filtered));
    renderNotLocated();
    renderLegend();
    emit('filtered');
  }
  // Companies at the same spot are fanned out on a small spiral so they don't stack.
  function features(list) {
    const groups = new Map();
    const out = [];
    for (const c of list) {
      if (c.lat == null || c.lon == null) continue;
      const k = c.lat.toFixed(5) + ',' + c.lon.toFixed(5);
      const i = groups.get(k) || 0; groups.set(k, i + 1);
      let lon = c.lon, lat = c.lat;
      if (i) { const a = i * 2.399963, r = 0.0011 * Math.sqrt(i); lon += r * Math.cos(a) / Math.cos(lat * Math.PI / 180); lat += r * Math.sin(a); }
      c._plon = lon; c._plat = lat;
      const cat = S.catById.get(c.category);
      out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { id: c.id, status: c.status || 'new', shape: DDMap.SHAPES[(cat && cat.shape || 0) % 6], name: c.name || '', sched: c.schedule && c.schedule.at ? 1 : 0 } });
    }
    return { type: 'FeatureCollection', features: out };
  }

  // ------------------------------------------------------------ side panels
  function renderLayers() {
    const box = $('#layers');
    if (!S.categories.length) { box.innerHTML = '<p class="muted small">No databases yet. Import an Excel file: its name becomes the category.</p>'; return; }
    box.innerHTML = '';
    for (const c of S.categories) {
      const el = document.createElement('label');
      el.className = 'layer' + (S.layers[c.id] === false ? ' off' : '');
      el.dataset.id = c.id;
      el.title = c.file ? `${c.file.name} · imported ${new Date(c.file.at).toLocaleString()} · right-click for options` : c.name;
      el.innerHTML = `<input type="checkbox"${S.layers[c.id] === false ? '' : ' checked'}><span class="sw"></span><span class="nm">${esc(c.name)}</span><span class="ct"></span>`;
      el.querySelector('.sw').appendChild(DDMap.shapeSwatch(DDMap.SHAPES[(c.shape || 0) % 6], getComputedStyle(document.documentElement).getPropertyValue('--g').trim() || '#7dffa6'));
      el.querySelector('input').addEventListener('change', e => {
        S.layers[c.id] = e.target.checked; el.classList.toggle('off', !e.target.checked);
        dd.saveSettings({ layers: S.layers }); apply();
      });
      el.addEventListener('contextmenu', e => { e.preventDefault(); categoryMenu(c, e.clientX, e.clientY); });
      box.appendChild(el);
    }
  }
  function categoryMenu(c, x, y) {
    menu(x, y, [
      ['Only this layer', () => { for (const k of Object.keys(S.layers)) S.layers[k] = k === c.id; dd.saveSettings({ layers: S.layers }); renderLayers(); apply(); }],
      ['Show all layers', () => { for (const k of Object.keys(S.layers)) S.layers[k] = true; dd.saveSettings({ layers: S.layers }); renderLayers(); apply(); }],
      ['Rename…', async () => { const n = await ask('Category name', c.name); if (n && n.trim()) await dd.setCategory(c.id, 'name', n.trim()); }],
      ['Change pin shape', async () => { await dd.setCategory(c.id, 'shape', ((c.shape || 0) + 1) % 6); }],
      ['Open in table', () => { App.tools.table && App.tools.table({ category: c.id }); }],
      null,
      ['Delete category…', async () => { const n = S.companies.filter(x => x.category === c.id).length; if (confirm(`Delete "${c.name}" and its ${n} companies for the whole team?\n\nThe history is kept, so this can be undone by re-importing.`)) await dd.deleteCategory(c.id); }],
    ]);
  }
  function renderStatusChips() {
    $('#f-status').innerHTML = STATUS.map(([k, label]) => `<button class="chip${S.statusOff.has(k) ? ' off' : ''}" data-k="${k}"><i style="background:${statusColor(k)}"></i>${label}</button>`).join('');
  }
  $('#f-status').addEventListener('click', e => {
    const b = e.target.closest('.chip'); if (!b) return;
    const k = b.dataset.k; S.statusOff.has(k) ? S.statusOff.delete(k) : S.statusOff.add(k);
    renderStatusChips(); apply();
  });
  function renderLegend() {
    const n = {}; let sched = 0;
    for (const c of S.filtered) { n[c.status || 'new'] = (n[c.status || 'new'] || 0) + 1; if (c.schedule && c.schedule.at) sched++; }
    $('#legend').innerHTML = S.companies.length ? STATUS.map(([k, l]) => `<span class="chip"><i style="background:${statusColor(k)}"></i>${l} ${(n[k] || 0).toLocaleString()}</span>`).join('') + (sched ? `<span class="chip">🕒 Scheduled ${sched}</span>` : '') : '';
  }
  function renderNotLocated() {
    const failed = S.filtered.filter(c => c.geo === 'failed');
    const pending = S.filtered.filter(c => c.geo === 'pending').length;
    $('#nlCount').textContent = failed.length ? String(failed.length) : '';
    const box = $('#notLocated');
    if (!failed.length) { box.textContent = pending ? `${pending.toLocaleString()} still being located…` : 'Everything is on the map.'; return; }
    box.innerHTML = failed.slice(0, 300).map(c => `<div class="row" data-id="${c.id}"><span>${esc(c.name)}</span><span>${esc(c.city || c.country || '?')}</span></div>`).join('') + (failed.length > 300 ? `<div>…and ${failed.length - 300} more</div>` : '');
  }
  $('#notLocated').addEventListener('click', e => { const r = e.target.closest('.row'); if (r) renderCard(r.dataset.id); });

  // ------------------------------------------------------------ right panel (card / emails / chat / leaders)
  const PANES = { card: 'Company', emails: 'Emails', chat: 'Team chat', leaders: 'Leaderboard' };
  const openPanes = [];
  let activePane = null;
  function showPane(name) {
    if (!openPanes.includes(name)) openPanes.push(name);
    activePane = name;
    drawPanes();
    emit('pane', name);
  }
  function closePane(name) {
    const i = openPanes.indexOf(name); if (i < 0) return;
    openPanes.splice(i, 1);
    if (name === 'card') cardId = null;
    if (activePane === name) activePane = openPanes[openPanes.length - 1] || null;
    drawPanes();
    emit('pane', activePane);
  }
  function togglePane(name) { if (activePane === name) closePane(name); else showPane(name); }
  function drawPanes() {
    $('#right').hidden = !openPanes.length;
    for (const k of Object.keys(PANES)) $('#p-' + k).hidden = k !== activePane;
    $('#rightTabs').innerHTML = openPanes.map(k => `<button class="rt${k === activePane ? ' on' : ''}" data-p="${k}">${PANES[k]}<span class="x" data-x="${k}" title="Close">✕</span></button>`).join('');
    document.querySelectorAll('#toolbar [data-tool]').forEach(b => { if (PANES[b.dataset.tool]) b.classList.toggle('on', activePane === b.dataset.tool); });
    setTimeout(() => DDMap.map && DDMap.map.resize(), 0);
  }
  $('#rightTabs').addEventListener('click', e => { const x = e.target.closest('[data-x]'); if (x) { closePane(x.dataset.x); return; } const b = e.target.closest('[data-p]'); if (b) showPane(b.dataset.p); });

  // ------------------------------------------------------------ quick view & card
  function quickHtml(c) {
    const cat = S.catById.get(c.category);
    const row = (k, v) => v ? `<div class="row"><b>${k}</b><span>${v}</span></div>` : '';
    const msgs = M.byCompany.get(c.id) || [];
    const last = msgs[0];
    return `<div class="qv"><h4>${esc(c.name)}</h4>
      <div class="meta">${esc(cat ? cat.name : '')}${c.type ? ' · ' + esc(c.type) : ''}</div>
      <div class="status-tag"><i style="background:${statusColor(c.status)}"></i>${statusLabel(c.status)}${c.statusBy && c.status !== 'new' ? ` <span class="muted">· ${esc(c.statusBy)}</span>` : ''}${c.dnc ? ' · <b class="warn-t">do not contact</b>' : ''}</div>
      ${c.lock && Date.now() - c.lock.at < 15 * 60e3 ? `<div class="small warn-t">Being contacted by ${esc(c.lock.user)}</div>` : ''}
      ${c.schedule && c.schedule.at ? `<div class="small">🕒 Next outreach ${esc(fmtTime(c.schedule.at))} (${esc(c.schedule.by)})</div>` : ''}
      ${row('Place', esc([c.address, c.city, c.county, c._country].filter(Boolean).join(', ')))}
      ${row('Contact', esc(c.contact))}
      ${row('Email', c.email ? esc(c.email) : (c.x && c.x['Email note'] ? `<span class="muted">${esc(c.x['Email note'])}</span>` : ''))}
      ${row('Phone', esc(c.phone))}
      ${row('Web', c.website ? `<a data-url="${esc(c.website)}">${esc(c.website.replace(/^https?:\/\//, '').slice(0, 40))}</a>` : '')}
      ${last ? row('Last', `${last.dir === 'in' ? '↩ ' : '→ '}${esc(fmtTime(last.at))} · ${esc((last.subject || '').slice(0, 40))}`) : ''}
      <div class="acts"><button data-card="${c.id}">Open card</button>${c.maps ? `<button data-url="${esc(c.maps)}">Google Maps</button>` : ''}${msgs.length ? `<button data-mails="${c.id}">Emails (${msgs.length})</button>` : ''}</div></div>`;
  }
  function wirePopup(el) {
    el.addEventListener('click', e => {
      const a = e.target.closest('[data-url],[data-card],[data-pick],[data-mails]');
      if (!a) return;
      if (a.dataset.url) dd.openExternal(a.dataset.url);
      else if (a.dataset.card) renderCard(a.dataset.card);
      else if (a.dataset.mails) emit('show-emails', a.dataset.mails);
      else if (a.dataset.pick) { const c = S.byId.get(a.dataset.pick); if (c) { popup && popup.remove(); popup = DDMap.popup([c._plon || c.lon, c._plat || c.lat], quickHtml(c), wirePopup); } }
    });
  }
  let popup = null;
  function quickView(id, lngLat) {
    const c = S.byId.get(id); if (!c) return;
    popup && popup.remove();
    if (c.lat == null) return renderCard(id);
    popup = DDMap.popup(lngLat || [c._plon || c.lon, c._plat || c.lat], quickHtml(c), wirePopup);
  }
  function listView(ids, at) {
    popup && popup.remove();
    const rows = ids.map(id => S.byId.get(id)).filter(Boolean).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    popup = DDMap.popup(at, `<div class="qv"><h4>${rows.length} here</h4><div class="qv-list">${rows.map(c => `<div class="row" data-pick="${c.id}"><span class="status-tag"><i style="background:${statusColor(c.status)}"></i>${esc(c.name)}</span></div>`).join('')}</div></div>`, wirePopup);
  }
  function flyToCompany(id, zoom = 14) {
    const c = S.byId.get(id); if (!c || c.lat == null) return false;
    DDMap.flyTo(c._plon || c.lon, c._plat || c.lat, zoom);
    return true;
  }

  let cardId = null;
  const CARD_FIELDS = [['name', 'Company'], ['contact', 'Contact name'], ['email', 'Email'], ['phone', 'Phone'], ['website', 'Website'], ['type', 'Business type'], ['address', 'Address'], ['city', 'City'], ['county', 'County'], ['country', 'Country']];
  function renderCard(id) {
    const c = S.byId.get(id); if (!c) return;
    cardId = id;
    const cat = S.catById.get(c.category);
    const el = $('#p-card');
    const msgs = M.byCompany.get(id) || [];
    const f = (key, label, val) => `<label class="f"><span title="${esc(label)}">${esc(label)}</span><input data-f="${esc(key)}" value="${esc(val == null ? '' : val)}"></label>`;
    const locked = c.lock && Date.now() - c.lock.at < 15 * 60e3 && c.lock.node !== S.node;
    el.innerHTML = `<h2>${esc(c.name)}</h2>
      <div class="sub">${esc(cat ? cat.name : '')} · ${c.geo === 'manual' ? 'placed by hand' : c.geo === 'ok' ? 'located from city' : c.geo === 'failed' ? '<b class="warn-t">not located</b>' : 'locating…'}${c.editedBy ? ` · last edit ${esc(c.editedBy)} ${esc(fmtTime(c.editedAt))}` : ''}</div>
      <label class="f"><span>Status</span><select data-f="status">${STATUS.map(([k, l]) => `<option value="${k}"${k === (c.status || 'new') ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      ${c.statusBy ? `<div class="by">set by ${esc(c.statusBy)} · ${esc(fmtTime(c.statusAt))}</div>` : ''}
      ${locked ? `<div class="note warn">Being contacted by ${esc(c.lock.user)} right now.</div>` : ''}
      <div class="acts">
        ${c.lat != null ? '<button id="cardFly">Show on map</button>' : ''}
        <button id="cardPlace">${c.geo === 'manual' ? 'Move pin' : 'Place pin by hand'}</button>
        ${c.geo === 'manual' ? '<button id="cardUnplace">Use city location</button>' : ''}
        ${c.maps ? '<button id="cardMaps">Google Maps</button>' : ''}
      </div>
      <div class="grp">Outreach</div>
      <div class="acts">
        <button id="cardMail"${!c.email || c.dnc ? ' disabled' : ''} title="${c.email ? 'Write an email from a template' : 'No email address'}">✉ Email…</button>
        <button id="cardPotential" class="${c.status === 'potential' ? 'on' : ''}">★ Potential sale</button>
        <button id="cardNot" class="${c.status === 'notinterested' ? 'on' : ''}">✕ Not interested</button>
        <button id="cardSched">🕒 ${c.schedule && c.schedule.at ? 'Rescheduled…' : 'Schedule…'}</button>
      </div>
      ${c.schedule && c.schedule.at ? `<div class="small">🕒 Next outreach <b>${esc(new Date(c.schedule.at).toLocaleString())}</b> by ${esc(c.schedule.by)} · <button class="link" id="cardUnsched">cancel</button></div>` : ''}
      <label class="chk"><input type="checkbox" id="cardDnc"${c.dnc ? ' checked' : ''}> Do not contact (blocks every send)</label>
      ${msgs.length ? `<div class="mini-msgs">${msgs.slice(0, 6).map(m => `<div class="mm${m.dir === 'in' && !m.readBy ? ' unread' : ''}" data-msg="${m.id}"><span>${m.dir === 'in' ? '↩' : '→'} ${esc(m.subject || '(no subject)')}</span><span class="muted">${esc(m.dir === 'in' ? (m.readBy ? 'read by ' + m.readBy : 'unread') : m.sentBy || '')} · ${esc(fmtTime(m.at))}</span></div>`).join('')}${msgs.length > 6 ? `<button class="link" id="cardAllMail">all ${msgs.length} emails</button>` : ''}</div>` : '<p class="muted small">No emails yet.</p>'}
      <div class="grp">Company</div>
      ${CARD_FIELDS.map(([k, l]) => f(k, l, c[k])).join('')}
      <label class="f top"><span>Notes</span><textarea data-f="notes" rows="3">${esc(c.notes || '')}</textarea></label>
      <div class="grp">Other fields <button class="link" id="cardAddField">add</button></div>
      ${Object.entries(c.x || {}).map(([k, v]) => f('x:' + k, k, v)).join('') || '<p class="muted small">None</p>'}
      <p class="muted small">Edits sync to the whole team and are stamped with your name. <button class="link" id="cardDelete">Delete company</button></p>`;
    el.querySelectorAll('[data-f]').forEach(inp => {
      inp.addEventListener('change', async () => {
        const v = inp.value.trim();
        try { await dd.setField(id, inp.dataset.f, v || null); } catch (e) { toast(cleanErr(e)); }
      });
    });
    const q = s => el.querySelector(s);
    if (q('#cardFly')) q('#cardFly').onclick = () => { flyToCompany(id); setTimeout(() => quickView(id), 900); };
    q('#cardPlace').onclick = () => pick(`Click the map to place <b>${esc(c.name)}</b>`, ll => dd.setPlace(c.id, ll.lat, ll.lng));
    if (q('#cardUnplace')) q('#cardUnplace').onclick = () => dd.setPlace(id, null, null);
    if (q('#cardMaps')) q('#cardMaps').onclick = () => dd.openExternal(c.maps);
    q('#cardMail').onclick = () => emit('compose', { companyId: id });
    q('#cardPotential').onclick = () => dd.out('outcome', { id, outcome: c.status === 'potential' ? 'read' : 'potential' });
    q('#cardNot').onclick = () => dd.out('outcome', { id, outcome: c.status === 'notinterested' ? 'read' : 'notinterested' });
    q('#cardSched').onclick = () => emit('schedule', { companyId: id });
    if (q('#cardUnsched')) q('#cardUnsched').onclick = () => dd.out('schedule', { companyId: id, at: null });
    q('#cardDnc').onchange = e => dd.setField(id, 'dnc', e.target.checked || null);
    el.querySelectorAll('[data-msg]').forEach(r => r.onclick = () => emit('open-message', r.dataset.msg));
    if (q('#cardAllMail')) q('#cardAllMail').onclick = () => emit('show-emails', id);
    q('#cardAddField').onclick = async () => { const k = await ask('New field name'); if (k && k.trim()) await dd.setField(id, 'x:' + k.trim().slice(0, 80), '—'); };
    q('#cardDelete').onclick = async () => { if (confirm(`Delete ${c.name} for the whole team?`)) { await dd.deleteCompanies([id]); toast(`Deleted ${c.name}`, { undo: () => dd.restoreCompanies([id]) }); } };
    showPane('card');
  }

  // ------------------------------------------------------------ pick a point on the map
  function pick(label, cb, cursor = 'crosshair') {
    const bar = $('#placing'); bar.hidden = false; bar.querySelector('span').innerHTML = label;
    DDMap.pickPoint((ll, pt) => { bar.hidden = true; cb(ll, pt); }, cursor);
  }
  function cancelPick() { DDMap.cancelPick(); $('#placing').hidden = true; emit('pick-cancel'); }
  $('#placeCancel').onclick = cancelPick;

  // ------------------------------------------------------------ menus & toasts
  function menu(x, y, items) {
    const m = $('#menu');
    m.innerHTML = items.map((it, i) => it ? `<button data-i="${i}"${it[2] ? ' disabled' : ''}>${it[0]}</button>` : '<hr>').join('');
    m.hidden = false;
    const r = m.getBoundingClientRect();
    m.style.left = Math.min(x, innerWidth - r.width - 6) + 'px';
    m.style.top = Math.min(y, innerHeight - r.height - 6) + 'px';
    m.onclick = e => { const b = e.target.closest('[data-i]'); if (!b) return; m.hidden = true; items[+b.dataset.i][1](); };
  }
  window.addEventListener('mousedown', e => { if (!e.target.closest('#menu')) $('#menu').hidden = true; }, true);
  // Electron has no window.prompt: a small dialog that resolves to the text, or null on cancel.
  function ask(label, value = '', o = {}) {
    return new Promise(res => {
      const d = document.createElement('dialog'); d.className = 'dlg ask';
      d.innerHTML = `<h2>${esc(label)}</h2>${o.hint ? `<p class="muted small">${esc(o.hint)}</p>` : ''}<input class="ask-in" value="${esc(value)}" placeholder="${esc(o.placeholder || '')}"><div class="acts"><button data-a="0">Cancel</button><button class="primary" data-a="1">OK</button></div>`;
      document.body.appendChild(d);
      const inp = d.querySelector('input');
      const done = v => { d.close(); d.remove(); res(v); };
      d.querySelector('[data-a="0"]').onclick = () => done(null);
      d.querySelector('[data-a="1"]').onclick = () => done(inp.value);
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); done(inp.value); } });
      d.addEventListener('cancel', e => { e.preventDefault(); done(null); });
      d.showModal(); inp.focus(); inp.select();
    });
  }
  let toastTimer = null;
  function toast(msg, o = {}) {
    addLog({ at: Date.now(), msg: String(msg).replace(/<[^>]+>/g, '') });
    const t = $('#toast');
    t.innerHTML = `<span>${esc(msg)}</span>${o.undo ? '<button id="toastUndo">Undo</button>' : ''}`;
    t.hidden = false;
    if (o.undo) t.querySelector('#toastUndo').onclick = () => { o.undo(); t.hidden = true; };
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, o.undo ? 8000 : 4500);
  }
  function addLog(l) {
    const box = $('#log');
    const d = document.createElement('div');
    d.textContent = new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' ' + l.msg;
    box.prepend(d);
    while (box.children.length > 120) box.lastChild.remove();
  }

  // ------------------------------------------------------------ search & filters
  $('#q').addEventListener('input', e => { const v = e.target.value.trim().toLowerCase(); F.q = v ? v.split(/\s+/) : ''; applySoon(); });
  for (const k of [...ORDER, 'type', 'user']) {
    $('#f-' + k).addEventListener('change', e => {
      F[k] = e.target.value;
      if (ORDER.includes(k)) for (const b of ORDER.slice(ORDER.indexOf(k) + 1)) F[b] = '';
      apply();
      flyToFiltered();
    });
  }
  $('#f-address').addEventListener('input', e => { F.address = e.target.value.trim().toLowerCase(); applySoon(); });
  $('#clearFilters').onclick = () => {
    Object.keys(F).forEach(k => { F[k] = ''; }); $('#q').value = ''; $('#f-address').value = ''; S.statusOff.clear(); renderStatusChips(); apply();
  };
  function flyToFiltered() {
    const pts = S.filtered.filter(c => c.lat != null);
    if (!pts.length) return;
    let w = 180, s = 90, e = -180, n = -90;
    for (const c of pts) { w = Math.min(w, c.lon); e = Math.max(e, c.lon); s = Math.min(s, c.lat); n = Math.max(n, c.lat); }
    if (e - w < 0.02 && n - s < 0.02) DDMap.flyTo(w, s, 13); else DDMap.fit([[w, s], [e, n]]);
  }
  $('#sideHide').onclick = () => { $('#side').hidden = true; $('#sideShow').hidden = false; dd.saveSettings({ panel: { side: false } }); setTimeout(() => DDMap.map.resize(), 0); };
  $('#sideShow').onclick = () => { $('#side').hidden = false; $('#sideShow').hidden = true; dd.saveSettings({ panel: { side: true } }); setTimeout(() => DDMap.map.resize(), 0); };

  // ------------------------------------------------------------ import
  const dlg = $('#importDlg');
  async function openImport(preview) {
    if (!preview) return;
    let sheet = preview.sheets.find(s => s.name === preview.best) || preview.sheets[0];
    const fieldOpts = sel => `<option value="skip"${sel === 'skip' ? ' selected' : ''}>— skip —</option>` + preview.fields.map(f => `<option value="${f.key}"${sel === f.key ? ' selected' : ''}>${esc(f.label)}</option>`).join('') + `<option value="__x"${sel && sel.startsWith('x:') ? ' selected' : ''}>Keep as custom field</option>`;
    const draw = () => {
      const m = sheet.mapping;
      const mapped = Object.values(m);
      const warn = [];
      if (!mapped.includes('name')) warn.push('No column is set as <b>Company</b>.');
      if (!mapped.includes('city') && !mapped.includes('country')) warn.push('No <b>City</b> or <b>Country</b> column: companies cannot be placed on the map.');
      if (!mapped.includes('email')) warn.push('No <b>Email</b> column: outreach will need emails added later.');
      dlg.innerHTML = `<h2>Import ${esc(preview.file)}</h2>
        <div class="row">
          <label>Category (layer) name<input id="imName" value="${esc(preview.categoryName)}"></label>
          <label style="flex:0 0 220px">Sheet<select id="imSheet">${preview.sheets.map(s => `<option${s === sheet ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
        </div>
        ${preview.exists ? '<div class="note">This category exists already: rows are merged by company name + city (or email). Changed cells are updated, nothing is deleted.</div>' : ''}
        <div class="note">${sheet.rowCount.toLocaleString()} rows. Check what each column is; unmatched columns are kept as custom fields. Rows that are only notes are skipped. The import reaches every teammate's PC.</div>
        ${warn.length ? `<div class="note warn">${warn.join('<br>')}</div>` : ''}
        <div class="map-table"><table><thead><tr><th>Column in file</th><th>Use as</th>${[0, 1, 2].map(i => `<th>Row ${i + 1}</th>`).join('')}</tr></thead><tbody>
        ${sheet.headers.map((h, i) => `<tr><td>${esc(h)}</td><td><select data-h="${esc(h)}">${fieldOpts(m[h])}</select></td>${[0, 1, 2].map(r => `<td class="ex">${esc((sheet.sample[r] || [])[i])}</td>`).join('')}</tr>`).join('')}
        </tbody></table></div>
        <div class="err" id="imErr"></div>
        <div class="acts"><button id="imCancel">Cancel</button><button class="primary" id="imGo">Import</button></div>`;
      dlg.querySelector('#imSheet').onchange = e => { sheet = preview.sheets.find(s => s.name === e.target.value); draw(); };
      dlg.querySelectorAll('select[data-h]').forEach(s => s.onchange = () => {
        const h = s.dataset.h, v = s.value;
        if (v !== 'skip' && v !== '__x') for (const k of Object.keys(m)) if (m[k] === v && k !== h) m[k] = 'x:' + k;
        m[h] = v === '__x' ? 'x:' + h : v;
        draw();
      });
      dlg.querySelector('#imCancel').onclick = () => dlg.close();
      dlg.querySelector('#imGo').onclick = async () => {
        const btn = dlg.querySelector('#imGo'); btn.disabled = true; btn.textContent = 'Importing…';
        try {
          const r = await dd.importRun({ token: preview.token, sheet: sheet.name, mapping: sheet.mapping, categoryName: dlg.querySelector('#imName').value });
          dlg.close();
          await load();
          flyToFiltered();
          toast(`Imported "${r.categoryName}": ${r.added.toLocaleString()} new, ${r.updated.toLocaleString()} updated. Locating places…`);
        } catch (e) { dlg.querySelector('#imErr').textContent = cleanErr(e); btn.disabled = false; btn.textContent = 'Import'; }
      };
    };
    draw();
    dlg.showModal();
  }
  $('#importBtn').onclick = async () => { try { openImport(await dd.importPick()); } catch (e) { toast(cleanErr(e)); } };

  // File drops: chat takes them when the drop lands on it, otherwise they are imports.
  let dragDepth = 0;
  window.addEventListener('dragenter', e => { if (e.dataTransfer.types.includes('Files') && !e.target.closest('#p-chat')) { dragDepth++; $('#drop').hidden = false; } });
  window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#drop').hidden = true; } });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', async e => {
    e.preventDefault(); dragDepth = 0; $('#drop').hidden = true;
    if (e.target.closest('#p-chat')) return;
    const f = e.dataTransfer.files[0]; if (!f) return;
    try { openImport(await dd.importFile(f)); } catch (err) { toast(cleanErr(err)); }
  });

  // ------------------------------------------------------------ team
  const tdlg = $('#teamDlg');
  async function openTeam() {
    const st = await dd.state();
    const key = st.team ? await dd.teamKey() : null;
    const acc = st.outreach.account;
    tdlg.innerHTML = `<h2>Team</h2>
      <div class="row"><label>Your name (shown to the team)${acc ? ' — taken from your mail account' : ''}<input id="tmName" value="${esc(st.profile.name)}"${acc ? ' disabled' : ''}></label></div>
      ${key ? `<p class="small muted">Team key: paste this on every PC that should share this data. Anyone with the key can join, so share it privately.</p>
        <code class="key">${esc(key)}</code>
        <div class="row" style="margin-top:8px"><button id="tmCopy">Copy key</button><span class="spacer"></span><button id="tmLeave">Leave team</button></div>
        <div class="who">${S.online.map(p => `<div><span class="dot on"></span><b>${esc(p.name)}</b>${p.me ? ' (you)' : ''}${p.meetingUntil > Date.now() ? ` <span class="meet">📅 in a meeting until ${esc(new Date(p.meetingUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</span>` : ''}${p.email ? ` <span class="muted">${esc(p.email)}</span>` : ''}</div>`).join('')}</div>`
      : `<p class="small muted">Not in a team yet. Create one on the first PC, then paste its key on the others. Data syncs directly between PCs, no server.</p>
        <div class="row"><button class="primary" id="tmCreate">Create a new team</button></div>
        <div class="row"><label>Or join with a key<input id="tmKey" placeholder="dd-…"></label><button id="tmJoin" style="align-self:end">Join</button></div>`}
      <p class="small muted">If teammates never appear, a firewall may block direct connections between the PCs: install <a data-url="https://tailscale.com/download/windows">Tailscale</a> on each PC (needs admin) and they will find each other.</p>
      <div class="err" id="tmErr"></div>
      <div class="acts"><button id="tmClose">Close</button></div>`;
    const err = m => { tdlg.querySelector('#tmErr').textContent = m; };
    const q = s => tdlg.querySelector(s);
    q('#tmName').onchange = async e => { S.profile = await dd.setProfile({ name: e.target.value }); };
    q('#tmClose').onclick = () => tdlg.close();
    tdlg.querySelectorAll('[data-url]').forEach(a => a.onclick = () => dd.openExternal(a.dataset.url));
    if (q('#tmCopy')) q('#tmCopy').onclick = () => { navigator.clipboard.writeText(key); q('#tmCopy').textContent = 'Copied'; };
    if (q('#tmLeave')) q('#tmLeave').onclick = async () => { if (confirm('Leave the team? Your local copy of the data stays on this PC.')) { await dd.teamLeave(); openTeam(); } };
    if (q('#tmCreate')) q('#tmCreate').onclick = async () => { try { await dd.teamCreate(); openTeam(); } catch (e) { err(cleanErr(e)); } };
    if (q('#tmJoin')) q('#tmJoin').onclick = async () => { try { await dd.teamJoin(q('#tmKey').value); openTeam(); } catch (e) { err(cleanErr(e)); } };
    if (!tdlg.open) tdlg.showModal();
  }
  $('#online').onclick = openTeam;
  let teamJoined = false;
  function renderOnline(list) {
    S.online = list;
    const me = list.find(p => p.me);
    if (me) S.profile = { ...S.profile, ...me };
    const others = list.filter(p => !p.me);
    $('#online').classList.toggle('on', others.length > 0);
    const nm = p => esc(p.name) + (p.meetingUntil > Date.now() ? ' 📅' : '');
    $('#onlineText').innerHTML = others.length ? `${list.length} online: ${list.map(nm).join(', ')}` : (teamJoined ? 'only you online' : 'no team');
    $('#online').title = list.map(p => p.name + (p.me ? ' (you)' : '') + (p.meetingUntil > Date.now() ? ` — in a meeting until ${new Date(p.meetingUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '')).join('\n');
    emit('peers', list);
  }

  // ------------------------------------------------------------ status bits
  function renderGeo(g) {
    const el = $('#geo');
    if (!g || (!g.running && !g.pending)) { el.hidden = true; return; }
    el.hidden = false;
    el.textContent = g.paused ? `Locating paused · ${g.pending.toLocaleString()} places left`
      : !g.leader ? `📍 ${g.pending.toLocaleString()} places being located by a teammate's PC`
      : `📍 Locating ${g.pending.toLocaleString()} places${g.current ? ' · ' + g.current : ''}`;
    el.onclick = async () => renderGeo(await dd.geocodePause(!g.paused));
  }
  setInterval(() => { $('#utc').textContent = 'UTC ' + new Date().toISOString().slice(11, 19); }, 1000);

  let reloadTimer = null, lastReload = 0;
  function reloadSoon() {
    if (reloadTimer) return;
    const wait = Math.max(150, 1500 - (Date.now() - lastReload));
    reloadTimer = setTimeout(async () => { reloadTimer = null; lastReload = Date.now(); await load(); }, wait);
  }
  let patchTimer = null;
  function patchPlaces(list) {
    const m = new Map(list.map(p => [p.key, p]));
    for (const c of S.companies) {
      if (c.geo === 'manual') continue;
      const p = m.get(c.pk); if (!p) continue;
      if (p.lat != null) { c.lat = p.lat; c.lon = p.lon; c.geo = 'ok'; }
      else if (p.status === 'failed') { c.lat = c.lon = undefined; c.geo = 'failed'; }
      else { c.lat = c.lon = undefined; c.geo = 'pending'; }
    }
    if (!patchTimer) patchTimer = setTimeout(() => { patchTimer = null; apply(); }, 2000);
  }
  let msgTimer = null;
  function onChanged({ entities }) {
    if (entities.some(e => ['company', 'category'].includes(e))) reloadSoon();
    if (entities.includes('msg')) { clearTimeout(msgTimer); msgTimer = setTimeout(loadMessages, 200); }
    emit('changed', entities);
  }

  window.App = {
    $, esc, cleanErr, fmtTime, S, M, F, on, emit, load, loadMessages, apply, applySoon, matches, renderCard, quickView, listView, flyToCompany,
    showPane, closePane, togglePane, get activePane() { return activePane; }, get cardId() { return cardId; },
    pick, cancelPick, menu, ask, toast, addLog, statusLabel, statusColor, renderStatusChips, renderLayers, renderOnline, renderGeo, onChanged, patchPlaces, openTeam,
    tools: { team: openTeam },
    set teamJoined(v) { teamJoined = v; }, flyToFiltered, renderLegend,
  };
})();
