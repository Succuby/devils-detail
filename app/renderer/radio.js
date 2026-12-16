// Free radio (radio-browser.info): towers wherever stations broadcast from, and a player.
// Click a tower to play its most popular station (again to stop); the popup lists the others.
// ⏮ ⏭ step through every station west → east. Paused during calendar meetings.
(function () {
  const { $, esc } = App;
  const R = { on: false, list: [], towers: [], order: [], idx: -1, playing: false, loading: false, fails: 0, dir: 1, pausedByMeeting: false };
  const audio = new Audio();
  audio.preload = 'none';
  const el = $('#radioPlayer');
  el.innerHTML = `<span class="rp-ic">📻</span><button class="rp-prev" title="Previous station">⏮</button><button class="rp-play" title="Play / stop">▶</button><button class="rp-next" title="Next station">⏭</button><span class="rp-name">Radio</span><input class="rp-vol" type="range" min="0" max="1" step="0.05" title="Volume"><button class="rp-x" title="Hide radio">✕</button>`;
  const q = s => el.querySelector(s);

  async function ensure() {
    if (R.list.length || R.loading) return;
    R.loading = true; q('.rp-name').textContent = 'Loading stations…';
    try {
      R.list = await dd.radioStations();
      const byKey = new Map();
      R.list.forEach((s, i) => { const k = (Math.round(s.lat * 20) / 20) + ',' + (Math.round(s.lon * 20) / 20); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(i); });
      R.towers = [...byKey.values()];
      R.order = R.towers.slice().sort((a, b) => R.list[a[0]].lon - R.list[b[0]].lon).flat();
      draw();
      q('.rp-name').textContent = `${R.list.length.toLocaleString()} stations · click a tower`;
    } catch (e) { q('.rp-name').textContent = 'Radio unavailable · press ▶ to retry'; R.failed = true; }
    R.loading = false;
  }
  function draw() {
    const cur = R.idx >= 0 ? R.order[R.idx] : -1;
    DDMap.setRadio({ type: 'FeatureCollection', features: R.towers.map(ids => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [R.list[ids[0]].lon, R.list[ids[0]].lat] }, properties: { ids: JSON.stringify(ids), n: ids.length, playing: R.playing && ids.includes(cur) ? 1 : 0 } })) });
  }
  function tune(i) {
    const st = R.list[R.order[i]]; if (!st) return;
    R.idx = i; R.playing = true;
    audio.src = st.url; audio.play().catch(() => {});
    q('.rp-play').textContent = '⏸';
    q('.rp-name').textContent = `${st.name} · ${st.country}`;
    q('.rp-name').title = [st.name, st.country, st.tags].filter(Boolean).join(' · ');
    dd.radioClick(st.id);
    draw();
  }
  function stop() { R.playing = false; audio.pause(); audio.removeAttribute('src'); audio.load(); q('.rp-play').textContent = '▶'; draw(); }
  function step(d) { if (!R.order.length) return; R.dir = d; R.fails = 0; tune((R.idx + d + R.order.length) % R.order.length); }
  audio.addEventListener('error', () => { if (!R.playing) return; R.fails++; if (R.fails <= 5) setTimeout(() => { if (R.playing) step(R.dir); }, 1000); else { q('.rp-name').textContent = 'Stations not answering'; stop(); } });
  audio.addEventListener('playing', () => { R.fails = 0; });
  q('.rp-play').onclick = () => { if (R.failed) { R.failed = false; ensure(); return; } if (R.playing) stop(); else if (R.order.length) tune(R.idx >= 0 ? R.idx : 0); };
  q('.rp-prev').onclick = () => step(-1);
  q('.rp-next').onclick = () => step(1);
  q('.rp-x').onclick = () => setOn(false);
  q('.rp-vol').addEventListener('input', e => { audio.volume = +e.target.value; dd.saveSettings({ radioVol: audio.volume }); });

  let pop = null;
  function onTower(ids, at) {
    const cur = R.order[R.idx];
    if (R.playing && ids.includes(cur)) { stop(); pop && pop.remove(); return; }
    const sorted = ids.slice(0, 60);
    tune(R.order.indexOf(sorted[0]));
    pop && pop.remove();
    pop = DDMap.popup(at, `<div class="qv"><h4>📻 ${ids.length} station${ids.length === 1 ? '' : 's'} here</h4><div class="qv-list">${sorted.map(i => `<div class="row" data-st="${i}">${esc(R.list[i].name)} <span class="muted small">${esc(R.list[i].tags || '')}</span></div>`).join('')}</div></div>`,
      p => p.addEventListener('click', e => { const r = e.target.closest('[data-st]'); if (r) tune(R.order.indexOf(+r.dataset.st)); }));
  }

  function setOn(on, save = true) {
    R.on = on; el.hidden = !on;
    document.querySelector('[data-tool="radio"]').classList.toggle('on', on);
    $('#b-radio').classList.toggle('on', on);
    DDMap.showRadio(on);
    if (on) ensure(); else stop();
    if (save) dd.saveSettings({ radio: on });
  }
  $('#b-radio').onclick = () => setOn(!R.on);
  App.tools.radio = () => setOn(!R.on);
  App.Radio = {
    setOn, onTower,
    init(s) { audio.volume = s.radioVol != null ? s.radioVol : 0.7; q('.rp-vol').value = audio.volume; if (s.radio) setOn(true, false); },
    pause() { if (R.playing) { R.pausedByMeeting = true; stop(); return true; } return false; },
    resume() { if (R.pausedByMeeting) { R.pausedByMeeting = false; if (R.idx >= 0) tune(R.idx); } },
    get playing() { return R.playing; },
  };
})();
