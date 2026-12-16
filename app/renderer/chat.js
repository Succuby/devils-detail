// Team chat: one channel for everyone, synced over P2P. Emoji picker (search, recent, skin tones,
// :shortcodes:), reactions, reply-to, @mentions, edit/delete own, images & files (paste, drop, 📎),
// #Company links, typing indicator, seen-by, search, date separators, unread badge, export.
(function () {
  const { $, esc, S } = App;
  const C = { list: [], byId: new Map(), seen: [], replyTo: null, files: [], q: '', typing: new Map(), seenAt: 0, editing: null, loaded: false };
  const QUICK = ['👍', '❤️', '😂', '😮', '🎉', '✅'];

  // ------------------------------------------------------------ emoji data (loaded on first use)
  let emojiReady = null;
  function loadEmoji() {
    if (window.EMOJI) return Promise.resolve();
    if (!emojiReady) emojiReady = new Promise(res => { const s = document.createElement('script'); s.src = 'vendor/emoji.js'; s.onload = res; s.onerror = res; document.head.appendChild(s); });
    return emojiReady;
  }
  const SC = new Map();
  function shortcodes() { if (!SC.size && window.EMOJI) for (const e of EMOJI.list) for (const s of e.s || []) SC.set(s, e); return SC; }
  const skinOf = e => (e.k && S.settings.skin ? e.k[S.settings.skin - 1] : e.u);
  function recent() { return (S.settings.recentEmoji || ['👍', '❤️', '😂', '🎉', '✅', '🔥', '🙏', '👀']).slice(0, 24); }
  function useEmoji(u) { const r = [u, ...recent().filter(x => x !== u)].slice(0, 24); S.settings.recentEmoji = r; dd.saveSettings({ recentEmoji: r }); }

  // ------------------------------------------------------------ data
  async function load() {
    C.list = await dd.chatList();
    C.byId = new Map(C.list.map(m => [m.id, m]));
    C.seen = await dd.chatSeenList();
    C.loaded = true;
    badge();
    if (!$('#p-chat').hidden) { render(); markSeen(); }
  }
  function unreadCount() { return C.list.filter(m => m.node !== S.node && m.at > C.seenAt && !m.deleted).length; }
  function badge() { const n = unreadCount(); const b = $('#chatBadge'); b.hidden = !n; b.textContent = n > 99 ? '99+' : n; }
  function markSeen() {
    if ($('#p-chat').hidden || document.hidden) return;
    const last = C.list.length ? C.list[C.list.length - 1].at : 0;
    if (last > C.seenAt) { C.seenAt = last; dd.saveSettings({ chatSeenAt: last }); dd.chatSeen(last); badge(); }
  }
  window.addEventListener('focus', () => setTimeout(markSeen, 300));
  document.addEventListener('visibilitychange', () => setTimeout(markSeen, 300));

  // ------------------------------------------------------------ rendering
  const me = () => S.profile.name || '';
  function fmtText(t) {
    let h = esc(t || '');
    h = h.replace(/#\[([^\]]{1,120})\]\((p[0-9a-f]{4,40})\)/g, (_, n, id) => `<a class="co-link" data-co="${id}">#${n}</a>`);
    h = h.replace(/@\[([^\]]{1,80})\]/g, (_, n) => `<span class="mention${n.toLowerCase() === me().toLowerCase() ? ' me' : ''}">@${n}</span>`);
    h = h.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a data-url="$1">$1</a>');
    h = h.replace(/:([a-z0-9_+-]{2,40}):/g, (all, code) => { const e = shortcodes().get(code); return e ? e.u : all; });
    return h.replace(/\n/g, '<br>');
  }
  function reactionsOf(m) {
    const r = {};
    for (const [k, v] of Object.entries(m)) if (k.startsWith('r:') && v) { const p = k.split(':'); const e = p[1]; (r[e] = r[e] || { who: [], mine: false }).who.push(v); if (p[2] === S.node) r[e].mine = true; }
    return r;
  }
  function fileHtml(f) {
    const url = `ddfile://${f.hash}/?t=${encodeURIComponent(f.mime)}`;
    if (/^image\//.test(f.mime)) return `<img class="att-img" src="${url}" alt="${esc(f.name)}" data-file="${f.hash}" data-name="${esc(f.name)}" loading="lazy">`;
    return `<button class="att-file" data-file="${f.hash}" data-name="${esc(f.name)}">📎 ${esc(f.name)} <span class="muted">${(f.size / 1024 / 1024).toFixed(f.size > 1e6 ? 1 : 2)} MB</span></button>`;
  }
  function render() {
    const el = $('#p-chat');
    if (!el.querySelector('.ch-list')) shell(el);
    const box = el.querySelector('.ch-list');
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    const q = C.q.toLowerCase();
    const list = q ? C.list.filter(m => !m.deleted && ((m.text || '').toLowerCase().includes(q) || (m.author || '').toLowerCase().includes(q))) : C.list;
    let day = '', html = '';
    for (const m of list) {
      const d = new Date(m.at).toDateString();
      if (d !== day) { day = d; html += `<div class="ch-day"><span>${d === new Date().toDateString() ? 'Today' : esc(new Date(m.at).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</span></div>`; }
      const mine = m.node === S.node;
      const reply = m.replyTo && C.byId.get(m.replyTo);
      const rx = reactionsOf(m);
      const mention = !mine && (m.text || '').toLowerCase().includes('@[' + me().toLowerCase() + ']');
      html += `<div class="ch-m${mine ? ' mine' : ''}${mention ? ' mentioned' : ''}" data-id="${m.id}">
        <div class="ch-h"><b>${esc(m.author)}</b><span class="muted small" title="${esc(new Date(m.at).toLocaleString())}">${esc(new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}${m.edited ? ' · (edited)' : ''}</span></div>
        ${reply ? `<div class="ch-q" data-jump="${reply.id}"><b>${esc(reply.author)}</b> ${reply.deleted ? '<i>deleted</i>' : esc((reply.text || '📎').slice(0, 100))}</div>` : ''}
        <div class="ch-t">${m.deleted ? '<i class="muted">message deleted</i>' : fmtText(m.text)}</div>
        ${!m.deleted && (m.files || []).length ? `<div class="ch-f">${m.files.map(fileHtml).join('')}</div>` : ''}
        ${Object.keys(rx).length ? `<div class="ch-rx">${Object.entries(rx).map(([e, r]) => `<button class="rx${r.mine ? ' mine' : ''}" data-rx="${esc(e)}" title="${esc(r.who.join(', '))}">${e} ${r.who.length}</button>`).join('')}</div>` : ''}
        ${m.deleted ? '' : `<div class="ch-acts"><button data-act="react" title="React">😊</button><button data-act="reply" title="Reply">↩</button>${mine ? '<button data-act="edit" title="Edit">✎</button><button data-act="del" title="Delete">🗑</button>' : ''}</div>`}
      </div>`;
    }
    const last = C.list[C.list.length - 1];
    if (last && !q) {
      const seenBy = C.seen.filter(s => s.id !== S.node && s.chat >= last.at).map(s => s.name).filter(Boolean);
      if (seenBy.length) html += `<div class="ch-seen muted small">Seen by ${seenBy.map(esc).join(', ')}</div>`;
    }
    box.innerHTML = html || `<p class="muted small" style="padding:12px">${q ? 'No messages match.' : 'No messages yet. Say hello to the team 👋'}</p>`;
    if (atBottom || !C.rendered) box.scrollTop = box.scrollHeight;
    C.rendered = true;
    renderTyping();
  }
  function renderTyping() {
    const el = $('#p-chat .ch-typing'); if (!el) return;
    const now = Date.now();
    const who = [...C.typing.entries()].filter(([, t]) => now - t.at < 4500).map(([, t]) => t.name);
    el.textContent = who.length ? `${who.join(', ')} ${who.length === 1 ? 'is' : 'are'} typing…` : '';
  }
  setInterval(renderTyping, 1500);

  function shell(el) {
    el.innerHTML = `<div class="em-bar"><input id="chQ" type="search" placeholder="Search messages…"><button id="chExp" title="Export">⤓</button><button id="chBell" title="Windows notifications">${S.settings.chatNotify === false ? '🔕' : '🔔'}</button></div>
      <div class="ch-list"></div>
      <div class="ch-typing muted small"></div>
      <div class="ch-compose">
        <div class="ch-replybar" hidden></div>
        <div class="ch-atts" hidden></div>
        <div class="ch-ac" hidden></div>
        <textarea id="chText" rows="2" placeholder="Message the team · @name · #company · :smile:"></textarea>
        <div class="ch-tools"><button id="chEmoji" title="Emoji">😀</button><button id="chAttach" title="Attach files (up to 25 MB)">📎</button><input type="file" id="chFile" multiple hidden><span class="spacer"></span><span class="muted small">Enter to send · Shift+Enter new line</span><button class="primary" id="chSend">Send</button></div>
      </div>`;
    const q = s => el.querySelector(s);
    const box = q('.ch-list');
    q('#chQ').addEventListener('input', e => { C.q = e.target.value.trim(); render(); });
    q('#chExp').onclick = exportDialog;
    q('#chBell').onclick = e => { const off = S.settings.chatNotify !== false; S.settings.chatNotify = !off; dd.saveSettings({ chatNotify: !off }); e.target.textContent = off ? '🔕' : '🔔'; };
    q('#chSend').onclick = send;
    q('#chEmoji').onclick = e => picker(e.target, u => insert(u));
    q('#chAttach').onclick = () => q('#chFile').click();
    q('#chFile').onchange = async e => { for (const f of e.target.files) await attach(f); e.target.value = ''; };
    const ta = q('#chText');
    ta.addEventListener('keydown', e => {
      const ac = q('.ch-ac');
      if (!ac.hidden && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) {
        e.preventDefault();
        const items = [...ac.querySelectorAll('[data-ac]')]; let i = items.findIndex(x => x.classList.contains('on'));
        if (e.key === 'Escape') { ac.hidden = true; return; }
        if (e.key === 'ArrowDown') i = (i + 1) % items.length; else if (e.key === 'ArrowUp') i = (i - 1 + items.length) % items.length;
        else { (items[i] || items[0]).click(); return; }
        items.forEach((x, j) => x.classList.toggle('on', j === i)); return;
      }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
      if (e.key === 'Escape') { if (C.editing) { C.editing = null; ta.value = ''; q('#chSend').textContent = 'Send'; } C.replyTo = null; replyBar(); }
      if (e.key === 'ArrowUp' && !ta.value) { const mine = [...C.list].reverse().find(m => m.node === S.node && !m.deleted); if (mine) { e.preventDefault(); startEdit(mine); } }
    });
    let lastSig = 0;
    ta.addEventListener('input', () => { autocomplete(); if (Date.now() - lastSig > 2500 && ta.value.trim()) { lastSig = Date.now(); dd.signal({ type: 'typing' }); } });
    ta.addEventListener('paste', async e => { const files = [...e.clipboardData.files]; if (files.length) { e.preventDefault(); for (const f of files) await attach(f); } });
    el.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); el.classList.add('drag'); } });
    el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget)) el.classList.remove('drag'); });
    el.addEventListener('drop', async e => { e.preventDefault(); el.classList.remove('drag'); for (const f of e.dataTransfer.files) await attach(f); });
    box.addEventListener('click', async e => {
      const t = e.target;
      const msgEl = t.closest('.ch-m'); const m = msgEl && C.byId.get(msgEl.dataset.id);
      if (t.closest('[data-co]')) { const id = t.closest('[data-co]').dataset.co; if (!App.flyToCompany(id)) App.renderCard(id); else setTimeout(() => App.quickView(id), 900); return; }
      if (t.closest('[data-url]')) { dd.openExternal(t.closest('[data-url]').dataset.url); return; }
      if (t.closest('[data-jump]')) { const n = box.querySelector(`[data-id="${t.closest('[data-jump]').dataset.jump}"]`); if (n) { n.scrollIntoView({ block: 'center', behavior: 'smooth' }); n.classList.add('flash'); setTimeout(() => n.classList.remove('flash'), 1500); } return; }
      if (t.closest('[data-file]')) { const f = t.closest('[data-file]'); if (t.tagName === 'IMG') { openImage(f.src, f.dataset.name, f.dataset.file); } else { try { const p = await dd.fileSave({ hash: f.dataset.file, name: f.dataset.name }); if (p) App.toast('Saved ' + p.split(/[\\/]/).pop()); } catch (x) { App.toast(App.cleanErr(x)); } } return; }
      if (!m) return;
      const rx = t.closest('[data-rx]'); if (rx) { const e2 = rx.dataset.rx; const r = reactionsOf(m)[e2]; dd.chatReact(m.id, e2, !(r && r.mine)); return; }
      const act = t.closest('[data-act]'); if (!act) return;
      if (act.dataset.act === 'react') picker(act, u => dd.chatReact(m.id, u, true), true);
      if (act.dataset.act === 'reply') { C.replyTo = m.id; replyBar(); ta.focus(); }
      if (act.dataset.act === 'edit') startEdit(m);
      if (act.dataset.act === 'del' && confirm('Delete this message for everyone?')) dd.chatDelete(m.id);
    });
  }
  function startEdit(m) { const ta = $('#chText'); C.editing = m.id; ta.value = m.text || ''; ta.focus(); $('#chSend').textContent = 'Save'; }
  function replyBar() {
    const b = $('#p-chat .ch-replybar'); const m = C.replyTo && C.byId.get(C.replyTo);
    b.hidden = !m; if (m) { b.innerHTML = `↩ Replying to <b>${esc(m.author)}</b>: ${esc((m.text || '📎').slice(0, 80))} <button class="link" id="chNoReply">cancel</button>`; b.querySelector('#chNoReply').onclick = () => { C.replyTo = null; replyBar(); }; }
  }
  function attsBar() {
    const b = $('#p-chat .ch-atts'); b.hidden = !C.files.length;
    b.innerHTML = C.files.map((f, i) => `<span class="att-chip">${/^image\//.test(f.mime) ? '🖼' : '📎'} ${esc(f.name)} <button class="link" data-rm="${i}">✕</button></span>`).join('');
    b.querySelectorAll('[data-rm]').forEach(x => x.onclick = () => { C.files.splice(+x.dataset.rm, 1); attsBar(); });
  }
  async function attach(file) {
    if (file.size > 25 * 1024 * 1024) { App.toast(`${file.name} is larger than 25 MB`); return; }
    try {
      let p = ''; try { p = dd.pathOf(file); } catch { p = ''; }
      const r = p ? await dd.filePut({ path: p, name: file.name, mime: file.type }) : await dd.filePut({ data: new Uint8Array(await file.arrayBuffer()), name: file.name || 'pasted.png', mime: file.type });
      C.files.push(r); attsBar();
    } catch (e) { App.toast(App.cleanErr(e)); }
  }
  function insert(text) { const ta = $('#chText'); const s = ta.selectionStart; ta.setRangeText(text, s, ta.selectionEnd, 'end'); ta.focus(); }
  async function send() {
    const ta = $('#chText');
    const text = ta.value.replace(/\s+$/, '');
    if (C.editing) { if (text.trim()) await dd.chatEdit(C.editing, text); C.editing = null; ta.value = ''; $('#chSend').textContent = 'Send'; return; }
    if (!text.trim() && !C.files.length) return;
    try {
      await dd.chatSend({ text, replyTo: C.replyTo, files: C.files });
      ta.value = ''; C.replyTo = null; C.files = []; replyBar(); attsBar();
      for (const m of text.matchAll(/:([a-z0-9_+-]{2,40}):/g)) { const e = shortcodes().get(m[1]); if (e) useEmoji(e.u); }
    } catch (e) { App.toast(App.cleanErr(e)); }
  }

  // @mentions, #companies, :shortcodes: as you type
  function autocomplete() {
    const ta = $('#chText'); const ac = $('#p-chat .ch-ac');
    const before = ta.value.slice(0, ta.selectionStart);
    const m = before.match(/(^|\s)([@#:])([^\s@#:]{0,40})$/);
    if (!m) { ac.hidden = true; return; }
    const [, , kind, word] = m; const w = word.toLowerCase();
    let items = [];
    if (kind === '@') {
      const names = new Set([...S.online.map(p => p.name), ...C.list.map(x => x.author)].filter(Boolean));
      items = [...names].filter(n => n.toLowerCase().includes(w)).slice(0, 8).map(n => [`@${esc(n)}`, `@[${n}] `]);
    } else if (kind === '#') {
      if (w.length < 2) { ac.hidden = true; return; }
      items = S.companies.filter(c => (c.name || '').toLowerCase().includes(w)).slice(0, 8).map(c => [`#${esc(c.name)} <span class="muted">${esc(c.city || '')}</span>`, `#[${(c.name || '').replace(/[\[\]()]/g, '')}](${c.id}) `]);
    } else {
      if (w.length < 2 || !window.EMOJI) { if (!window.EMOJI) loadEmoji(); ac.hidden = true; return; }
      items = EMOJI.list.filter(e => (e.s || []).some(s => s.startsWith(w)) || e.n.startsWith(w)).slice(0, 8).map(e => [`${skinOf(e)} :${esc((e.s || [e.n])[0])}:`, skinOf(e)]);
    }
    if (!items.length) { ac.hidden = true; return; }
    ac.hidden = false;
    ac.innerHTML = items.map(([label], i) => `<div class="ac-i${i ? '' : ' on'}" data-ac="${i}">${label}</div>`).join('');
    ac.querySelectorAll('[data-ac]').forEach(x => x.onmousedown = e => {
      e.preventDefault();
      const ins = items[+x.dataset.ac][1];
      const start = ta.selectionStart - word.length - 1;
      ta.setRangeText(ins, start, ta.selectionStart, 'end'); ac.hidden = true; ta.focus();
      if (kind === ':') useEmoji(ins);
    });
  }

  // ------------------------------------------------------------ emoji picker
  async function picker(anchor, onPick, quick) {
    await loadEmoji();
    document.querySelectorAll('.emoji-pop').forEach(p => p.remove());
    const pop = document.createElement('div'); pop.className = 'emoji-pop';
    const groups = window.EMOJI ? EMOJI.groups : [];
    pop.innerHTML = `${quick ? `<div class="ep-quick">${QUICK.map(u => `<button data-u="${u}">${u}</button>`).join('')}</div>` : ''}
      <div class="ep-top"><input class="ep-q" placeholder="Search emoji or :code:"><select class="ep-skin" title="Skin tone">${['✋', '✋🏻', '✋🏼', '✋🏽', '✋🏾', '✋🏿'].map((s, i) => `<option value="${i}"${(S.settings.skin || 0) === i ? ' selected' : ''}>${s}</option>`).join('')}</select></div>
      <div class="ep-tabs"><button data-g="recent" title="Recent">🕘</button>${groups.map(g => `<button data-g="${g.id}" title="${esc(g.name)}">${(EMOJI.list.find(e => e.g === g.id) || {}).u || '?'}</button>`).join('')}</div>
      <div class="ep-grid"></div>`;
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.left = Math.max(6, Math.min(r.left - 150, innerWidth - 340)) + 'px';
    pop.style.top = Math.max(6, r.top - 370) + 'px';
    const grid = pop.querySelector('.ep-grid');
    const show = (list, title) => { grid.innerHTML = (title ? `<div class="ep-gt">${esc(title)}</div>` : '') + list.map(e => typeof e === 'string' ? `<button data-u="${e}">${e}</button>` : `<button data-u="${skinOf(e)}" title="${esc(e.n)}${e.s ? ' :' + esc(e.s[0]) + ':' : ''}">${skinOf(e)}</button>`).join(''); };
    const byGroup = g => { if (g === 'recent') return show(recent(), 'Recently used'); show(EMOJI.list.filter(e => e.g === +g), (groups.find(x => x.id === +g) || {}).name); };
    byGroup('recent');
    pop.querySelector('.ep-tabs').onclick = e => { const b = e.target.closest('[data-g]'); if (b) byGroup(b.dataset.g); };
    pop.querySelector('.ep-q').addEventListener('input', e => {
      const w = e.target.value.trim().toLowerCase().replace(/^:|:$/g, '');
      if (!w) return byGroup('recent');
      show(EMOJI.list.filter(x => x.n.includes(w) || (x.s || []).some(s => s.includes(w)) || (x.t || '').includes(w)).slice(0, 160), 'Results');
    });
    pop.querySelector('.ep-skin').onchange = e => { S.settings.skin = +e.target.value; dd.saveSettings({ skin: +e.target.value }); pop.querySelector('.ep-q').dispatchEvent(new Event('input')); };
    pop.addEventListener('click', e => { const b = e.target.closest('[data-u]'); if (!b) return; useEmoji(b.dataset.u); onPick(b.dataset.u); pop.remove(); });
    pop.querySelector('.ep-q').focus();
    setTimeout(() => { const off = e => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('mousedown', off, true); } }; document.addEventListener('mousedown', off, true); }, 0);
  }

  function openImage(src, name, hash) {
    const d = $('#miscDlg');
    d.innerHTML = `<h2>${esc(name)}</h2><img src="${src}" style="max-width:80vw;max-height:70vh;display:block;margin:0 auto"><div class="acts"><button id="imSave">Save…</button><button class="primary" id="imClose">Close</button></div>`;
    d.querySelector('#imClose').onclick = () => d.close();
    d.querySelector('#imSave').onclick = async () => { await dd.fileSave({ hash, name }); };
    d.showModal();
  }

  function exportDialog() {
    const d = $('#miscDlg');
    d.innerHTML = `<h2>Export team chat</h2>
      <div class="row"><label>Format<select id="cxF"><option value="html">HTML (images and emoji kept)</option><option value="pdf">PDF</option><option value="txt">Text</option><option value="csv">CSV</option><option value="json">JSON</option></select></label></div>
      <div class="row"><label>From<input type="date" id="cxFrom"></label><label>To<input type="date" id="cxTo"></label></div>
      <div class="note small">Leave the dates empty for every message (${C.list.length}).</div>
      <div class="err" id="cxErr"></div>
      <div class="acts"><button id="cxCancel">Cancel</button><button class="primary" id="cxGo">Export…</button></div>`;
    d.querySelector('#cxCancel').onclick = () => d.close();
    d.querySelector('#cxGo').onclick = async () => {
      const f = d.querySelector('#cxFrom').value, t = d.querySelector('#cxTo').value;
      try {
        const r = await dd.chatExport({ format: d.querySelector('#cxF').value, from: f ? new Date(f + 'T00:00').getTime() : 0, to: t ? new Date(t + 'T23:59:59').getTime() : 0 });
        d.close(); if (r) { App.toast(`Exported ${r.count} messages`); dd.exportShow(r.files[0]); }
      } catch (e) { d.querySelector('#cxErr').textContent = App.cleanErr(e); }
    };
    d.showModal();
  }

  // ------------------------------------------------------------ wiring
  let lt = null;
  App.on('changed', ents => { if (ents.includes('chat') || ents.includes('seen')) { clearTimeout(lt); lt = setTimeout(load, 120); } });
  App.on('pane', p => { if (p === 'chat') { loadEmoji(); render(); markSeen(); setTimeout(() => { const t = $('#chText'); if (t) t.focus(); }, 50); } });
  dd.on('signal', s => { if (s.type === 'typing') { C.typing.set(s.node, { name: s.name, at: Date.now() }); renderTyping(); } });
  App.tools.chat = () => App.togglePane('chat');
  App.Chat = { init(seenAt) { C.seenAt = seenAt || 0; load(); }, load, get unread() { return unreadCount(); } };
})();
