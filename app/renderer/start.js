// Start-up: read state, apply the colour scheme, start the map, wire the toolbar and live events.
(async function start() {
  const { $, S } = App;
  const st = await dd.state();
  S.node = st.node;
  S.profile = st.profile;
  S.settings = st.settings || {};
  S.layers = S.settings.layers || {};
  App.teamJoined = st.team;
  Schemes.init(S.settings.theme, S.settings.schemes);
  App.emit('settings', S.settings);
  st.log.forEach(App.addLog);
  App.renderStatusChips();
  App.renderOnline(st.online);
  App.renderGeo(st.geocode);
  if (S.settings.panel && S.settings.panel.side === false) { $('#side').hidden = true; $('#sideShow').hidden = false; }

  let saveTimer = null, mapReady;
  const mapLoaded = new Promise(r => { mapReady = r; });
  DDMap.init($('#map'), {
    view: S.settings.view, scheme: Schemes.current(), grid: S.settings.grid !== false,
    onCursor: ll => { $('#cursor').textContent = `${ll.lat.toFixed(4)}°, ${ll.lng.toFixed(4)}°`; },
    onView: v => { clearTimeout(saveTimer); saveTimer = setTimeout(() => dd.saveSettings({ view: v }), 800); },
    onPick: (id, ll) => App.quickView(id, ll),
    onList: (ids, at) => App.listView(ids, at),
    onCard: id => App.renderCard(id),
    onMenu: (ll, pt) => App.Wins.mapMenu(ll, pt),
    onRadio: (ids, at) => App.Radio.onTower(ids, at),
    onReady: () => { App.Wins.init(S.settings); App.Focus.init(S.settings.focus); App.Radio.init(S.settings); mapReady(); },
  });
  Schemes.onChange(s => { DDMap.applyScheme(s); App.renderStatusChips(); App.renderLegend(); App.renderLayers(); App.apply(); });
  $('#b-grid').classList.toggle('on', S.settings.grid !== false);
  if (S.settings.scan === false) { $('#b-scan').classList.remove('on'); $('#scan').classList.add('off'); }

  await App.load();
  await App.loadMessages();
  App.Mail.init(st.outreach);
  App.Chat.init(S.settings.chatSeenAt);
  if (S.settings.reel) App.Reel.setReel(true, false);
  if (S.settings.tour) App.Reel.setTour(true, false);

  dd.on('changed', App.onChanged);
  dd.on('places', App.patchPlaces);
  dd.on('peers', async list => { App.teamJoined = (await dd.state()).team; App.renderOnline(list); });
  dd.on('geocode', App.renderGeo);
  dd.on('log', App.addLog);

  // Meeting: pause radio and every playing video/audio in browser cards; resume afterwards.
  let paused = null;
  dd.on('meeting', async m => {
    if (m && !paused) {
      paused = { radio: App.Radio.pause(), media: await App.Wins.pauseMedia() };
      if (paused.radio || paused.media) App.toast(`In a meeting until ${new Date(m.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}: radio and videos paused`);
    } else if (!m && paused) {
      const p = paused; paused = null;
      if (S.settings.mediaPause !== 'no-resume') { if (p.radio) App.Radio.resume(); if (p.media) App.Wins.resumeMedia(); }
      App.toast('Meeting over' + (p.radio || p.media ? (S.settings.mediaPause !== 'no-resume' ? ': radio and videos resumed' : '') : ''));
    }
  });

  dd.on('notify-click', d => {
    if (d.chat) App.showPane('chat');
    else if (d.msg) App.emit('open-message', d.msg);
    else if (d.company) App.renderCard(d.company);
  });

  // Toolbar
  $('#toolbar').addEventListener('click', e => {
    const b = e.target.closest('[data-tool]'); if (!b) return;
    const fn = App.tools[b.dataset.tool];
    if (b.dataset.tool === 'colors') return Schemes.openEditor();
    if (fn) fn();
  });

  $('#b-world').onclick = () => DDMap.world();
  $('#b-grid').onclick = e => { const on = !e.target.classList.contains('on'); e.target.classList.toggle('on', on); DDMap.setGrid(on); dd.saveSettings({ grid: on }); };
  $('#b-scan').onclick = e => { const on = !e.target.classList.contains('on'); e.target.classList.toggle('on', on); $('#scan').classList.toggle('off', !on); dd.saveSettings({ scan: on }); };
  window.addEventListener('keydown', e => {
    if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); $('#q').focus(); $('#q').select(); }
    if (e.key === 'Escape' && !$('#placing').hidden) App.cancelPick();
  });
  await Promise.race([mapLoaded, new Promise(r => setTimeout(r, 30000))]);
  window.__ddReady = true;
})().catch(e => { console.error('start failed', e); document.body.insertAdjacentHTML('beforeend', `<div class="fatal">Start-up error: ${String(e && e.message || e)}</div>`); });
