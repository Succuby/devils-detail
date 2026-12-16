// News reel (bottom of the map): on-map / reached / replied counts overall and per visible
// category, the latest reply, and the leaderboard leader; follows the live search.
// Reply tour (personal toggle): fly to each unread reply, hold, pan out, next; loops until none.
(function () {
  const { $, esc, S, M } = App;
  const R = { on: false, x: 0, w: 0, speed: 60, raf: 0, last: 0, html: '' };

  function items() {
    const list = S.filtered;
    const reached = c => c.status && c.status !== 'new';
    const replied = c => ['replied', 'read', 'potential'].includes(c.status) || (M.byCompany.get(c.id) || []).some(m => m.dir === 'in');
    const out = [];
    const tot = { n: 0, r: 0, p: 0 }, per = new Map();
    for (const c of list) {
      tot.n++; if (reached(c)) tot.r++; if (replied(c)) tot.p++;
      const g = per.get(c.category) || { n: 0, r: 0, p: 0 }; g.n++; if (reached(c)) g.r++; if (replied(c)) g.p++; per.set(c.category, g);
    }
    out.push(`<span class="ri big">ON MAP <b>${tot.n.toLocaleString()}</b> · REACHED <b>${tot.r.toLocaleString()}</b> · REPLIED <b>${tot.p.toLocaleString()}</b></span>`);
    for (const [cid, g] of per) { const cat = S.catById.get(cid); if (cat && per.size > 1) out.push(`<span class="ri">${esc(cat.name)}: ${g.n.toLocaleString()} · reached ${g.r.toLocaleString()} · replied ${g.p.toLocaleString()}</span>`); }
    const allowed = new Set(list.map(c => c.id));
    const lastIn = M.list.find(m => m.dir === 'in' && allowed.has(m.company));
    if (lastIn) {
      const c = S.byId.get(lastIn.company);
      out.push(`<span class="ri reply" data-c="${lastIn.company}">↩ LATEST REPLY <b>${esc(c ? c.name : lastIn.fromName)}</b>${c && c.city ? ' · ' + esc(c.city) : ''} — “${esc((lastIn.preview || lastIn.subject || '').slice(0, 90))}”${lastIn.readBy ? '' : ' <i class="new">NEW</i>'}</span>`);
    }
    if (M.unread.length) out.push(`<span class="ri warn">${M.unread.length} unread repl${M.unread.length === 1 ? 'y' : 'ies'}</span>`);
    const lb = App.Mail ? App.Mail.leaderboard('week') : [];
    if (lb[0] && lb[0].sent) out.push(`<span class="ri">🏆 LEADER THIS WEEK <b>${esc(lb[0].user)}</b> · ${lb[0].sent} sent · ${lb[0].replies} replies · ${lb[0].potential} sales</span>`);
    const online = S.online.filter(p => !p.me).length;
    if (online) out.push(`<span class="ri">● ${S.online.length} online: ${S.online.map(p => esc(p.name) + (p.meetingUntil > Date.now() ? ' 📅' : '')).join(', ')}</span>`);
    return out.join('<span class="sep">◆</span>');
  }

  function refresh() {
    if (!R.on) return;
    const html = items();
    if (html === R.html) return;
    R.html = html;
    const t = $('#reelTrack');
    t.innerHTML = `<div class="rseg">${html}<span class="sep">◆</span></div><div class="rseg">${html}<span class="sep">◆</span></div>`;
    R.w = t.firstChild.offsetWidth;
  }
  function frame(ts) {
    if (!R.on) return;
    const dt = R.last ? Math.min(100, ts - R.last) : 16; R.last = ts;
    if (!R.hover) { R.x -= R.speed * dt / 1000; if (R.w && -R.x >= R.w) R.x += R.w; }
    $('#reelTrack').style.transform = `translate3d(${R.x.toFixed(1)}px,0,0)`;
    R.raf = requestAnimationFrame(frame);
  }
  function setReel(on, save = true) {
    R.on = on; $('#reel').hidden = !on;
    document.querySelector('[data-tool="reel"]').classList.toggle('on', on);
    $('#mapWrap').classList.toggle('with-reel', on);
    cancelAnimationFrame(R.raf); R.last = 0;
    if (on) { R.html = ''; refresh(); R.raf = requestAnimationFrame(frame); }
    if (save) dd.saveSettings({ reel: on });
  }
  $('#reel').addEventListener('mouseenter', () => { R.hover = true; });
  $('#reel').addEventListener('mouseleave', () => { R.hover = false; });
  $('#reel').addEventListener('click', e => { const r = e.target.closest('[data-c]'); if (r) App.emit('show-emails', r.dataset.c); });
  let rt = null;
  const soon = () => { clearTimeout(rt); rt = setTimeout(refresh, 400); };
  ['filtered', 'messages', 'peers'].forEach(e => App.on(e, soon));

  // ------------------------------------------------------------ reply tour
  const T = { on: false, run: 0, pausedUntil: 0, current: null };
  const wait = (ms, run) => new Promise(res => { const t0 = Date.now(); const tick = () => { if (run !== T.run) return res(false); if (Date.now() < T.pausedUntil) { setTimeout(tick, 500); return; } if (Date.now() - t0 >= ms) return res(true); setTimeout(tick, 200); }; tick(); });
  const flyDone = run => new Promise(res => { const m = DDMap.map; const done = () => { m.off('moveend', done); res(run === T.run); }; m.on('moveend', done); setTimeout(done, 6000); });
  async function tour(run) {
    let idx = 0;
    while (run === T.run) {
      const queue = M.unread.map(m => S.byId.get(m.company)).filter((c, i, a) => c && c.lat != null && a.findIndex(x => x && x.id === c.id) === i);
      const tag = $('#tourTag');
      if (!queue.length) { tag.textContent = '✈ REPLY TOUR · no unread replies'; if (!(await wait(5000, run))) return; continue; }
      const c = queue[idx % queue.length]; idx++;
      T.current = c.id;
      tag.textContent = `✈ REPLY TOUR · ${idx > queue.length ? ((idx - 1) % queue.length) + 1 : idx}/${queue.length} · ${c.name}`;
      DDMap.flyTo(c._plon || c.lon, c._plat || c.lat, 13, { speed: 0.9, curve: 1.6 });
      if (!(await flyDone(run))) return;
      if (M.unread.some(m => m.company === c.id)) App.quickView(c.id);
      if (!(await wait(4500, run))) return;
      DDMap.map.flyTo({ center: [12, 30], zoom: 1.7, speed: 0.9 });
      if (!(await flyDone(run))) return;
      if (!(await wait(1200, run))) return;
    }
  }
  function setTour(on, save = true) {
    T.on = on; T.run++;
    $('#tourTag').hidden = !on;
    document.querySelector('[data-tool="tour"]').classList.toggle('on', on);
    if (on) tour(T.run);
    if (save) dd.saveSettings({ tour: on });
  }
  // The user grabbing the map pauses the tour for a while.
  $('#map').addEventListener('mousedown', () => { if (T.on) T.pausedUntil = Date.now() + 30000; });
  $('#map').addEventListener('wheel', () => { if (T.on) T.pausedUntil = Date.now() + 30000; }, { passive: true });

  App.tools.reel = () => setReel(!R.on);
  App.tools.tour = () => setTour(!T.on);
  App.Reel = { setReel, setTour, refresh, get on() { return R.on; }, get tourOn() { return T.on; } };
})();
