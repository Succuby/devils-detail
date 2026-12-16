// Colour schemes (personal, never synced): every map, pin-status and UI colour is editable.
// Presets: World map green / true black (from Live Dashboard) and Avacone dark / light.
(function () {
  const PRESETS = [
    {
      id: 'green', name: 'World map (green)', builtin: true, dark: true,
      map: { land: '#082c12', landAlt: '#07250f', water: '#010805', border: '#2bd964', glow: '#39ff7a', road: '#0f4a22', roadMajor: '#16703a', label: '#7dffa6', halo: '#010604', grid: '#0e5a26', building: '#0a3016', cluster: '#02180a', clusterText: '#d6ffe1', radio: '#ffd166' },
      status: { new: '#3b82f6', emailed: '#22c55e', replied: '#ef4444', read: '#f97316', potential: '#eab308', notinterested: '#9ca3af' },
      ui: { bg: '#010604', surface: '#04140a', surface2: '#0a2614', border: '#164f29', text: '#d6ffe1', muted: '#6faf86', accent: '#14532d', accentText: '#e9ffef', hud: '#39ff7a', hudDim: '#0b3d1c', reelBg: '#020f07', reelText: '#9dffbd' },
    },
    {
      id: 'black', name: 'World map (true black)', builtin: true, dark: true,
      map: { land: '#03120a', landAlt: '#03120a', water: '#000000', border: '#2bd964', glow: '#39ff7a', road: '#0b3318', roadMajor: '#125a2c', label: '#6ff59a', halo: '#000000', grid: '#0b4a1f', building: '#04140a', cluster: '#000000', clusterText: '#c9ffd7', radio: '#ffd166' },
      status: { new: '#3b82f6', emailed: '#22c55e', replied: '#ef4444', read: '#f97316', potential: '#eab308', notinterested: '#9ca3af' },
      ui: { bg: '#000000', surface: '#000000', surface2: '#07140b', border: '#123c1f', text: '#c9ffd7', muted: '#5f9c74', accent: '#0f3d1f', accentText: '#e9ffef', hud: '#39ff7a', hudDim: '#0b3d1c', reelBg: '#000000', reelText: '#8dffb0' },
    },
    {
      id: 'avacone-dark', name: 'Avacone dark', builtin: true, dark: true,
      map: { land: '#011432', landAlt: '#0b2550', water: '#000c22', border: '#b57d24', glow: '#e0b56e', road: '#0b2550', roadMajor: '#26364f', label: '#d6dce5', halo: '#000c22', grid: '#26364f', building: '#0b2550', cluster: '#070e1c', clusterText: '#e0b56e', radio: '#e0b56e' },
      status: { new: '#4f8fe8', emailed: '#3fbf7f', replied: '#e5484d', read: '#f08a3c', potential: '#e0b56e', notinterested: '#a9b4c5' },
      ui: { bg: '#000c22', surface: '#070e1c', surface2: '#0b2550', border: '#26364f', text: '#d6dce5', muted: '#a9b4c5', accent: '#b57d24', accentText: '#070e1c', hud: '#e0b56e', hudDim: '#26364f', reelBg: '#011432', reelText: '#e0b56e' },
    },
    {
      id: 'avacone-light', name: 'Avacone light', builtin: true, dark: false,
      map: { land: '#f5f6f7', landAlt: '#fbf7ef', water: '#dfe5ec', border: '#8a5c12', glow: '#b57d24', road: '#e3e6ea', roadMajor: '#d6c7a8', label: '#1c2330', halo: '#f5f6f7', grid: '#e3e6ea', building: '#e3e6ea', cluster: '#011432', clusterText: '#fbf7ef', radio: '#8a5c12' },
      status: { new: '#2563eb', emailed: '#15803d', replied: '#dc2626', read: '#ea580c', potential: '#b57d24', notinterested: '#6b7280' },
      ui: { bg: '#f5f6f7', surface: '#ffffff', surface2: '#fbf7ef', border: '#e3e6ea', text: '#1c2330', muted: '#4a5563', accent: '#011432', accentText: '#fbf7ef', hud: '#8a5c12', hudDim: '#e3e6ea', reelBg: '#011432', reelText: '#e0b56e' },
    },
  ];
  const LABELS = {
    map: { land: 'Land', landAlt: 'Parks & woods', water: 'Water', border: 'Borders', glow: 'Border glow', road: 'Roads', roadMajor: 'Main roads', label: 'Labels', halo: 'Label outline', grid: 'Grid', building: 'Buildings', cluster: 'Cluster fill', clusterText: 'Cluster numbers', radio: 'Radio towers' },
    status: Object.fromEntries(DDMap.STATUS),
    ui: { bg: 'Background', surface: 'Panels', surface2: 'Panel highlight', border: 'Lines', text: 'Text', muted: 'Muted text', accent: 'Accent (buttons)', accentText: 'Accent text', hud: 'HUD & highlights', hudDim: 'HUD dim', reelBg: 'News reel', reelText: 'News reel text' },
  };

  let custom = [];       // user schemes
  let currentId = 'green';
  const listeners = [];
  const all = () => [...PRESETS, ...custom];
  const byId = id => all().find(s => s.id === id) || PRESETS[0];
  const clone = o => JSON.parse(JSON.stringify(o));
  // Fill gaps from the green preset so older or imported schemes never miss a colour.
  function complete(s) {
    const base = PRESETS[0];
    for (const g of ['map', 'status', 'ui']) s[g] = { ...base[g], ...(s[g] || {}) };
    return s;
  }
  const hex = (h, a) => { const n = parseInt(String(h).slice(1), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; };

  function applyCss(s) {
    const r = document.documentElement.style, u = s.ui;
    const vars = { bg: u.bg, surface: u.surface, 'surface-2': u.surface2, border: u.border, text: u.text, muted: u.muted, accent: u.accent, 'accent-text': u.accentText, g: u.hud, g2: u.hud, gd: u.hudDim, 'reel-bg': u.reelBg, 'reel-text': u.reelText };
    for (const [k, v] of Object.entries(vars)) r.setProperty('--' + k, v);
    r.setProperty('--g-glow', hex(u.hud, 0.55));
    r.setProperty('--g-soft', hex(u.hud, 0.18));
    r.setProperty('--panel-glass', hex(u.surface, 0.94));
    r.setProperty('--shade', s.dark === false ? 'rgba(1,20,50,.12)' : 'rgba(0,0,0,.6)');
    for (const [k, v] of Object.entries(s.status)) r.setProperty('--s-' + k, v);
    document.body.dataset.light = s.dark === false ? '1' : '';
  }

  function use(id, save = true) {
    currentId = byId(id).id;
    const s = current();
    applyCss(s);
    for (const fn of listeners) fn(s);
    if (save) dd.saveSettings({ theme: currentId });
  }
  function current() { return complete(clone(byId(currentId))); }
  function persist() { dd.saveSettings({ schemes: custom }); }

  // ------------------------------------------------------------ editor
  let dlg;
  function openEditor() {
    dlg = dlg || document.getElementById('schemeDlg');
    let edit = current();
    const draw = () => {
      const group = (g, title) => `<div class="sc-grp"><h4>${title}</h4><div class="sc-grid">${Object.keys(LABELS[g]).map(k => `<label class="sc-c"><input type="color" data-g="${g}" data-k="${k}" value="${edit[g][k] && /^#[0-9a-f]{6}$/i.test(edit[g][k]) ? edit[g][k] : '#000000'}"><span>${LABELS[g][k]}</span></label>`).join('')}</div></div>`;
      dlg.innerHTML = `<h2>Colour scheme <span class="muted small">(only on this PC)</span></h2>
        <div class="row">
          <label>Scheme<select id="scPick">${all().map(s => `<option value="${s.id}"${s.id === edit.id ? ' selected' : ''}>${App.esc(s.name)}${s.builtin ? '' : ' (yours)'}</option>`).join('')}</select></label>
          <label>Name<input id="scName" value="${App.esc(edit.name)}"${edit.builtin ? ' disabled' : ''}></label>
          <label style="flex:0 0 auto"><span>Light UI</span><input type="checkbox" id="scLight"${edit.dark === false ? ' checked' : ''}${edit.builtin ? ' disabled' : ''}></label>
        </div>
        ${edit.builtin ? '<div class="note">Built-in schemes stay as they are. <b>Duplicate</b> one to change its colours.</div>' : ''}
        <div class="sc-body${edit.builtin ? ' ro' : ''}">${group('map', 'Map')}${group('status', 'Pin status')}${group('ui', 'Interface')}</div>
        <div class="err" id="scErr"></div>
        <div class="acts">
          <button id="scDup">Duplicate</button>
          ${edit.builtin ? '' : '<button id="scDel">Delete</button>'}
          <button id="scImp">Import…</button><button id="scExp">Export…</button>
          <span class="spacer"></span>
          <button id="scClose" class="primary">Done</button>
        </div>`;
      const q = s => dlg.querySelector(s);
      q('#scPick').onchange = e => { use(e.target.value); edit = current(); draw(); };
      q('#scClose').onclick = () => dlg.close();
      q('#scDup').onclick = () => {
        const s = complete(clone(edit)); s.id = 'u' + Date.now().toString(36); s.name = edit.name.replace(/ \(copy\)$/, '') + ' (copy)'; delete s.builtin;
        custom.push(s); persist(); use(s.id); edit = current(); draw();
      };
      if (q('#scDel')) q('#scDel').onclick = () => { if (!confirm(`Delete "${edit.name}"?`)) return; custom = custom.filter(s => s.id !== edit.id); persist(); use('green'); edit = current(); draw(); };
      q('#scExp').onclick = () => dd.schemeExport(edit);
      q('#scImp').onclick = async () => {
        try {
          const j = await dd.schemeImport(); if (!j) return;
          const s = complete({ id: 'u' + Date.now().toString(36), name: String(j.name || 'Imported').slice(0, 60), dark: j.dark !== false, map: j.map, status: j.status, ui: j.ui });
          for (const g of ['map', 'status', 'ui']) for (const k of Object.keys(s[g])) if (!/^#[0-9a-f]{6}$/i.test(s[g][k]) && !/^rgba?\(/.test(s[g][k])) s[g][k] = PRESETS[0][g][k];
          custom.push(s); persist(); use(s.id); edit = current(); draw();
        } catch (e) { q('#scErr').textContent = App.cleanErr(e); }
      };
      if (!edit.builtin) {
        q('#scName').onchange = e => { const s = custom.find(x => x.id === edit.id); s.name = e.target.value.trim() || 'My scheme'; persist(); edit.name = s.name; };
        q('#scLight').onchange = e => { const s = custom.find(x => x.id === edit.id); s.dark = !e.target.checked; persist(); use(s.id); edit = current(); };
        dlg.querySelectorAll('input[type=color]').forEach(inp => inp.addEventListener('input', () => {
          const s = custom.find(x => x.id === edit.id);
          s[inp.dataset.g] = { ...(s[inp.dataset.g] || {}), [inp.dataset.k]: inp.value };
          edit = complete(clone(s));
          use(s.id, false);
          clearTimeout(inp._t); inp._t = setTimeout(() => { persist(); dd.saveSettings({ theme: s.id }); }, 400);
        }));
      }
    };
    draw();
    if (!dlg.open) dlg.showModal();
  }

  window.Schemes = {
    PRESETS, all, current, use, openEditor,
    init(saved, list) { custom = Array.isArray(list) ? list.map(complete) : []; currentId = byId(saved || 'green').id; applyCss(current()); },
    onChange(fn) { listeners.push(fn); },
    color: k => current().status[k],
  };
})();
