// Card windows on the map. Right-click empty map → card menu. Shared cards (synced): Note, Office,
// Client, Project. Personal cards (this PC): Browser (tabs), Website, API value, WhatsApp /
// Messenger / Teams. Windows move, resize, snap to corners, maximise to the map, minimise to their
// pin (cards with a place) or to a tab on the strip along the bottom. Window state is personal.
(function () {
  const { $, esc, S } = App;
  const W = { wins: new Map(), z: 10, state: {}, shared: [], personal: [], markers: new Map(), pausedMedia: new Map() };
  const KINDS = {
    note: { icon: '📝', name: 'Note', shared: true }, office: { icon: '🏢', name: 'Office', shared: true }, client: { icon: '🤝', name: 'Client', shared: true },
    project: { icon: '📁', name: 'Project', shared: true }, browser: { icon: '🌐', name: 'Browser' }, website: { icon: '🌍', name: 'Website' }, api: { icon: '📈', name: 'API value' },
    whatsapp: { icon: '💬', name: 'WhatsApp', url: 'https://web.whatsapp.com/' }, messenger: { icon: '💭', name: 'Messenger', url: 'https://www.messenger.com/' }, teams: { icon: '👥', name: 'Teams', url: 'https://teams.microsoft.com/' },
    focus: { icon: '▣', name: 'Focus area' },
  };
  const PROJECT_STATUS = ['Planned', 'Active', 'On hold', 'Done'];
  const saveState = () => { clearTimeout(W.st); W.st = setTimeout(() => dd.saveSettings({ windows: W.state }), 400); };
  const savePersonal = () => dd.saveSettings({ pcards: W.personal });
  const area = () => $('#wins').getBoundingClientRect();

  // ------------------------------------------------------------ generic window
  function create(o) {
    if (W.wins.has(o.id)) { const w = W.wins.get(o.id); restore(o.id); return w; }
    const st = W.state[o.id] = W.state[o.id] || {};
    const a = area();
    const size = o.size || [420, 320];
    if (st.w == null) {
      let x = 40 + (W.wins.size % 6) * 28, y = 50 + (W.wins.size % 6) * 24;
      if (o.at) { x = o.at.x + 18; y = o.at.y - 30; }
      Object.assign(st, { x: Math.max(4, Math.min(x, a.width - size[0] - 4)), y: Math.max(4, Math.min(y, a.height - size[1] - 30)), w: size[0], h: size[1] });
    }
    const el = document.createElement('div');
    el.className = 'win'; el.dataset.id = o.id;
    el.innerHTML = `<div class="win-h"><span class="win-i">${o.icon || '▢'}</span><span class="win-t">${esc(o.title || '')}</span><span class="spacer"></span>${o.extraButtons || ''}<button data-w="snap" title="Snap to a corner">◰</button><button data-w="min" title="${o.anchored ? 'Minimise to its pin' : 'Minimise to the strip'}">▁</button><button data-w="max" title="Maximise">□</button><button data-w="close" title="Close">✕</button></div><div class="win-b"></div><div class="win-rs"></div>`;
    $('#wins').appendChild(el);
    const w = { id: o.id, el, body: el.querySelector('.win-b'), o };
    W.wins.set(o.id, w);
    place(w);
    front(w);
    el.addEventListener('mousedown', () => front(w), true);
    const head = el.querySelector('.win-h');
    head.addEventListener('mousedown', e => { if (e.target.closest('button,input,select')) return; drag(e, w, 'move'); });
    head.addEventListener('dblclick', e => { if (!e.target.closest('button,input')) toggleMax(o.id); });
    el.querySelector('.win-rs').addEventListener('mousedown', e => drag(e, w, 'size'));
    head.addEventListener('click', e => {
      const b = e.target.closest('[data-w]'); if (!b) return;
      const k = b.dataset.w;
      if (k === 'close') close(o.id);
      else if (k === 'min') minimise(o.id);
      else if (k === 'max') toggleMax(o.id);
      else if (k === 'snap') { const order = [null, 'tl', 'tr', 'br', 'bl']; st.snap = order[(order.indexOf(st.snap || null) + 1) % order.length]; st.max = false; place(w); saveState(); }
    });
    if (o.build) o.build(w.body, w);
    st.open = true; st.min = false; saveState();
    return w;
  }
  function place(w) {
    const st = W.state[w.id], el = w.el, a = area();
    el.classList.toggle('max', !!st.max);
    if (st.max) { Object.assign(el.style, { left: '0px', top: '0px', width: a.width + 'px', height: a.height + 'px' }); }
    else {
      let x = st.x, y = st.y;
      const ww = Math.min(st.w, a.width - 8), hh = Math.min(st.h, a.height - 8);
      if (st.snap) { x = st.snap[1] === 'l' ? 6 : a.width - ww - 6; y = st.snap[0] === 't' ? 40 : a.height - hh - ($('#mapWrap').classList.contains('with-reel') ? 64 : 34); }
      x = Math.max(0, Math.min(x, a.width - 80)); y = Math.max(0, Math.min(y, a.height - 30));
      Object.assign(el.style, { left: x + 'px', top: y + 'px', width: ww + 'px', height: hh + 'px' });
    }
    el.querySelector('[data-w="snap"]').classList.toggle('on', !!st.snap);
    if (w.o.onResize) w.o.onResize();
  }
  function front(w) { w.el.style.zIndex = ++W.z; }
  function drag(e, w, mode) {
    e.preventDefault();
    const st = W.state[w.id];
    if (st.max && mode === 'move') return;
    const sx = e.clientX, sy = e.clientY, r = w.el.getBoundingClientRect(), a = area();
    const ox = r.left - a.left, oy = r.top - a.top, ow = r.width, oh = r.height;
    w.el.classList.add('dragging');
    const move = ev => {
      if (mode === 'move') { st.snap = null; st.x = ox + ev.clientX - sx; st.y = oy + ev.clientY - sy; }
      else { st.w = Math.max(240, ow + ev.clientX - sx); st.h = Math.max(140, oh + ev.clientY - sy); if (st.snap) { st.x = ox; st.y = oy; st.snap = null; } }
      place(w);
    };
    const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); w.el.classList.remove('dragging'); saveState(); };
    addEventListener('mousemove', move); addEventListener('mouseup', up);
  }
  function toggleMax(id) { const w = W.wins.get(id); if (!w) return; const st = W.state[id]; st.max = !st.max; place(w); saveState(); }
  function minimise(id) {
    const w = W.wins.get(id); if (!w) return;
    const st = W.state[id]; st.min = true; saveState();
    w.el.hidden = true;
    if (!w.o.anchored) strip();
    if (w.o.onMinimise) w.o.onMinimise();
  }
  function restore(id) {
    const w = W.wins.get(id); if (!w) return;
    W.state[id].min = false; saveState();
    w.el.hidden = false; front(w); place(w); strip();
  }
  function close(id) {
    const w = W.wins.get(id); if (!w) return;
    if (w.o.onClose && w.o.onClose() === false) return;
    w.el.remove(); W.wins.delete(id);
    if (W.state[id]) { W.state[id].open = false; W.state[id].min = false; } saveState(); strip();
  }
  function strip() {
    const list = [...W.wins.values()].filter(w => W.state[w.id].min && !w.o.anchored);
    const s = $('#strip'); s.hidden = !list.length;
    s.innerHTML = list.map(w => `<button data-s="${w.id}" title="Restore">${w.o.icon || '▢'} ${esc(w.el.querySelector('.win-t').textContent.slice(0, 30))}</button>`).join('');
  }
  $('#strip').addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (b) restore(b.dataset.s); });
  window.addEventListener('resize', () => { for (const w of W.wins.values()) if (!w.el.hidden) place(w); });
  const setTitle = (id, t) => { const w = W.wins.get(id); if (w) w.el.querySelector('.win-t').textContent = t; };

  // ------------------------------------------------------------ markers (cards with a place)
  function cardsAll() { return [...W.shared.map(c => ({ ...c, _shared: true })), ...W.personal]; }
  function drawMarkers() {
    if (!DDMap.map) return;
    const keep = new Set();
    for (const c of cardsAll()) {
      if (c.lat == null || c.lon == null) continue;
      keep.add(c.id);
      let mk = W.markers.get(c.id);
      const label = c.title || KINDS[c.kind].name;
      if (!mk) {
        const el = document.createElement('div'); el.className = 'cm';
        el.addEventListener('click', e => { e.stopPropagation(); openCard(c.id); });
        el.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); cardMenu(c.id, e.clientX, e.clientY); });
        el.addEventListener('mouseenter', () => hover(c.id, el));
        el.addEventListener('mouseleave', () => { clearTimeout(W.hoverT); W.hoverT = setTimeout(() => { const q = $('#cardQv'); if (q && !q.matches(':hover')) q.remove(); }, 250); });
        mk = new maplibregl.Marker({ element: el, anchor: 'bottom', draggable: true }).setLngLat([c.lon, c.lat]).addTo(DDMap.map);
        mk.on('dragend', () => { const ll = mk.getLngLat(); saveCardField(c.id, { lat: ll.lat, lon: ll.lng }); });
        W.markers.set(c.id, mk);
      } else mk.setLngLat([c.lon, c.lat]);
      const el = mk.getElement();
      el.innerHTML = `<span class="cm-i">${KINDS[c.kind] ? KINDS[c.kind].icon : '▢'}</span><span class="cm-t">${esc(label.slice(0, 28))}</span>`;
      el.classList.toggle('shared', !!c._shared);
      el.classList.toggle('open', W.wins.has(c.id) && !W.state[c.id].min);
    }
    for (const [id, mk] of W.markers) if (!keep.has(id)) { mk.remove(); W.markers.delete(id); }
    drawLinks();
  }
  // Quick view on hover.
  function hover(id, el) {
    clearTimeout(W.hoverT);
    const c = cardsAll().find(x => x.id === id); if (!c) return;
    document.querySelectorAll('#cardQv').forEach(x => x.remove());
    const q = document.createElement('div'); q.id = 'cardQv'; q.className = 'card-qv';
    const k = KINDS[c.kind] || {};
    const extra = c.kind === 'project' ? `<div class="small">${esc(c.status || 'Planned')}</div>` : c.kind === 'api' ? `<div class="big">${esc(c.value == null ? '…' : String(c.value))}</div>` : '';
    q.innerHTML = `<b>${k.icon || ''} ${esc(c.title || k.name)}</b>${extra}<div class="muted small">${esc(String(c.text || c.url || c.place || '').slice(0, 160))}</div><div class="muted small">${c._shared ? 'Shared · ' + esc(c.createdBy || '') : 'Only on this PC'}</div><div class="acts"><button data-o>Open</button>${W.wins.has(id) && !W.state[id].min ? '<button data-m>Minimise</button>' : ''}</div>`;
    document.body.appendChild(q);
    const r = el.getBoundingClientRect();
    q.style.left = Math.min(r.left, innerWidth - 260) + 'px'; q.style.top = Math.max(6, r.top - q.offsetHeight - 8) + 'px';
    q.querySelector('[data-o]').onclick = () => { q.remove(); openCard(id); };
    if (q.querySelector('[data-m]')) q.querySelector('[data-m]').onclick = () => { q.remove(); minimise(id); drawMarkers(); };
    q.addEventListener('mouseleave', () => q.remove());
  }
  // Links between offices / clients / projects, drawn as dashed lines.
  function drawLinks() {
    const m = DDMap.map; if (!m || !m.getLayer('dd-cluster-glow')) return;
    const all = cardsAll(); const byId = new Map(all.map(c => [c.id, c]));
    const f = [];
    for (const c of all) for (const l of [].concat(c.links || [], c.parent ? [c.parent] : [])) {
      const o = byId.get(l); if (!o || o.lat == null || c.lat == null) continue;
      f.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[c.lon, c.lat], [o.lon, o.lat]] } });
    }
    const data = { type: 'FeatureCollection', features: f };
    if (!m.getSource('dd-links')) {
      m.addSource('dd-links', { type: 'geojson', data });
      m.addLayer({ id: 'dd-links', type: 'line', source: 'dd-links', paint: { 'line-color': Schemes.current().ui.hud, 'line-width': 1.6, 'line-dasharray': [2, 2], 'line-opacity': 0.75 } }, 'dd-cluster-glow');
    } else m.getSource('dd-links').setData(data);
  }
  Schemes.onChange(s => { if (DDMap.map && DDMap.map.getLayer('dd-links')) DDMap.map.setPaintProperty('dd-links', 'line-color', s.ui.hud); });

  // ------------------------------------------------------------ cards
  async function loadShared() { W.shared = (await dd.cards()).filter(c => c.kind); drawMarkers(); for (const c of W.shared) if (W.wins.has(c.id)) refreshShared(c.id); }
  async function saveCardField(id, patch) {
    const sh = W.shared.find(c => c.id === id);
    if (sh) { Object.assign(sh, patch); await dd.saveCard({ id, ...patch }); }
    else { const p = W.personal.find(c => c.id === id); if (p) { Object.assign(p, patch); savePersonal(); } }
    drawMarkers();
  }
  async function newCard(kind, lngLat, at) {
    const k = KINDS[kind];
    const base = { kind, title: '', lat: lngLat ? lngLat.lat : null, lon: lngLat ? lngLat.lng : null };
    if (k.shared) {
      const title = kind === 'note' ? '' : await App.ask(`${k.name} name`, '');
      if (title === null) return;
      base.title = title || (kind === 'note' ? 'Note' : k.name);
      const id = await dd.saveCard({ ...base, text: '', status: kind === 'project' ? 'Planned' : null });
      W.shared.push({ id, ...base, text: '', createdBy: S.profile.name });
      drawMarkers(); openCard(id, at);
      return id;
    }
    const id = 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const c = { id, ...base, title: k.name };
    if (kind === 'website') { const u = await App.ask('Website address', 'https://'); if (!u || u === 'https://') return; c.tabs = [{ url: normUrl(u) }]; c.title = hostOf(normUrl(u)); }
    else if (kind === 'browser') c.tabs = [{ url: 'https://www.google.com/' }];
    else if (KINDS[kind].url) { c.tabs = [{ url: KINDS[kind].url }]; c.single = true; }
    else if (kind === 'api') { const u = await App.ask('JSON address (API URL)', 'https://api.coinbase.com/v2/prices/BTC-EUR/spot'); if (!u) return; c.url = u; c.path = (await App.ask('Value path in the answer', 'data.amount', { hint: 'Dots between keys, e.g. data.amount. Leave empty for the whole answer.' })) || ''; c.every = 60; c.title = hostOf(u); }
    W.personal.push(c); savePersonal();
    drawMarkers(); openCard(id, at);
    return id;
  }
  function openCard(id, at) {
    const c = cardsAll().find(x => x.id === id); if (!c) return;
    const k = KINDS[c.kind] || {};
    if (W.wins.has(id)) { restore(id); drawMarkers(); return; }
    const anchored = c.lat != null;
    if (c.kind === 'browser' || c.kind === 'website' || k.url) return openBrowser(c, at);
    create({
      id, title: c.title || k.name, icon: k.icon, anchored, at, size: c.kind === 'note' ? [300, 220] : c.kind === 'api' ? [300, 180] : [380, 320],
      build: body => { body.classList.add('card-b'); if (c._shared) buildShared(body, c); else buildApi(body, c); },
      onMinimise: drawMarkers, onClose: () => { setTimeout(drawMarkers, 0); if (c.timer) clearInterval(c.timer); },
      extraButtons: '<button data-w2="menu" title="More">⋯</button>',
    });
    const w = W.wins.get(id);
    w.el.querySelector('[data-w2="menu"]').onclick = e => cardMenu(id, e.clientX, e.clientY);
    drawMarkers();
  }
  function buildShared(body, c) {
    const others = W.shared.filter(x => x.id !== c.id && ['office', 'client', 'project'].includes(x.kind));
    body.innerHTML = `${c.kind !== 'note' ? `<input class="cb-title" data-f="title" value="${esc(c.title)}" placeholder="Name">` : ''}
      ${c.kind === 'project' ? `<select data-f="status">${PROJECT_STATUS.map(s => `<option${(c.status || 'Planned') === s ? ' selected' : ''}>${s}</option>`).join('')}</select>` : ''}
      ${c.kind === 'office' || c.kind === 'client' ? `<input data-f="place" value="${esc(c.place || '')}" placeholder="Place / address">` : ''}
      <textarea data-f="text" placeholder="${c.kind === 'note' ? 'Write a note for the team…' : 'Details, notes…'}">${esc(c.text || '')}</textarea>
      ${c.kind !== 'note' && others.length ? `<label class="small muted">Linked to <select data-f="links" multiple size="3">${others.map(o => `<option value="${o.id}"${(c.links || []).includes(o.id) ? ' selected' : ''}>${KINDS[o.kind].icon} ${esc(o.title)}</option>`).join('')}</select></label>` : ''}
      <div class="muted small cb-by">Shared with the team · ${esc(c._user || c.createdBy || '')}${c._at ? ' · ' + esc(App.fmtTime(c._at)) : ''}</div>`;
    body.querySelectorAll('[data-f]').forEach(inp => {
      const ev = inp.tagName === 'TEXTAREA' || inp.type === 'text' || inp.tagName === 'INPUT' ? 'input' : 'change';
      inp.addEventListener(ev, () => {
        clearTimeout(inp._t);
        inp._t = setTimeout(() => {
          const v = inp.multiple ? [...inp.selectedOptions].map(o => o.value) : inp.value;
          saveCardField(c.id, { [inp.dataset.f]: v });
          if (inp.dataset.f === 'title') setTitle(c.id, v || KINDS[c.kind].name);
        }, ev === 'input' ? 500 : 0);
      });
    });
  }
  function refreshShared(id) {
    const w = W.wins.get(id); const c = W.shared.find(x => x.id === id); if (!w || !c) return;
    if (w.body.contains(document.activeElement)) return; // don't overwrite while typing
    buildShared(w.body, { ...c, _shared: true });
    setTitle(id, c.title || KINDS[c.kind].name);
  }
  function buildApi(body, c) {
    const val = (j, p) => p ? p.split('.').reduce((o, k) => (o == null ? o : o[/^\d+$/.test(k) ? +k : k]), j) : j;
    body.innerHTML = `<div class="api-v">…</div><div class="muted small api-s"></div><div class="api-cfg"><input data-k="url" value="${esc(c.url)}"><input data-k="path" value="${esc(c.path || '')}" placeholder="value path, e.g. data.amount"><select data-k="every">${[15, 60, 300, 900, 3600].map(s => `<option value="${s}"${+c.every === s ? ' selected' : ''}>every ${s < 60 ? s + ' s' : s / 60 + ' min'}</option>`).join('')}</select></div>`;
    const tick = async () => {
      try {
        const j = await dd.fetchJson(c.url); const v = val(j, c.path);
        c.value = typeof v === 'object' ? JSON.stringify(v).slice(0, 300) : v;
        body.querySelector('.api-v').textContent = c.value == null ? '(nothing at that path)' : String(c.value);
        body.querySelector('.api-s').textContent = 'Updated ' + new Date().toLocaleTimeString();
        drawMarkers();
      } catch (e) { body.querySelector('.api-s').textContent = 'Error: ' + App.cleanErr(e); }
    };
    body.querySelectorAll('[data-k]').forEach(i => i.onchange = () => { c[i.dataset.k] = i.dataset.k === 'every' ? +i.value : i.value.trim(); savePersonal(); clearInterval(c.timer); c.timer = setInterval(tick, (c.every || 60) * 1000); tick(); });
    tick(); clearInterval(c.timer); c.timer = setInterval(tick, (c.every || 60) * 1000);
  }
  function cardMenu(id, x, y) {
    const c = cardsAll().find(k => k.id === id); if (!c) return;
    App.menu(x, y, [
      ['Open', () => openCard(id)],
      c.lat != null ? ['Move to another place…', () => App.pick('Click the map to move the card', ll => saveCardField(id, { lat: ll.lat, lon: ll.lng }))] : ['Put on the map…', () => App.pick('Click the map to place the card', ll => saveCardField(id, { lat: ll.lat, lon: ll.lng }))],
      c.lat != null && !c._shared && ['Take off the map', () => saveCardField(id, { lat: null, lon: null })],
      c.kind !== 'note' && ['Rename…', async () => { const t = await App.ask('Name', c.title); if (t) { saveCardField(id, { title: t }); setTitle(id, t); } }],
      !c._shared && c.tabs && ['Clear this card\'s logins', async () => { if (confirm('Sign out of every site in this card (clears its cookies)?')) { await dd.webClear('persist:ddweb-' + id); App.toast('Logins cleared'); } }],
      null,
      ['Delete card', async () => {
        if (!confirm(`Delete this ${KINDS[c.kind].name.toLowerCase()}${c._shared ? ' for the whole team' : ''}?`)) return;
        close(id);
        if (c._shared) { await dd.deleteCard(id); W.shared = W.shared.filter(k => k.id !== id); }
        else { if (c.timer) clearInterval(c.timer); W.personal = W.personal.filter(k => k.id !== id); savePersonal(); }
        drawMarkers();
      }],
    ].filter(x => x !== false));
  }

  // ------------------------------------------------------------ browser card (tabs, own logins)
  const normUrl = u => { u = String(u || '').trim(); if (!u) return 'about:blank'; if (/^https?:\/\//i.test(u)) return u; if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(u) && !/\s/.test(u)) return 'https://' + u; return 'https://www.google.com/search?q=' + encodeURIComponent(u); };
  const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
  function openBrowser(c, at) {
    const k = KINDS[c.kind];
    c.tabs = c.tabs && c.tabs.length ? c.tabs : [{ url: k.url || 'https://www.google.com/' }];
    c.closed = c.closed || [];
    c.active = Math.min(c.active || 0, c.tabs.length - 1);
    const part = 'persist:ddweb-' + c.id;
    const views = new Map(); // tab object -> webview
    let w;
    const save = () => savePersonal(); // tab objects stay the same (they key the webviews)
    const draw = () => {
      const bar = w.body.querySelector('.br-tabs');
      bar.innerHTML = c.tabs.map((t, i) => `<div class="br-tab${i === c.active ? ' on' : ''}" draggable="true" data-i="${i}" title="${esc(t.url)}"><span>${esc((t.title || hostOf(t.url) || 'New tab').slice(0, 26))}</span>${c.single ? '' : `<button data-x="${i}" title="Close tab">✕</button>`}</div>`).join('') + (c.single ? '' : `<button class="br-new" title="New tab (Ctrl+T)">＋</button><button class="br-undo" title="Reopen closed tab (Ctrl+Shift+T)"${c.closed.length ? '' : ' disabled'}>↶</button>`);
      for (const [t, v] of views) v.classList.toggle('on', c.tabs[c.active] === t);
      const cur = c.tabs[c.active]; w.body.querySelector('.br-url').value = cur ? cur.url : '';
    };
    const addView = t => {
      const v = document.createElement('webview');
      v.setAttribute('partition', part); v.setAttribute('allowpopups', ''); v.setAttribute('src', t.url || 'about:blank');
      v.className = 'br-view';
      v.addEventListener('page-title-updated', e => { t.title = e.title; draw(); save(); if (c.kind === 'website') setTitle(c.id, e.title.slice(0, 40)); });
      v.addEventListener('did-navigate', e => { t.url = e.url; draw(); save(); });
      v.addEventListener('did-navigate-in-page', e => { if (e.isMainFrame) { t.url = e.url; draw(); save(); } });
      v.addEventListener('dom-ready', () => { t.wcid = v.getWebContentsId(); });
      w.body.querySelector('.br-views').appendChild(v);
      views.set(t, v);
      return v;
    };
    const newTab = (url, activate = true) => { const t = { url: normUrl(url || 'https://www.google.com/') }; c.tabs.push(t); addView(t); if (activate) c.active = c.tabs.length - 1; draw(); save(); };
    const closeTab = i => {
      const t = c.tabs[i]; if (!t) return;
      c.closed.push({ url: t.url, title: t.title }); if (c.closed.length > 20) c.closed.shift();
      const v = views.get(t); if (v) v.remove(); views.delete(t);
      c.tabs.splice(i, 1);
      if (!c.tabs.length) { close(c.id); return; }
      c.active = Math.min(c.active >= i ? Math.max(0, c.active - 1) : c.active, c.tabs.length - 1);
      draw(); save();
    };
    const reopen = () => { const t = c.closed.pop(); if (t) newTab(t.url); };
    const view = () => views.get(c.tabs[c.active]);
    w = create({
      id: c.id, title: c.title || k.name, icon: k.icon, anchored: c.lat != null, at, size: [760, 520],
      build: body => {
        body.classList.add('br');
        body.innerHTML = `<div class="br-tabs"></div><div class="br-nav"><button data-n="back" title="Back">‹</button><button data-n="fwd" title="Forward">›</button><button data-n="reload" title="Reload">⟳</button><input class="br-url" placeholder="Address or search"${c.single ? '' : ''}></div><div class="br-views"></div>`;
      },
      onClose: () => { save(); setTimeout(drawMarkers, 0); }, onMinimise: drawMarkers,
      extraButtons: '<button data-w2="menu" title="More">⋯</button>',
    });
    w.el.querySelector('[data-w2="menu"]').onclick = e => cardMenu(c.id, e.clientX, e.clientY);
    for (const t of c.tabs) addView(t);
    draw();
    const body = w.body;
    body.querySelector('.br-tabs').addEventListener('click', e => {
      const x = e.target.closest('[data-x]'); if (x) { e.stopPropagation(); closeTab(+x.dataset.x); return; }
      if (e.target.closest('.br-new')) return newTab();
      if (e.target.closest('.br-undo')) return reopen();
      const t = e.target.closest('.br-tab'); if (t) { c.active = +t.dataset.i; draw(); }
    });
    body.querySelector('.br-tabs').addEventListener('auxclick', e => { const t = e.target.closest('.br-tab'); if (t && e.button === 1 && !c.single) closeTab(+t.dataset.i); });
    // Drag tabs to reorder.
    let dragI = null;
    body.querySelector('.br-tabs').addEventListener('dragstart', e => { const t = e.target.closest('.br-tab'); if (t) { dragI = +t.dataset.i; e.dataTransfer.effectAllowed = 'move'; } });
    body.querySelector('.br-tabs').addEventListener('dragover', e => { if (dragI != null) e.preventDefault(); });
    body.querySelector('.br-tabs').addEventListener('drop', e => {
      const t = e.target.closest('.br-tab'); if (dragI == null || !t) return; e.preventDefault();
      const to = +t.dataset.i; const cur = c.tabs[c.active]; const [m] = c.tabs.splice(dragI, 1); c.tabs.splice(to, 0, m); c.active = c.tabs.indexOf(cur); dragI = null; draw(); save();
    });
    body.querySelector('.br-nav').addEventListener('click', e => {
      const b = e.target.closest('[data-n]'); const v = view(); if (!b || !v) return;
      try { if (b.dataset.n === 'back' && v.canGoBack()) v.goBack(); if (b.dataset.n === 'fwd' && v.canGoForward()) v.goForward(); if (b.dataset.n === 'reload') v.reload(); } catch { /* not ready */ }
    });
    body.querySelector('.br-url').addEventListener('keydown', e => { if (e.key === 'Enter') { const v = view(); const u = normUrl(e.target.value); if (v) v.loadURL(u).catch(() => {}); c.tabs[c.active].url = u; save(); } });
    w.el.addEventListener('keydown', e => {
      if (c.single) return;
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 't') { e.preventDefault(); reopen(); }
      else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 't') { e.preventDefault(); newTab(); }
      else if (e.ctrlKey && e.key.toLowerCase() === 'w') { e.preventDefault(); closeTab(c.active); }
    });
    w.tabs = { newTab, views, card: c };
    drawMarkers();
  }
  // Links a page opens in a new window become new tabs in the same browser card.
  dd.on('web-open', ({ id, url }) => {
    for (const w of W.wins.values()) if (w.tabs) for (const [t] of w.tabs.views) if (t.wcid === id) { if (w.tabs.card.single) dd.openExternal(url); else w.tabs.newTab(url); return; }
    dd.openExternal(url);
  });

  // ------------------------------------------------------------ media pause during meetings
  const PAUSE_JS = `(() => { const out = []; document.querySelectorAll('video,audio').forEach((m, i) => { if (!m.paused) { m.pause(); out.push(i); } }); window.__ddPaused = out; return out.length; })()`;
  const RESUME_JS = `(() => { const els = document.querySelectorAll('video,audio'); (window.__ddPaused || []).forEach(i => { if (els[i]) els[i].play().catch(() => {}); }); window.__ddPaused = []; })()`;
  async function pauseMedia() {
    let n = 0;
    for (const w of W.wins.values()) if (w.tabs) for (const [, v] of w.tabs.views) { try { n += await v.executeJavaScript(PAUSE_JS); } catch { /* not loaded */ } }
    return n;
  }
  async function resumeMedia() { for (const w of W.wins.values()) if (w.tabs) for (const [, v] of w.tabs.views) { try { await v.executeJavaScript(RESUME_JS); } catch { /* not loaded */ } } }

  // ------------------------------------------------------------ right-click on the map
  function mapMenu(lngLat, point) {
    const r = $('#map').getBoundingClientRect();
    const x = r.left + point.x, y = r.top + point.y;
    const at = { x: point.x, y: point.y };
    App.menu(x, y, [
      ['📝 Note (shared with the team)', () => newCard('note', lngLat, at)],
      ['🏢 Office (shared)', () => newCard('office', lngLat, at)],
      ['🤝 Client (shared)', () => newCard('client', lngLat, at)],
      ['📁 Project (shared)', () => newCard('project', lngLat, at)],
      null,
      ['🌍 Website…', () => newCard('website', lngLat, at)],
      ['📈 API value…', () => newCard('api', lngLat, at)],
      ['🌐 Browser', () => newCard('browser', lngLat, at)],
      ['💬 WhatsApp', () => newCard('whatsapp', lngLat, at)],
      ['💭 Messenger', () => newCard('messenger', lngLat, at)],
      ['👥 Teams', () => newCard('teams', lngLat, at)],
      null,
      ['▣ Focus area here', () => App.Focus && App.Focus.openAt(lngLat)],
    ]);
  }

  App.on('changed', ents => { if (ents.includes('card')) { clearTimeout(W.lt); W.lt = setTimeout(loadShared, 150); } });
  App.tools.browser = () => {
    const b = W.personal.find(c => c.kind === 'browser' && c.lat == null);
    if (b) { if (W.wins.has(b.id) && !W.state[b.id].min) minimise(b.id); else openCard(b.id); }
    else newCard('browser', null, null);
  };
  App.Wins = {
    create, close, minimise, restore, setTitle, mapMenu, openCard, pauseMedia, resumeMedia, drawMarkers, place: id => { const w = W.wins.get(id); if (w) place(w); },
    get state() { return W.state; }, has: id => W.wins.has(id),
    init(settings) {
      W.state = settings.windows || {}; W.personal = (settings.pcards || []).filter(c => KINDS[c.kind]);
      loadShared().then(() => { for (const c of cardsAll()) if (W.state[c.id] && W.state[c.id].open && !W.wins.has(c.id)) { const min = W.state[c.id].min; openCard(c.id); if (min) minimise(c.id); } drawMarkers(); });
    },
  };
})();
