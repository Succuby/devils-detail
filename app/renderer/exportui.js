// Export dialog: Excel, CSV, SQL, MySQL, PostgreSQL (script or direct push), SQLite, JSON, PDF.
// Options: which categories, current search only, one sheet/file per category, outreach columns.
(function () {
  const { $, esc } = App;
  const FMTS = [
    ['xlsx', 'Excel (.xlsx)'], ['csv', 'CSV'], ['sql', 'SQL script (generic)'], ['mysql', 'MySQL script'], ['pgsql', 'PostgreSQL script (CREATE TABLE + COPY)'],
    ['pgpush', 'PostgreSQL: push straight to a server'], ['sqlite', 'SQLite database (.db)'], ['json', 'JSON'], ['pdf', 'PDF report (table + map picture)'],
  ];
  let last = { format: 'xlsx', scope: 'filtered', split: 'combined', history: true, cats: null, conn: '', table: 'companies' };

  function open(o = {}) {
    const d = $('#exportDlg');
    const preset = o.ids || null;
    const draw = () => {
      const scopeN = { filtered: App.S.filtered.length, all: App.S.companies.length, given: preset ? preset.length : 0 };
      const splitOk = ['xlsx', 'csv'].includes(last.format);
      d.innerHTML = `<h2>Export</h2>
        <div class="row"><label>Format<select id="exFmt">${FMTS.map(([k, l]) => `<option value="${k}"${k === last.format ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>
        <div class="row"><label>Rows<select id="exScope">
          ${preset ? `<option value="given" selected>${esc(o.title || 'Selected')} (${scopeN.given.toLocaleString()})</option>` : ''}
          <option value="filtered"${!preset && last.scope === 'filtered' ? ' selected' : ''}>Current search & filters (${scopeN.filtered.toLocaleString()})</option>
          <option value="all"${!preset && last.scope === 'all' ? ' selected' : ''}>Everything (${scopeN.all.toLocaleString()})</option>
        </select></label></div>
        <div class="row"><label>Categories</label></div>
        <div class="cats">${App.S.categories.map(c => `<label class="chk"><input type="checkbox" data-cat="${c.id}"${!last.cats || last.cats.includes(c.id) ? ' checked' : ''}> ${esc(c.name)}</label>`).join('') || '<span class="muted small">No categories yet</span>'}</div>
        ${splitOk ? `<div class="row"><label>Layout<select id="exSplit"><option value="combined"${last.split === 'combined' ? ' selected' : ''}>One combined ${last.format === 'xlsx' ? 'sheet' : 'file'}</option><option value="per-category"${last.split === 'per-category' ? ' selected' : ''}>One ${last.format === 'xlsx' ? 'sheet' : 'file'} per category</option></select></label></div>` : ''}
        <label class="chk"><input type="checkbox" id="exHist"${last.history ? ' checked' : ''}> Include outreach history (status, sent by, sent at, replied at, outcome, do-not-contact, next outreach)</label>
        ${last.format === 'pgpush' ? `<div class="row"><label>Connection string (used once, not saved)<input id="exConn" placeholder="postgres://user:password@host:5432/database" value="${esc(last.conn)}"></label></div>
          <div class="row"><label>Table name<input id="exTable" value="${esc(last.table)}"></label></div><div class="note warn small">The table is replaced if it exists.</div>` : ''}
        ${last.format === 'pdf' ? '<div class="note small">The PDF holds a picture of the map as it is now, then the table.</div>' : ''}
        <div class="err" id="exErr"></div>
        <div class="acts"><button id="exCancel">Cancel</button><button class="primary" id="exGo">${last.format === 'pgpush' ? 'Push' : 'Export…'}</button></div>`;
      const q = s => d.querySelector(s);
      const remember = () => {
        last.format = q('#exFmt').value; last.scope = q('#exScope').value === 'given' ? last.scope : q('#exScope').value;
        if (q('#exSplit')) last.split = q('#exSplit').value; last.history = q('#exHist').checked;
        const all = [...d.querySelectorAll('[data-cat]')]; last.cats = all.every(i => i.checked) ? null : all.filter(i => i.checked).map(i => i.dataset.cat);
        if (q('#exConn')) { last.conn = q('#exConn').value.trim(); last.table = q('#exTable').value.trim() || 'companies'; }
      };
      q('#exFmt').onchange = () => { remember(); draw(); };
      q('#exCancel').onclick = () => d.close();
      q('#exGo').onclick = async () => {
        remember();
        const scope = q('#exScope').value;
        const ids = scope === 'given' ? preset : scope === 'filtered' ? App.S.filtered.map(c => c.id) : null;
        const btn = q('#exGo'); btn.disabled = true; btn.textContent = 'Working…';
        try {
          let mapRect = null;
          if (last.format === 'pdf') {
            d.close();
            await new Promise(r => setTimeout(r, 350));
            const r = $('#map').getBoundingClientRect(); mapRect = { x: r.left, y: r.top, width: r.width, height: r.height };
          }
          const res = await dd.exportRun({ format: last.format, ids, categories: last.cats, split: last.split, history: last.history, conn: last.conn, table: last.table, title: o.title || (scope === 'filtered' && App.S.filtered.length !== App.S.companies.length ? 'filtered' : ''), mapRect });
          if (d.open) d.close();
          if (!res) return;
          if (res.pushed) App.toast(`Pushed ${res.pushed.rows.toLocaleString()} companies to PostgreSQL table "${res.pushed.table}"`);
          else { App.toast(`Exported ${res.rows != null ? res.rows.toLocaleString() + ' companies' : ''} → ${res.files.map(f => f.split(/[\\/]/).pop()).join(', ')}`); dd.exportShow(res.files[0]); }
        } catch (e) {
          if (!d.open) d.showModal();
          q('#exErr').textContent = App.cleanErr(e); btn.disabled = false; btn.textContent = 'Export…';
        }
      };
    };
    draw();
    d.showModal();
  }
  App.tools.export = open;
})();
