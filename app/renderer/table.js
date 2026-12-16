// Table view: every company in a fast scrolling table over the map. Inline edit (double-click),
// add, delete (with undo), multi-select (click, Shift+click, select all), sort by any column,
// per-column filters, bulk status change. Follows the live search unless "All rows" is picked.
(function () {
  const { $, esc } = App;
  const ROW = 27;
  const BASE_COLS = [
    ['category', 'Category', 150], ['name', 'Company', 220], ['contact', 'Contact', 140], ['email', 'Email', 200], ['phone', 'Phone', 120],
    ['website', 'Website', 160], ['type', 'Business type', 150], ['address', 'Address', 180], ['city', 'City', 120], ['county', 'County', 120],
    ['country', 'Country', 110], ['status', 'Status', 120], ['lastSentBy', 'Contacted by', 110], ['lastSentAt', 'Sent', 110], ['notes', 'Notes', 180],
  ];
  const T = { open: false, sort: 'name', dir: 1, filters: {}, sel: new Set(), anchor: null, scope: 'search', rows: [], cols: [], hidden: new Set(['website', 'address', 'notes', 'lastSentAt']), category: '' };
  let pane, body, editing = null;

  function valueOf(c, k) {
    if (k === 'category') { const cat = App.S.catById.get(c.category); return cat ? cat.name : ''; }
    if (k === 'status') return App.statusLabel(c.status);
    if (k === 'country') return c._country || c.country || '';
    if (k === 'lastSentAt') return c.lastSentAt ? new Date(c.lastSentAt).toLocaleDateString() : '';
    if (k.startsWith('x:')) return (c.x || {})[k.slice(2)] || '';
    return c[k] == null ? '' : String(c[k]);
  }
  function columns() {
    const custom = new Set();
    for (const c of App.S.companies) for (const k of Object.keys(c.x || {})) custom.add(k);
    return [...BASE_COLS, ...[...custom].sort().map(k => ['x:' + k, k, 140])].filter(([k]) => !T.hidden.has(k));
  }
  function compute() {
    let list = T.scope === 'search' ? App.S.filtered : App.S.companies;
    if (T.category) list = list.filter(c => c.category === T.category);
    const fl = Object.entries(T.filters).filter(([, v]) => v).map(([k, v]) => [k, v.toLowerCase()]);
    if (fl.length) list = list.filter(c => fl.every(([k, v]) => valueOf(c, k).toLowerCase().includes(v)));
    const k = T.sort, d = T.dir;
    const num = k === 'lastSentAt';
    T.rows = list.slice().sort((a, b) => num ? ((a.lastSentAt || 0) - (b.lastSentAt || 0)) * d : valueOf(a, k).localeCompare(valueOf(b, k), undefined, { numeric: true, sensitivity: 'base' }) * d);
  }

  function open(o = {}) {
    pane = pane || $('#tablePane');
    if (o.category !== undefined) T.category = o.category;
    T.open = true; pane.hidden = false;
    document.querySelector('[data-tool="table"]').classList.add('on');
    T.cols = columns();
    draw();
  }
  function close() { T.open = false; pane.hidden = true; document.querySelector('[data-tool="table"]').classList.remove('on'); }

  function draw() {
    compute();
    const w = T.cols.reduce((s, c) => s + c[2], 34);
    pane.innerHTML = `<div class="tb-bar">
        <b>Table</b>
        <select id="tbScope"><option value="search"${T.scope === 'search' ? ' selected' : ''}>Follow the search & filters</option><option value="all"${T.scope === 'all' ? ' selected' : ''}>All rows</option></select>
        <select id="tbCat"><option value="">All categories</option>${App.S.categories.map(c => `<option value="${c.id}"${c.id === T.category ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
        <span class="muted" id="tbCount"></span>
        <span class="spacer"></span>
        <span id="tbSelActs" hidden>
          <select id="tbBulk"><option value="">Set status of selected…</option>${DDMap.STATUS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}<option value="__dnc">Do not contact</option><option value="__outreach">Add to outreach queue…</option></select>
          <button id="tbDel">Delete selected</button>
          <button id="tbClearSel">Clear selection</button>
        </span>
        <button id="tbAdd">＋ Add company</button>
        <button id="tbCols">Columns…</button>
        <button id="tbExport" title="Export what the table shows">⤓ Export</button>
        <button id="tbClose" class="icon" title="Close (Esc)">✕</button>
      </div>
      <div class="tb-scroll" id="tbScroll"><div class="tb-inner" style="width:${w}px">
        <div class="tb-head">
          <div class="tb-row hd"><div class="c sel" style="width:34px"><input type="checkbox" id="tbAll" title="Select all rows shown"></div>${T.cols.map(([k, l, cw]) => `<div class="c" style="width:${cw}px" data-sort="${esc(k)}">${esc(l)}${T.sort === k ? (T.dir > 0 ? ' ▲' : ' ▼') : ''}</div>`).join('')}</div>
          <div class="tb-row fl"><div class="c sel" style="width:34px"></div>${T.cols.map(([k, , cw]) => `<div class="c" style="width:${cw}px"><input data-fl="${esc(k)}" value="${esc(T.filters[k] || '')}" placeholder="filter"></div>`).join('')}</div>
        </div>
        <div class="tb-body" id="tbBody" style="height:${T.rows.length * ROW}px"></div>
      </div></div>`;
    body = pane.querySelector('#tbBody');
    const scroll = pane.querySelector('#tbScroll');
    scroll.addEventListener('scroll', drawRows);
    wire();
    drawRows();
    counts();
  }
  function counts() {
    pane.querySelector('#tbCount').textContent = `${T.rows.length.toLocaleString()} rows${T.sel.size ? ` · ${T.sel.size.toLocaleString()} selected` : ''}`;
    pane.querySelector('#tbSelActs').hidden = !T.sel.size;
    const all = pane.querySelector('#tbAll');
    all.checked = T.rows.length > 0 && T.rows.every(r => T.sel.has(r.id));
    all.indeterminate = !all.checked && T.rows.some(r => T.sel.has(r.id));
  }
  function drawRows() {
    if (!body) return;
    const scroll = pane.querySelector('#tbScroll');
    const head = 58;
    const first = Math.max(0, Math.floor((scroll.scrollTop - head) / ROW) - 10);
    const last = Math.min(T.rows.length, first + Math.ceil(scroll.clientHeight / ROW) + 20);
    let html = '';
    for (let i = first; i < last; i++) {
      const c = T.rows[i];
      html += `<div class="tb-row${T.sel.has(c.id) ? ' on' : ''}" data-id="${c.id}" data-i="${i}" style="top:${i * ROW}px"><div class="c sel" style="width:34px"><input type="checkbox"${T.sel.has(c.id) ? ' checked' : ''}></div>${T.cols.map(([k, , cw]) => {
        const v = valueOf(c, k);
        const extra = k === 'status' ? `<i class="sdot" style="background:${App.statusColor(c.status)}"></i>` : '';
        return `<div class="c${k === 'name' ? ' strong' : ''}" style="width:${cw}px" data-k="${esc(k)}" title="${esc(v)}">${extra}${esc(v)}</div>`;
      }).join('')}</div>`;
    }
    body.innerHTML = html;
  }

  function wire() {
    const q = s => pane.querySelector(s);
    q('#tbClose').onclick = close;
    q('#tbScope').onchange = e => { T.scope = e.target.value; draw(); };
    q('#tbCat').onchange = e => { T.category = e.target.value; draw(); };
    pane.querySelectorAll('[data-sort]').forEach(h => h.onclick = () => { const k = h.dataset.sort; if (T.sort === k) T.dir = -T.dir; else { T.sort = k; T.dir = 1; } draw(); });
    pane.querySelectorAll('[data-fl]').forEach(inp => inp.addEventListener('input', () => {
      T.filters[inp.dataset.fl] = inp.value;
      clearTimeout(inp._t); inp._t = setTimeout(() => { const pos = inp.selectionStart; const k = inp.dataset.fl; draw(); const n = pane.querySelector(`[data-fl="${CSS.escape(k)}"]`); n.focus(); n.setSelectionRange(pos, pos); }, 200);
    }));
    q('#tbAll').onchange = e => { if (e.target.checked) T.rows.forEach(r => T.sel.add(r.id)); else T.rows.forEach(r => T.sel.delete(r.id)); drawRows(); counts(); };
    q('#tbClearSel').onclick = () => { T.sel.clear(); drawRows(); counts(); };
    q('#tbDel').onclick = async () => {
      const ids = [...T.sel];
      if (!confirm(`Delete ${ids.length} compan${ids.length === 1 ? 'y' : 'ies'} for the whole team?`)) return;
      await dd.deleteCompanies(ids); T.sel.clear();
      App.toast(`Deleted ${ids.length} companies`, { undo: () => dd.restoreCompanies(ids) });
    };
    q('#tbBulk').onchange = async e => {
      const v = e.target.value; e.target.value = ''; if (!v) return;
      const ids = [...T.sel];
      if (v === '__outreach') { App.emit('queue', { ids }); return; }
      if (v === '__dnc') { await dd.setMany(ids, 'dnc', true); App.toast(`${ids.length} marked do-not-contact`); return; }
      if (!confirm(`Set ${ids.length} companies to "${App.statusLabel(v)}"?`)) return;
      await dd.setMany(ids, 'status', v);
    };
    q('#tbAdd').onclick = addDialog;
    q('#tbCols').onclick = colsDialog;
    q('#tbExport').onclick = () => App.tools.export && App.tools.export({ ids: T.sel.size ? [...T.sel] : T.rows.map(r => r.id), title: T.sel.size ? 'selection' : 'table' });
    body.addEventListener('click', e => {
      const row = e.target.closest('.tb-row'); if (!row) return;
      const id = row.dataset.id, i = +row.dataset.i;
      if (e.target.matches('input[type=checkbox]') || e.ctrlKey || e.shiftKey) {
        if (e.shiftKey && T.anchor != null) { const [a, b] = [Math.min(T.anchor, i), Math.max(T.anchor, i)]; for (let j = a; j <= b; j++) T.sel.add(T.rows[j].id); }
        else if (T.sel.has(id)) T.sel.delete(id); else T.sel.add(id);
        T.anchor = i; drawRows(); counts(); return;
      }
      T.anchor = i;
      App.renderCard(id);
    });
    body.addEventListener('dblclick', e => {
      const cell = e.target.closest('.c[data-k]'); if (!cell) return;
      const row = cell.closest('.tb-row'); editCell(row.dataset.id, cell.dataset.k, cell);
    });
    body.addEventListener('contextmenu', e => {
      const row = e.target.closest('.tb-row'); if (!row) return; e.preventDefault();
      const id = row.dataset.id;
      App.menu(e.clientX, e.clientY, [
        ['Open card', () => App.renderCard(id)],
        ['Show on map', () => App.flyToCompany(id)],
        ['Email…', () => App.emit('compose', { companyId: id })],
        null,
        ['Delete', async () => { await dd.deleteCompanies([id]); App.toast('Deleted', { undo: () => dd.restoreCompanies([id]) }); }],
      ]);
    });
  }

  function editCell(id, k, cell) {
    if (['lastSentBy', 'lastSentAt'].includes(k)) return;
    const c = App.S.byId.get(id); if (!c) return;
    editing = { id, k };
    let input;
    if (k === 'status') {
      input = document.createElement('select');
      input.innerHTML = DDMap.STATUS.map(([s, l]) => `<option value="${s}"${s === (c.status || 'new') ? ' selected' : ''}>${l}</option>`).join('');
    } else if (k === 'category') {
      input = document.createElement('select');
      input.innerHTML = App.S.categories.map(x => `<option value="${x.id}"${x.id === c.category ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
    } else {
      input = document.createElement('input');
      input.value = k.startsWith('x:') ? (c.x || {})[k.slice(2)] || '' : c[k] || '';
    }
    input.className = 'cell-edit';
    cell.textContent = ''; cell.appendChild(input); input.focus(); if (input.select) input.select();
    let done = false;
    const save = async () => {
      if (done) return; done = true; editing = null;
      const v = input.value.trim();
      const old = k.startsWith('x:') ? (c.x || {})[k.slice(2)] || '' : k === 'status' ? c.status || 'new' : c[k] || '';
      if (v !== old) { try { await dd.setField(id, k, v || null); } catch (e) { App.toast(App.cleanErr(e)); } }
      drawRows();
    };
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); save(); }
      else if (e.key === 'Escape') { e.stopPropagation(); done = true; editing = null; drawRows(); }
      else if (e.key === 'Tab') { e.preventDefault(); save().then(() => { const idx = T.cols.findIndex(x => x[0] === k); const nk = T.cols[idx + (e.shiftKey ? -1 : 1)]; const row = body.querySelector(`[data-id="${id}"]`); const nc = nk && row && row.querySelector(`[data-k="${CSS.escape(nk[0])}"]`); if (nc) editCell(id, nk[0], nc); }); }
    });
    input.addEventListener('blur', save);
    if (input.tagName === 'SELECT') input.addEventListener('change', save);
  }

  function addDialog() {
    const d = $('#miscDlg');
    if (!App.S.categories.length) { App.toast('Import a database first (the category comes from it).'); return; }
    const fields = [['name', 'Company'], ['contact', 'Contact name'], ['email', 'Email'], ['phone', 'Phone'], ['website', 'Website'], ['type', 'Business type'], ['address', 'Address'], ['city', 'City'], ['county', 'County'], ['country', 'Country']];
    d.innerHTML = `<h2>Add a company</h2>
      <div class="row"><label>Category<select id="adCat">${App.S.categories.map(c => `<option value="${c.id}"${c.id === T.category ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label></div>
      <div class="form-grid">${fields.map(([k, l]) => `<label>${l}<input data-k="${k}"></label>`).join('')}</div>
      <div class="err" id="adErr"></div>
      <div class="acts"><button id="adCancel">Cancel</button><button class="primary" id="adGo">Add</button></div>`;
    d.querySelector('#adCancel').onclick = () => d.close();
    d.querySelector('#adGo').onclick = async () => {
      const f = {}; d.querySelectorAll('[data-k]').forEach(i => { if (i.value.trim()) f[i.dataset.k] = i.value.trim(); });
      if (!f.name) { d.querySelector('#adErr').textContent = 'Enter the company name.'; return; }
      try { const id = await dd.addCompany(d.querySelector('#adCat').value, f); d.close(); App.toast(`Added ${f.name}`); setTimeout(() => App.renderCard(id), 800); } catch (e) { d.querySelector('#adErr').textContent = App.cleanErr(e); }
    };
    d.showModal();
  }
  function colsDialog() {
    const d = $('#miscDlg');
    const custom = new Set(); for (const c of App.S.companies) for (const k of Object.keys(c.x || {})) custom.add(k);
    const all = [...BASE_COLS, ...[...custom].sort().map(k => ['x:' + k, k])];
    d.innerHTML = `<h2>Columns</h2><div class="cols-list">${all.map(([k, l]) => `<label class="chk"><input type="checkbox" data-k="${esc(k)}"${T.hidden.has(k) ? '' : ' checked'}> ${esc(l)}</label>`).join('')}</div>
      <div class="acts"><button class="primary" id="clDone">Done</button></div>`;
    d.querySelector('#clDone').onclick = () => {
      d.querySelectorAll('[data-k]').forEach(i => { if (i.checked) T.hidden.delete(i.dataset.k); else T.hidden.add(i.dataset.k); });
      dd.saveSettings({ tableCols: [...T.hidden] }); T.cols = columns(); d.close(); draw();
    };
    d.showModal();
  }

  App.on('filtered', () => { if (T.open && !editing) { const keep = pane.querySelector('#tbScroll').scrollTop; T.cols = columns(); draw(); pane.querySelector('#tbScroll').scrollTop = keep; drawRows(); } });
  App.on('settings', s => { if (Array.isArray(s.tableCols)) T.hidden = new Set(s.tableCols); });
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && T.open && !editing && !document.querySelector('dialog[open]')) close(); });
  App.tools.table = o => { if (T.open && !o) close(); else open(o || {}); };
  App.Table = { open, close, get isOpen() { return T.open; } };
})();
