// Focus area (New container, personal): a card holding a second, smaller map zoomed to one area
// (continent, sub-region, country, county, city, or a box drawn by hand), with its own database /
// category picker, search filter and pin colours in an options panel on the right.
// 🔍 Magnifier: click a country (or a city when zoomed in) to open a Focus area there.
(function () {
  const { $, esc, S } = App;
  const F = { list: [], maps: new Map() };
  const save = () => dd.saveSettings({ focus: F.list.map(f => ({ ...f, _view: undefined })) });
  const LEVELS = [['continent', 'Continent', '_continent'], ['sub', 'Sub-region', '_sub'], ['country', 'Country', '_country'], ['county', 'County', 'county'], ['city', 'City', 'city']];

  function companiesOf(f) {
    const words = String(f.q || '').toLowerCase().split(/\s+/).filter(Boolean);
    const cats = f.cats && f.cats.length ? new Set(f.cats) : null;
    const lv = LEVELS.find(l => l[0] === f.area.kind);
    return S.companies.filter(c => {
      if (cats && !cats.has(c.category)) return false;
      if (lv && f.area.value && (c[lv[2]] || '') !== f.area.value) return false;
      if (f.area.kind === 'country-city' && ((c._country || '') !== f.area.country || (c.city || '') !== f.area.value)) return false;
      if (f.area.kind === 'box') { const [[w, s], [e, n]] = f.area.box; if (c.lat == null || c.lon < w || c.lon > e || c.lat < s || c.lat > n) return false; }
      for (const w of words) if (!c._hay.includes(w)) return false;
      return true;
    });
  }
  function fc(list) {
    return { type: 'FeatureCollection', features: list.filter(c => c.lat != null).map(c => { const cat = S.catById.get(c.category); return { type: 'Feature', geometry: { type: 'Point', coordinates: [c._plon || c.lon, c._plat || c.lat] }, properties: { id: c.id, status: c.status || 'new', shape: DDMap.SHAPES[(cat && cat.shape || 0) % 6], name: c.name || '', sched: c.schedule && c.schedule.at ? 1 : 0 } }; }) };
  }
  function bounds(list) {
    const pts = list.filter(c => c.lat != null); if (!pts.length) return null;
    let w = 180, s = 90, e = -180, n = -90;
    for (const c of pts) { w = Math.min(w, c.lon); e = Math.max(e, c.lon); s = Math.min(s, c.lat); n = Math.max(n, c.lat); }
    return [[w, s], [e, n]];
  }
  const areaName = f => f.area.kind === 'box' ? 'Drawn area' : f.area.kind === 'all' ? 'Everywhere' : f.area.kind === 'country-city' ? `${f.area.value}, ${f.area.country}` : f.area.value || 'Everywhere';

  function open(f, at) {
    if (!F.list.includes(f)) { F.list.push(f); save(); }
    App.Wins.create({
      id: f.id, title: '▣ ' + (f.title || areaName(f)), icon: '▣', size: [640, 440], at,
      build: body => build(body, f),
      onResize: () => { const m = F.maps.get(f.id); if (m) setTimeout(() => m.map.resize(), 0); },
      onClose: () => { const m = F.maps.get(f.id); if (m) m.map.remove(); F.maps.delete(f.id); F.list = F.list.filter(x => x !== f); save(); },
    });
  }
  function build(body, f) {
    body.classList.add('focus-b');
    body.innerHTML = `<div class="fo-map"></div><div class="fo-opts${f.optsHidden ? ' hidden' : ''}"></div><button class="fo-toggle" title="Options">⚙</button><div class="fo-count"></div>`;
    const mapEl = body.querySelector('.fo-map');
    const m = DDMap.create(mapEl, {
      mini: true, grid: false, statusColors: f.colors || null, view: f.view || { center: [15, 50], zoom: 3 },
      onPick: (id, ll) => { const c = S.byId.get(id); if (!c) return; m.popup(ll, `<div class="qv"><h4>${esc(c.name)}</h4><div class="status-tag"><i style="background:${(f.colors && f.colors[c.status]) || App.statusColor(c.status)}"></i>${App.statusLabel(c.status)}</div><div class="small">${esc([c.city, c._country].filter(Boolean).join(', '))}</div><div class="acts"><button data-card="${c.id}">Open card</button></div></div>`, p => p.addEventListener('click', e => { if (e.target.closest('[data-card]')) App.renderCard(c.id); })); },
      onCard: id => App.renderCard(id),
      onList: (ids, at) => m.popup(at, `<div class="qv"><h4>${ids.length} here</h4><div class="qv-list">${ids.map(i => S.byId.get(i)).filter(Boolean).map(c => `<div class="row" data-card="${c.id}">${esc(c.name)}</div>`).join('')}</div></div>`, p => p.addEventListener('click', e => { const r = e.target.closest('[data-card]'); if (r) App.renderCard(r.dataset.card); })),
      onView: v => { f.view = v; clearTimeout(f._vt); f._vt = setTimeout(save, 800); },
      onReady: () => refresh(f, !f.view),
    });
    F.maps.set(f.id, m);
    body.querySelector('.fo-toggle').onclick = () => { f.optsHidden = !f.optsHidden; body.querySelector('.fo-opts').classList.toggle('hidden', f.optsHidden); save(); setTimeout(() => m.map.resize(), 0); };
    drawOpts(body, f);
  }
  function drawOpts(body, f) {
    const box = body.querySelector('.fo-opts');
    const lv = LEVELS.find(l => l[0] === f.area.kind);
    const values = lv ? [...new Set(S.companies.map(c => c[lv[2]]).filter(Boolean))].sort() : [];
    box.innerHTML = `<label>Title<input data-o="title" value="${esc(f.title || '')}" placeholder="${esc(areaName(f))}"></label>
      <label>Area<select data-o="kind">${[['all', 'Everywhere'], ...LEVELS.map(l => [l[0], l[1]]), ['box', 'Box drawn by hand']].map(([k, l]) => `<option value="${k}"${(f.area.kind === k || (f.area.kind === 'country-city' && k === 'city')) ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      ${lv ? `<select data-o="value"><option value="">— pick —</option>${values.map(v => `<option${v === f.area.value ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>` : ''}
      ${f.area.kind === 'country-city' ? `<div class="small muted">${esc(f.area.value)}, ${esc(f.area.country)}</div>` : ''}
      ${f.area.kind === 'box' ? '<button data-o="draw">Draw the box…</button>' : ''}
      <div class="fo-h">Databases</div>
      <div class="fo-cats">${S.categories.map(c => `<label class="chk"><input type="checkbox" data-cat="${c.id}"${!f.cats || !f.cats.length || f.cats.includes(c.id) ? ' checked' : ''}> ${esc(c.name)}</label>`).join('') || '<span class="muted small">None yet</span>'}</div>
      <label>Search<input data-o="q" value="${esc(f.q || '')}" placeholder="filter pins"></label>
      <div class="fo-h">Pin colours <button class="link" data-o="resetColors">reset</button></div>
      <div class="fo-cols">${DDMap.STATUS.map(([k, l]) => `<label title="${l}"><input type="color" data-col="${k}" value="${(f.colors && f.colors[k]) || App.statusColor(k)}"><span>${l}</span></label>`).join('')}</div>
      <button data-o="fit">Zoom to pins</button>`;
    const set = () => { save(); refresh(f, true); App.Wins.setTitle(f.id, '▣ ' + (f.title || areaName(f))); };
    box.querySelector('[data-o="title"]').onchange = e => { f.title = e.target.value.trim(); set(); };
    box.querySelector('[data-o="kind"]').onchange = e => { f.area = { kind: e.target.value, value: '' }; drawOpts(body, f); if (f.area.kind === 'box') drawBox(f, body); else set(); };
    if (box.querySelector('[data-o="value"]')) box.querySelector('[data-o="value"]').onchange = e => { f.area.value = e.target.value; set(); };
    if (box.querySelector('[data-o="draw"]')) box.querySelector('[data-o="draw"]').onclick = () => drawBox(f, body);
    box.querySelectorAll('[data-cat]').forEach(i => i.onchange = () => { const all = [...box.querySelectorAll('[data-cat]')]; f.cats = all.every(x => x.checked) ? null : all.filter(x => x.checked).map(x => x.dataset.cat); set(); });
    box.querySelector('[data-o="q"]').addEventListener('input', e => { f.q = e.target.value; clearTimeout(f._qt); f._qt = setTimeout(() => { save(); refresh(f, false); }, 250); });
    box.querySelectorAll('[data-col]').forEach(i => i.addEventListener('input', () => { f.colors = { ...(f.colors || {}), [i.dataset.col]: i.value }; F.maps.get(f.id).setStatusColors(f.colors); clearTimeout(f._ct); f._ct = setTimeout(save, 400); }));
    box.querySelector('[data-o="resetColors"]').onclick = () => { f.colors = null; F.maps.get(f.id).setStatusColors(null); save(); drawOpts(body, f); };
    box.querySelector('[data-o="fit"]').onclick = () => refresh(f, true);
  }
  // Two clicks on the small map set the box corners.
  function drawBox(f, body) {
    const m = F.maps.get(f.id); if (!m) return;
    const tip = body.querySelector('.fo-count'); tip.textContent = 'Click the first corner of the box…';
    m.pickPoint(a => { tip.textContent = 'Click the opposite corner…'; m.pickPoint(b => { f.area = { kind: 'box', box: [[Math.min(a.lng, b.lng), Math.min(a.lat, b.lat)], [Math.max(a.lng, b.lng), Math.max(a.lat, b.lat)]] }; save(); refresh(f, true); }, 'crosshair'); }, 'crosshair');
  }
  function refresh(f, fit) {
    const m = F.maps.get(f.id); if (!m) return;
    const list = companiesOf(f);
    m.setData(fc(list));
    const w = $('#wins').querySelector(`[data-id="${f.id}"] .fo-count`);
    if (w) w.textContent = `${list.length.toLocaleString()} companies · ${areaName(f)}`;
    if (fit) {
      const b = f.area.kind === 'box' ? f.area.box : bounds(list);
      if (b) { if (b[1][0] - b[0][0] < 0.02 && b[1][1] - b[0][1] < 0.02) m.flyTo(b[0][0], b[0][1], 12, { speed: 3 }); else m.fit(b, { padding: 30, duration: 600 }); }
    }
  }

  // Area under a map point: the nearest company tells the country (or the city when zoomed in).
  function areaAt(ll, zoom) {
    let best = null, bd = Infinity;
    const cosLat = Math.cos(ll.lat * Math.PI / 180);
    for (const c of S.companies) {
      if (c.lat == null) continue;
      const dx = (c.lon - ll.lng) * cosLat, dy = c.lat - ll.lat; const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = c; }
    }
    const km = Math.sqrt(bd) * 111;
    if (best && zoom >= 7 && km < 30 && best.city) return { kind: 'country-city', value: best.city, country: best._country };
    if (best && km < 500 && best._country) return { kind: 'country', value: best._country };
    const r = zoom >= 7 ? 0.4 : 4;
    return { kind: 'box', box: [[ll.lng - r / cosLat, ll.lat - r], [ll.lng + r / cosLat, ll.lat + r]] };
  }
  function openAt(ll, at) {
    const visible = Object.entries(S.layers).filter(([, v]) => v !== false).map(([k]) => k);
    const f = { id: 'f' + Date.now().toString(36), area: areaAt(ll, DDMap.map.getZoom()), cats: visible.length === S.categories.length ? null : visible, q: Array.isArray(App.F.q) ? App.F.q.join(' ') : '', colors: null };
    open(f, at);
  }
  function magnifier() {
    const btn = document.querySelector('[data-tool="magnifier"]');
    if (btn.classList.contains('on')) { App.cancelPick(); btn.classList.remove('on'); $('#mapWrap').classList.remove('magnify'); return; }
    btn.classList.add('on'); $('#mapWrap').classList.add('magnify');
    App.pick('🔍 Click a country (or a city when zoomed in) to open a Focus area', (ll, pt) => { btn.classList.remove('on'); $('#mapWrap').classList.remove('magnify'); openAt(ll, pt); }, 'zoom-in');
  }
  App.on('pick-cancel', () => { document.querySelector('[data-tool="magnifier"]').classList.remove('on'); $('#mapWrap').classList.remove('magnify'); });
  App.on('data', () => { for (const f of F.list) refresh(f, false); });
  Schemes.onChange(s => { for (const m of F.maps.values()) m.applyScheme(s); });

  App.tools.focus = () => { const c = DDMap.map.getCenter(); const f = { id: 'f' + Date.now().toString(36), area: { kind: App.F.country ? 'country' : 'all', value: App.F.country || '' }, cats: null, q: '', colors: null }; open(f); };
  App.tools.magnifier = magnifier;
  App.Focus = { openAt, init(list) { for (const f of Array.isArray(list) ? list : []) if (f && f.id && f.area) open(f); } };
})();
