// Outreach in the window: mail account + templates + sending queue (Outreach dialog), draft
// review, the right-side email panel (conversations, read receipts, actions), compose,
// schedule, and the leaderboard.
(function () {
  const { $, esc, S, M } = App;
  const O = { status: null, templates: [], view: null, filter: { status: 'all', cat: '', user: '', follow: true, q: '' }, tab: 'account', queueIds: null };
  const tpl = id => O.templates.find(t => t.id === id);
  const short = s => String(s || '').length > 60 ? String(s).slice(0, 58) + '…' : String(s || '');

  async function loadTemplates() { O.templates = (await dd.templates()).filter(t => t.name).sort((a, b) => a.name.localeCompare(b.name)); }

  // ------------------------------------------------------------ top pill + meeting pill
  function renderPill() {
    const st = O.status; if (!st) return;
    const p = $('#outPill');
    const q = st.queue;
    if (!st.account) { p.textContent = st.error ? '✉ Mail: ' + short(st.error) : '✉ Connect mail'; p.className = 'pill' + (st.error ? ' bad' : ''); }
    else {
      const left = q.running ? (q.draft ? ' · draft waiting' : q.next ? ` · next in ${Math.max(0, Math.round((q.next - Date.now()) / 1000))}s` : ' · sending') : '';
      p.textContent = `✉ ${st.account.address}${q.running ? ` · queue ${q.left} left${left}` : ''} · ${q.sentToday}/${st.config.dailyCap} today`;
      p.className = 'pill' + (q.running ? ' live' : '') + (st.error ? ' bad' : '');
      p.title = st.error ? 'Last error: ' + st.error : 'Outreach: mail account and sending queue';
    }
    const m = st.meeting, mp = $('#meetingPill');
    mp.hidden = !m; if (m) mp.textContent = `📅 In a meeting until ${new Date(m.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }
  setInterval(() => { if (O.status && O.status.queue.running) renderPill(); }, 1000);

  // ------------------------------------------------------------ outreach dialog
  const GUIDE = `<ol class="guide">
    <li>Open <a data-url="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade">Microsoft Entra → App registrations</a> (or <a data-url="https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade">Azure portal</a>) and sign in with any Microsoft account. It is free.</li>
    <li><b>New registration</b>. Name: <i>Devil's Detail</i>. Supported account types: <b>Accounts in any organizational directory and personal Microsoft accounts</b>.</li>
    <li>Redirect URI: platform <b>Public client/native (mobile & desktop)</b>, value <code>http://localhost</code>. Register.</li>
    <li>Copy the <b>Application (client) ID</b> into the box above. One registration serves the whole team.</li>
    <li>Under <b>Authentication</b>, set <b>Allow public client flows</b> to <i>Yes</i> and save.</li>
    <li>Press <b>Sign in</b>. Your browser opens Microsoft's sign-in page; approve the permissions (send mail, read mail, read calendar).</li>
    <li>Work or school accounts: if sign-in says an admin must approve, your IT admin grants consent once for the app (Entra → Enterprise applications → Devil's Detail → Permissions → Grant admin consent).</li>
  </ol>`;

  async function openOutreach(tab) {
    if (tab) O.tab = tab;
    await loadTemplates();
    O.status = await dd.out('status');
    drawOutreach();
    const d = $('#outDlg'); if (!d.open) d.showModal();
  }
  function drawOutreach() {
    const d = $('#outDlg'), st = O.status, c = st.config;
    const tabs = [['account', 'Mail account'], ['templates', `Templates (${O.templates.length})`], ['queue', 'Sending queue'], ['ai', 'AI drafts']];
    let body = '';
    if (O.tab === 'account') {
      const kind = O.pickKind || st.kind || 'graph';
      body = st.account ? `<div class="note ok">Connected: <b>${esc(st.account.name)}</b> &lt;${esc(st.account.address)}&gt; via ${st.account.kind === 'graph' ? 'Microsoft 365 / Outlook.com' : st.account.kind === 'com' ? 'classic Outlook' : 'the test mailbox (nothing leaves this PC)'}.
          Your name in the team is now your mail name.${st.account.mailboxes.length > 1 ? `<br>Mailboxes: ${st.account.mailboxes.map(esc).join(', ')}` : ''}</div>
          ${st.error ? `<div class="note warn">${esc(st.error)}</div>` : ''}
          <div class="row"><button id="oaCheck">Check for replies now</button>${st.account.kind === 'test' ? '<button id="oaMeet">Test: 2-minute meeting</button><button id="oaMeetOff">End test meeting</button>' : ''}<span class="spacer"></span><button id="oaOut">Sign out</button></div>`
        : `<div class="seg">${[['graph', 'Microsoft 365 / Outlook.com', 'Works with the new Outlook. Sign in once in your browser.'], ['com', 'Classic Outlook (desktop)', 'Uses the classic Outlook app on this PC. The new Outlook cannot be automated.'], ['test', 'Test mailbox', 'Try everything without sending email.']].map(([k, l, h]) => `<label class="seg-o${kind === k ? ' on' : ''}"><input type="radio" name="oaKind" value="${k}"${kind === k ? ' checked' : ''}><b>${l}</b><span>${h}</span></label>`).join('')}</div>
          ${kind === 'graph' ? `<div class="row"><label>Application (client) ID<input id="oaClient" value="${esc(c.clientId)}" placeholder="00000000-0000-0000-0000-000000000000"></label><label style="flex:0 0 200px">Tenant<input id="oaTenant" value="${esc(c.tenant)}" title="common = any account; organizations = work/school only; consumers = Outlook.com only; or your tenant ID"></label></div>
            <details${c.clientId ? '' : ' open'}><summary>How to get a client ID (5 minutes, once per team)</summary>${GUIDE}</details>` : ''}
          ${kind === 'com' ? '<div class="note small">Classic Outlook must be installed with your account set up. If Outlook asks to allow access, choose Allow. On PCs that only have the new Outlook, use Microsoft 365 / Outlook.com instead.</div>' : ''}
          ${kind === 'test' ? `<div class="row"><label>Name<input id="oaTName" value="${esc(S.profile.name || 'Test user')}"></label><label>Address<input id="oaTAddr" value="${esc((S.profile.name || 'me').toLowerCase().replace(/[^a-z0-9]+/g, '.') + '@test.local')}"></label></div>` : ''}
          ${st.error ? `<div class="note warn">${esc(st.error)}</div>` : ''}
          <div class="err" id="oaErr"></div>
          <div class="row"><span class="spacer"></span><button class="primary" id="oaConnect">${kind === 'graph' ? 'Sign in' : 'Connect'}</button></div>`;
      body += `<h4>Sending</h4>
        <div class="row"><label>Daily limit per account<input id="oaCap" type="number" min="1" value="${c.dailyCap}"></label><label>Gap between emails, from (s)<input id="oaGap1" type="number" min="5" value="${c.gapMin}"></label><label>to (s)<input id="oaGap2" type="number" min="5" value="${c.gapMax}"></label></div>
        <div class="row"><label>Shared mailboxes you can send from (comma separated)<input id="oaShared" value="${esc(c.shared)}" placeholder="sales@company.com"></label></div>
        <div class="note small">Outlook.com allows about 300 emails a day; 250 is a safe default. One email at a time, with a random gap, from your own PC.</div>`;
    } else if (O.tab === 'templates') {
      const t = O.editT || O.templates[0] || null;
      body = `<div class="tpl-wrap"><div class="tpl-list">${O.templates.map(x => `<button class="tpl-i${t && t.id === x.id ? ' on' : ''}" data-t="${x.id}"><b>${esc(x.name)}</b><span>${esc(x.category ? (S.catById.get(x.category) || {}).name || '?' : 'Any category')}</span></button>`).join('')}<button id="tNew">＋ New template</button></div>
        <div class="tpl-ed">${t ? `
          <div class="row"><label>Name<input id="tName" value="${esc(t.name)}"></label><label>For category<select id="tCat"><option value="">Any category</option>${S.categories.map(x => `<option value="${x.id}"${x.id === t.category ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label></div>
          <div class="row"><label>Subject<input id="tSubj" value="${esc(t.subject)}"></label></div>
          <div class="chips">${['Company', 'Name|there', 'City', 'Country', 'Type', 'Website', 'Sender'].map(f => `<button class="chip" data-ins="{${f}}">{${f}}</button>`).join('')}${customFields().slice(0, 10).map(f => `<button class="chip" data-ins="{${esc(f)}}">{${esc(f)}}</button>`).join('')}</div>
          <label class="blk">Body<textarea id="tBody" rows="11">${esc(t.body)}</textarea></label>
          <label class="blk">Unsubscribe line (required, added at the end)<input id="tUnsub" value="${esc(t.unsubscribe || 'If you would rather not hear from us again, reply "unsubscribe" and we will not contact you again.')}"></label>
          <div class="note small">{Name|there} means: the contact name, or "there" when the row has none. Any column works, e.g. {${esc(customFields()[0] || 'Business type')}}. Templates are shared with the team.</div>
          <div class="row"><button id="tPrev">Preview with a company</button><span class="spacer"></span><button id="tDel">Delete</button><button class="primary" id="tSave">Save</button></div>
          <pre class="tpl-prev" id="tPrevOut" hidden></pre>` : '<p class="muted">No templates yet. Make one to start sending.</p>'}</div></div>`;
    } else if (O.tab === 'queue') {
      const q = st.queue;
      const pool = O.queueIds ? O.queueIds.map(id => S.byId.get(id)).filter(Boolean) : S.filtered;
      const ready = pool.filter(c => c.email && !c.dnc && (c.status || 'new') === 'new');
      const noMail = pool.filter(c => !c.email).length;
      body = `${q.total ? `<div class="note ${q.running ? 'ok' : ''}"><b>${q.running ? 'Sending' : 'Paused'}</b> · ${q.total - q.left} of ${q.total} done · ${q.sentToday}/${c.dailyCap} sent today${q.note ? ' · ' + esc(q.note) : ''}${q.next && q.running ? ` · next email in <span id="qNext"></span>` : ''}</div>
          <div class="row">${q.running ? '<button id="qPause">Pause</button>' : q.left ? '<button class="primary" id="qResume">Resume</button>' : ''}<button id="qClear">Clear queue</button></div><hr>` : ''}
        <h4>New queue</h4>
        <div class="note">${O.queueIds ? `From the table selection: <b>${pool.length}</b> companies.` : `From the current search & filters: <b>${pool.length.toLocaleString()}</b> companies.`} Ready to email: <b>${ready.length.toLocaleString()}</b> (not contacted yet, with an email, not do-not-contact)${noMail ? ` · ${noMail.toLocaleString()} have no email address` : ''}. Companies a teammate is contacting are skipped automatically.</div>
        <div class="row"><label>Template<select id="qT"><option value="">Pick by category automatically</option>${O.templates.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></label>
          <label>Send from<select id="qMb"><option value="">My mailbox${st.account ? ' (' + esc(st.account.address) + ')' : ''}</option>${(st.account ? st.account.mailboxes.filter(m => m !== st.account.address) : []).map(m => `<option>${esc(m)}</option>`).join('')}</select></label></div>
        <label class="chk"><input type="checkbox" id="qRev" checked> Let me review each email before it is sent</label>
        <label class="chk"><input type="checkbox" id="qAi"${c.aiKey ? '' : ' disabled'}> Personalise each draft with AI (${esc(c.aiModel)})${c.aiKey ? '' : ' — add a key in "AI drafts" first'}</label>
        <div class="row"><label>AI instructions (optional)<input id="qAiI" placeholder="e.g. mention our EU warehouse; keep it under 120 words"></label></div>
        <div class="err" id="qErr"></div>
        <div class="row"><span class="spacer"></span><button class="primary" id="qStart"${!st.account || !ready.length ? ' disabled' : ''}>Start sending to ${ready.length.toLocaleString()}</button></div>
        ${!st.account ? '<div class="note warn">Connect a mail account first.</div>' : ''}`;
    } else {
      body = `<div class="note">Optional. Each draft is rewritten for the company (city, business type, website) and always shown to you before sending. Uses your own Anthropic API key, stored encrypted on this PC. Claude Haiku costs a fraction of a cent per email.</div>
        <div class="row"><label>Anthropic API key ${c.aiKey ? '<span class="ok-t">saved</span>' : ''}<input id="aiKey" type="password" placeholder="${c.aiKey ? '•••••••• (leave empty to keep)' : 'sk-ant-…'}"></label></div>
        <div class="row"><label>Model<input id="aiModel" value="${esc(c.aiModel)}"></label></div>
        <div class="row"><button id="aiGet">Get a key…</button><button id="aiTest">Test</button>${c.aiKey ? '<button id="aiDel">Remove key</button>' : ''}<span class="spacer"></span><button class="primary" id="aiSave">Save</button></div>
        <div class="err" id="aiErr"></div>`;
    }
    d.innerHTML = `<h2>Outreach</h2><div class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${O.tab === k ? 'on' : ''}">${l}</button>`).join('')}<span class="spacer"></span><button id="oClose" class="icon">✕</button></div><div class="tab-body">${body}</div>`;
    wireOutreach(d);
  }
  const customFields = () => { const s = new Set(); for (const c of S.companies.slice(0, 2000)) for (const k of Object.keys(c.x || {})) s.add(k); return [...s].filter(k => !/note/i.test(k)); };

  function wireOutreach(d) {
    const q = s => d.querySelector(s);
    const err = (id, e) => { const el = q(id); if (el) el.textContent = App.cleanErr(e); };
    d.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { O.tab = b.dataset.tab; drawOutreach(); });
    d.querySelectorAll('[data-url]').forEach(a => a.onclick = () => dd.openExternal(a.dataset.url));
    q('#oClose').onclick = () => d.close();
    const cfg = async patch => { O.status = await dd.out('config', patch); renderPill(); };
    if (O.tab === 'account') {
      d.querySelectorAll('[name=oaKind]').forEach(r => r.onchange = () => { O.pickKind = r.value; drawOutreach(); });
      if (q('#oaConnect')) q('#oaConnect').onclick = async () => {
        const kind = (d.querySelector('[name=oaKind]:checked') || {}).value || 'graph';
        const btn = q('#oaConnect'); btn.disabled = true; btn.textContent = kind === 'graph' ? 'Waiting for the browser sign-in…' : 'Connecting…';
        try {
          const opts = { kind };
          if (kind === 'graph') { opts.clientId = q('#oaClient').value.trim(); opts.tenant = q('#oaTenant').value.trim() || 'common'; }
          if (kind === 'test') { opts.testName = q('#oaTName').value.trim(); opts.testAddress = q('#oaTAddr').value.trim(); }
          O.status = await dd.out('connect', opts); O.pickKind = null; renderPill(); drawOutreach();
          App.toast('Mail connected: ' + O.status.account.address);
        } catch (e) { err('#oaErr', e); btn.disabled = false; btn.textContent = kind === 'graph' ? 'Sign in' : 'Connect'; }
      };
      if (q('#oaOut')) q('#oaOut').onclick = async () => { if (!confirm('Sign out of the mail account on this PC? The sending queue stops.')) return; O.status = await dd.out('disconnect'); renderPill(); drawOutreach(); };
      if (q('#oaCheck')) q('#oaCheck').onclick = async e => { e.target.disabled = true; try { const r = await dd.out('check'); App.toast(`Checked: ${r.found} new repl${r.found === 1 ? 'y' : 'ies'}`); } catch (x) { App.toast(App.cleanErr(x)); } e.target.disabled = false; };
      if (q('#oaMeet')) q('#oaMeet').onclick = () => dd.out('testMeeting', 2);
      if (q('#oaMeetOff')) q('#oaMeetOff').onclick = () => dd.out('testMeeting', 0);
      q('#oaCap').onchange = e => cfg({ dailyCap: e.target.value });
      q('#oaGap1').onchange = e => cfg({ gapMin: e.target.value });
      q('#oaGap2').onchange = e => cfg({ gapMax: e.target.value });
      q('#oaShared').onchange = e => cfg({ shared: e.target.value });
      if (q('#oaClient')) q('#oaClient').onchange = e => cfg({ clientId: e.target.value });
      if (q('#oaTenant')) q('#oaTenant').onchange = e => cfg({ tenant: e.target.value });
    } else if (O.tab === 'templates') {
      d.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { O.editT = tpl(b.dataset.t); drawOutreach(); });
      q('#tNew').onclick = () => { O.editT = { id: '', name: 'New template', category: '', subject: 'Partnership with {Company}', body: 'Hello {Name|there},\n\nI am {Sender} from …\n\nWe work with companies like {Company} in {City} and …\n\nWould you be open to a short call next week?\n\nBest regards,\n{Sender}', unsubscribe: '' }; drawOutreach(); };
      if (!q('#tName')) return;
      d.querySelectorAll('[data-ins]').forEach(b => b.onclick = () => { const ta = q('#tBody'); const s = ta.selectionStart; ta.setRangeText(b.dataset.ins, s, ta.selectionEnd, 'end'); ta.focus(); });
      const read = () => ({ id: (O.editT || O.templates[0]).id, name: q('#tName').value.trim() || 'Template', category: q('#tCat').value || null, subject: q('#tSubj').value, body: q('#tBody').value, unsubscribe: q('#tUnsub').value.trim() });
      q('#tSave').onclick = async () => { const t = read(); t.id = await dd.saveTemplate(t); await loadTemplates(); O.editT = tpl(t.id); drawOutreach(); App.toast('Template saved'); };
      q('#tDel').onclick = async () => { const t = read(); if (!t.id) { O.editT = null; drawOutreach(); return; } if (!confirm(`Delete template "${t.name}" for the team?`)) return; await dd.deleteTemplate(t.id); await loadTemplates(); O.editT = null; drawOutreach(); };
      q('#tPrev').onclick = async () => {
        const t = read(); const tid = t.id || await dd.saveTemplate(t); if (!t.id) { await loadTemplates(); O.editT = tpl(tid); }
        const c = (App.cardId && S.byId.get(App.cardId)) || S.filtered.find(x => x.email) || S.companies[0];
        if (!c) return;
        try { const p = await dd.out('preview', { companyId: c.id, templateId: tid }); const out = q('#tPrevOut'); out.hidden = false; out.textContent = `To: ${p.to || '(no email)'}\nSubject: ${p.subject}\n\n${p.text}`; } catch (e) { App.toast(App.cleanErr(e)); }
      };
    } else if (O.tab === 'queue') {
      if (q('#qPause')) q('#qPause').onclick = async () => { O.status = await dd.out('pause'); drawOutreach(); renderPill(); };
      if (q('#qResume')) q('#qResume').onclick = async () => { try { O.status = await dd.out('resume'); drawOutreach(); renderPill(); } catch (e) { App.toast(App.cleanErr(e)); } };
      if (q('#qClear')) q('#qClear').onclick = async () => { O.status = await dd.out('clear'); drawOutreach(); renderPill(); };
      q('#qStart').onclick = async () => {
        const pool = O.queueIds ? O.queueIds.map(id => S.byId.get(id)).filter(Boolean) : S.filtered;
        const ids = pool.filter(c => c.email && !c.dnc && (c.status || 'new') === 'new').map(c => c.id);
        const useAi = q('#qAi').checked;
        if (!q('#qRev').checked && !useAi && !confirm(`Send ${ids.length} emails automatically, one every ${O.status.config.gapMin}–${O.status.config.gapMax} seconds?`)) return;
        try {
          O.status = await dd.out('start', { ids, template: q('#qT').value || null, review: q('#qRev').checked, ai: useAi, aiInstructions: q('#qAiI').value, mailbox: q('#qMb').value });
          O.queueIds = null; renderPill(); d.close(); App.toast(`Queue started: ${ids.length} companies`);
        } catch (e) { err('#qErr', e); }
      };
      if (q('#qNext')) { const tick = () => { const el = q('#qNext'); if (!el) return; el.textContent = Math.max(0, Math.round((O.status.queue.next - Date.now()) / 1000)) + 's'; }; tick(); clearInterval(O.qt); O.qt = setInterval(tick, 1000); }
    } else {
      q('#aiGet').onclick = () => dd.openExternal('https://console.anthropic.com/settings/keys');
      q('#aiSave').onclick = async () => { const k = q('#aiKey').value.trim(); await cfg({ ...(k ? { aiKey: k } : {}), aiModel: q('#aiModel').value }); drawOutreach(); App.toast('AI settings saved'); };
      q('#aiTest').onclick = async () => { q('#aiErr').textContent = 'Testing…'; try { await dd.out('checkAi', q('#aiKey').value.trim() || null); q('#aiErr').textContent = 'The key works.'; } catch (e) { err('#aiErr', e); } };
      if (q('#aiDel')) q('#aiDel').onclick = async () => { await cfg({ aiKey: '' }); drawOutreach(); };
    }
  }

  // ------------------------------------------------------------ draft review (floating, over the map)
  let shownDraft = null;
  function renderDraft() {
    const d = O.status && O.status.queue.draft;
    let box = $('#draftBox');
    if (!d) { if (box) box.remove(); shownDraft = null; return; }
    if (shownDraft === d.id) return;
    shownDraft = d.id;
    if (!box) { box = document.createElement('div'); box.id = 'draftBox'; box.className = 'draft-box'; $('#mapWrap').appendChild(box); }
    box.innerHTML = `<div class="db-h"><b>Review email</b> · ${esc(d.name)} &lt;${esc(d.to)}&gt;${d.ai ? ' <span class="tag">AI draft</span>' : ''}<span class="spacer"></span><span class="muted small">${O.status.queue.left} left</span></div>
      ${d.aiError ? `<div class="note warn small">AI: ${esc(d.aiError)} The template text is shown.</div>` : ''}
      <input id="dbSubj" value="${esc(d.subject)}">
      <textarea id="dbText" rows="10">${esc(d.text)}</textarea>
      <div class="acts"><button id="dbStop">Pause queue</button><button id="dbCard">Open card</button><span class="spacer"></span><button id="dbSkip">Skip</button><button class="primary" id="dbSend">Send</button></div>`;
    const go = async action => {
      box.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try { O.status = await dd.out('decide', { id: d.id, action, subject: box.querySelector('#dbSubj').value, text: box.querySelector('#dbText').value }); renderPill(); renderDraft(); } catch (e) { App.toast(App.cleanErr(e)); box.querySelectorAll('button').forEach(b => { b.disabled = false; }); }
    };
    box.querySelector('#dbSend').onclick = () => go('send');
    box.querySelector('#dbSkip').onclick = () => go('skip');
    box.querySelector('#dbStop').onclick = () => go('stop');
    box.querySelector('#dbCard').onclick = () => { App.renderCard(d.company); App.flyToCompany(d.company, 11); };
    App.flyToCompany(d.company, 9);
  }

  // ------------------------------------------------------------ compose / schedule dialogs
  async function compose({ companyId, replyTo }) {
    await loadTemplates();
    const c = S.byId.get(companyId); if (!c) return;
    const d = $('#miscDlg');
    const st = O.status || await dd.out('status');
    let subject = '', text = '';
    const fill = async tid => { try { const p = await dd.out('preview', { companyId, templateId: tid || null }); subject = p.subject; text = p.text; } catch { subject = ''; text = ''; } };
    await fill('');
    const draw = () => {
      d.innerHTML = `<h2>Email ${esc(c.name)}</h2>
        <div class="row"><label>To<input value="${esc(c.email || '')}" disabled></label><label>Template<select id="cpT"><option value="">${O.templates.length ? 'Automatic' : 'No templates yet'}</option>${O.templates.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></label></div>
        <div class="row"><label>Send from<select id="cpMb"><option value="">My mailbox${st.account ? ' (' + esc(st.account.address) + ')' : ''}</option>${(st.account ? st.account.mailboxes.filter(m => m !== st.account.address) : []).map(m => `<option>${esc(m)}</option>`).join('')}</select></label></div>
        <label class="blk">Subject<input id="cpS" value="${esc(subject)}"></label>
        <label class="blk">Message<textarea id="cpB" rows="12">${esc(text)}</textarea></label>
        ${!st.account ? '<div class="note warn">Connect a mail account in Outreach first.</div>' : ''}
        <div class="err" id="cpErr"></div>
        <div class="acts"><button id="cpCancel">Cancel</button><button id="cpSched">Schedule instead…</button><button class="primary" id="cpSend"${st.account ? '' : ' disabled'}>Send now</button></div>`;
      const q = s => d.querySelector(s);
      q('#cpT').onchange = async e => { await fill(e.target.value); q('#cpS').value = subject; q('#cpB').value = text; };
      q('#cpCancel').onclick = () => d.close();
      q('#cpSched').onclick = () => { d.close(); schedule({ companyId, template: q('#cpT').value }); };
      q('#cpSend').onclick = async () => {
        q('#cpSend').disabled = true; q('#cpSend').textContent = 'Sending…';
        try { await dd.out('sendOne', { companyId, subject: q('#cpS').value, text: q('#cpB').value, mailbox: q('#cpMb').value }); d.close(); App.toast('Sent to ' + c.name); }
        catch (e) { q('#cpErr').textContent = App.cleanErr(e); q('#cpSend').disabled = false; q('#cpSend').textContent = 'Send now'; }
      };
    };
    draw(); d.showModal();
  }
  async function schedule({ companyId, template }) {
    await loadTemplates();
    const c = S.byId.get(companyId); if (!c) return;
    const d = $('#miscDlg');
    const st = O.status || await dd.out('status');
    const def = new Date(Date.now() + 7 * 864e5); def.setHours(10, 0, 0, 0);
    const cur = c.schedule && c.schedule.at ? new Date(c.schedule.at) : def;
    const local = new Date(cur.getTime() - cur.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    d.innerHTML = `<h2>Schedule another outreach · ${esc(c.name)}</h2>
      <div class="row"><label>Date and time<input id="scAt" type="datetime-local" value="${local}"></label></div>
      <div class="row"><label>Template<select id="scT"><option value="">Automatic (by category)</option>${O.templates.map(t => `<option value="${t.id}"${t.id === (template || (c.schedule && c.schedule.template)) ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label></div>
      <div class="row"><label>Send from<select id="scMb"><option value="">My mailbox (sends from this PC)</option>${(st.account ? st.account.mailboxes.filter(m => m !== st.account.address) : []).map(m => `<option>${esc(m)}</option>`).join('')}</select></label></div>
      <div class="row"><label>Note<input id="scNote" value="${esc((c.schedule && c.schedule.note) || '')}"></label></div>
      <div class="note small">It sends from your PC at that time, or as soon as it is next on. A shared mailbox can also be sent from any teammate's PC signed in to it while yours is off.</div>
      <div class="err" id="scErr"></div>
      <div class="acts">${c.schedule && c.schedule.at ? '<button id="scClear">Cancel schedule</button>' : ''}<span class="spacer"></span><button id="scCancel">Close</button><button class="primary" id="scGo">Schedule</button></div>`;
    const q = s => d.querySelector(s);
    q('#scCancel').onclick = () => d.close();
    if (q('#scClear')) q('#scClear').onclick = async () => { await dd.out('schedule', { companyId, at: null }); d.close(); };
    q('#scGo').onclick = async () => {
      try { await dd.out('schedule', { companyId, at: new Date(q('#scAt').value).getTime(), template: q('#scT').value, mailbox: q('#scMb').value, note: q('#scNote').value }); d.close(); App.toast(`Scheduled ${c.name} for ${new Date(q('#scAt').value).toLocaleString()}`); }
      catch (e) { q('#scErr').textContent = App.cleanErr(e); }
    };
    d.showModal();
  }

  // ------------------------------------------------------------ email panel
  function convs() {
    const f = O.filter;
    const allowed = f.follow ? new Set(S.filtered.map(c => c.id)) : null;
    const out = [];
    for (const [cid, list] of M.byCompany) {
      const c = S.byId.get(cid); if (!c) continue;
      if (allowed && !allowed.has(cid)) continue;
      if (f.cat && c.category !== f.cat) continue;
      if (f.user && !list.some(m => m.sentBy === f.user)) continue;
      const unread = list.filter(m => m.dir === 'in' && !m.readBy).length;
      if (f.status === 'unread' && !unread) continue;
      if (f.status === 'replied' && !list.some(m => m.dir === 'in')) continue;
      if (['emailed', 'potential', 'notinterested'].includes(f.status) && c.status !== f.status) continue;
      if (f.status === 'scheduled' && !(c.schedule && c.schedule.at)) continue;
      if (f.q && !(c._hay.includes(f.q) || list.some(m => (m.subject || '').toLowerCase().includes(f.q) || (m.preview || '').toLowerCase().includes(f.q)))) continue;
      out.push({ c, list, unread, last: list[0] });
    }
    return out.sort((a, b) => (b.unread > 0) - (a.unread > 0) || (b.last.at || 0) - (a.last.at || 0));
  }
  function renderEmails() {
    const el = $('#p-emails'); if (el.hidden) return;
    if (O.view) return renderThread();
    const f = O.filter;
    const list = convs();
    const users = [...new Set(M.list.map(m => m.sentBy).filter(Boolean))].sort();
    el.innerHTML = `<div class="em-bar">
        <select id="emSt">${[['all', 'All'], ['unread', 'Unread replies'], ['replied', 'With replies'], ['emailed', 'Emailed'], ['potential', 'Potential sale'], ['notinterested', 'Not interested'], ['scheduled', 'Scheduled']].map(([k, l]) => `<option value="${k}"${f.status === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <select id="emCat"><option value="">All categories</option>${S.categories.map(c => `<option value="${c.id}"${f.cat === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
        <select id="emUser"><option value="">Everyone</option>${users.map(u => `<option${f.user === u ? ' selected' : ''}>${esc(u)}</option>`).join('')}</select>
      </div>
      <div class="em-bar"><input id="emQ" type="search" placeholder="Search emails…" value="${esc(f.q)}"><label class="chk small"><input type="checkbox" id="emFollow"${f.follow ? ' checked' : ''}> follow map search</label><button id="emOut" title="Outreach settings">📨</button></div>
      <div class="em-sum muted small">${list.length} conversations · ${M.unread.length} unread repl${M.unread.length === 1 ? 'y' : 'ies'}</div>
      <div class="em-list">${list.slice(0, 400).map(({ c, list: ms, unread, last }) => `<div class="em-row${unread ? ' unread' : ''}" data-c="${c.id}">
          <div class="em-top"><i class="sdot" style="background:${App.statusColor(c.status)}"></i><b>${esc(c.name)}</b>${unread ? `<span class="badge red">${unread}</span>` : ''}${c.schedule && c.schedule.at ? '<span title="Scheduled">🕒</span>' : ''}<span class="spacer"></span><span class="muted small">${esc(App.fmtTime(last.at))}</span></div>
          <div class="em-sub">${last.dir === 'in' ? '↩' : '→'} ${esc(last.subject || '')}</div>
          <div class="em-pre muted small">${esc((last.preview || '').slice(0, 110))}</div>
          <div class="em-meta small muted">${esc(c.city || '')}${c._country ? ', ' + esc(c._country) : ''} · ${ms.length} email${ms.length === 1 ? '' : 's'}${last.dir === 'in' ? (last.readBy ? ` · read by ${esc(last.readBy)}` : ' · <b class="warn-t">unread</b>') : ` · by ${esc(last.sentBy || '')}`}</div>
        </div>`).join('') || '<p class="muted small" style="padding:10px">No emails here yet. Start a queue in Outreach, or email a company from its card.</p>'}</div>`;
    const q = s => el.querySelector(s);
    q('#emSt').onchange = e => { f.status = e.target.value; renderEmails(); };
    q('#emCat').onchange = e => { f.cat = e.target.value; renderEmails(); };
    q('#emUser').onchange = e => { f.user = e.target.value; renderEmails(); };
    q('#emFollow').onchange = e => { f.follow = e.target.checked; renderEmails(); };
    q('#emOut').onclick = () => openOutreach();
    q('#emQ').addEventListener('input', e => { f.q = e.target.value.trim().toLowerCase(); clearTimeout(O.emT); O.emT = setTimeout(() => { renderEmails(); const n = $('#emQ'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250); });
    el.querySelectorAll('[data-c]').forEach(r => r.onclick = () => openThread(r.dataset.c));
  }
  async function openThread(companyId, msgId) {
    O.view = { companyId, msgId, full: new Map(), reply: null };
    App.showPane('emails');
    await renderThread();
    const c = S.byId.get(companyId); if (c && c.lat != null) App.flyToCompany(companyId, 12);
  }
  async function renderThread() {
    const el = $('#p-emails'); const v = O.view;
    const c = S.byId.get(v.companyId);
    if (!c) { O.view = null; return renderEmails(); }
    const list = (M.byCompany.get(v.companyId) || []).slice().reverse();
    for (const m of list) if (!v.full.has(m.id)) v.full.set(m.id, await dd.message(m.id));
    // Opening a conversation marks its replies read for the whole team.
    for (const m of list) if (m.dir === 'in' && !m.readBy) dd.out('read', m.id).catch(() => {});
    const lastIn = [...list].reverse().find(m => m.dir === 'in');
    el.innerHTML = `<div class="em-bar"><button id="thBack">‹ All</button><b class="grow">${esc(c.name)}</b><button id="thCard">Card</button></div>
      <div class="th-acts">
        <button id="thPot" class="${c.status === 'potential' ? 'on' : ''}">★ Potential sale</button>
        <button id="thNot" class="${c.status === 'notinterested' ? 'on' : ''}">✕ Not interested</button>
        <button id="thSched">🕒 Schedule another…</button>
        ${O.status && O.status.account && O.status.account.kind === 'test' && !c.dnc ? '<button id="thFake" title="Test mailbox only">Test: simulate a reply</button>' : ''}
      </div>
      ${c.schedule && c.schedule.at ? `<div class="note small">🕒 Next outreach ${esc(new Date(c.schedule.at).toLocaleString())} by ${esc(c.schedule.by)}</div>` : ''}
      ${c.dnc ? '<div class="note warn small">Do not contact: sending is blocked for this company.</div>' : ''}
      <div class="th-list">${list.map(m => { const full = v.full.get(m.id) || {}; return `<div class="th-m ${m.dir}">
          <div class="th-h"><b>${m.dir === 'in' ? esc(m.fromName || m.from) : esc(m.sentBy || 'Us')}</b><span class="muted small">${m.dir === 'in' ? esc(m.from) : '→ ' + esc(m.to)}${m.mailbox ? ' via ' + esc(m.mailbox) : ''}</span><span class="spacer"></span><span class="muted small">${esc(new Date(m.at).toLocaleString())}</span></div>
          <div class="th-s">${esc(m.subject || '')}</div>
          <div class="th-b">${esc(full.text || m.preview || '').replace(/\n/g, '<br>')}</div>
          <div class="th-r small muted">${m.dir === 'in' ? (m.readBy ? `✓ Read by ${esc(m.readBy)} · ${esc(App.fmtTime(m.readAt))}` : 'Unread') : (m.kind === 'scheduled' ? 'Scheduled send' : m.kind === 'reply' ? 'Reply' : m.kind === 'manual' ? 'Sent from the card' : 'Outreach queue')}</div>
        </div>`; }).join('')}</div>
      <div class="th-reply">
        <textarea id="thText" rows="5" placeholder="${lastIn ? 'Reply to ' + esc(lastIn.fromName || lastIn.from) + '…' : 'Write a follow-up…'}"${c.dnc ? ' disabled' : ''}></textarea>
        <div class="acts"><span class="muted small">${O.status && O.status.account ? 'Sends from ' + esc(O.status.account.address) + ' in the same thread' : 'Connect a mail account to reply'}</span><span class="spacer"></span><button class="primary" id="thSend"${!O.status || !O.status.account || c.dnc ? ' disabled' : ''}>Send reply</button></div>
      </div>`;
    const q = s => el.querySelector(s);
    q('#thBack').onclick = () => { O.view = null; renderEmails(); };
    q('#thCard').onclick = () => App.renderCard(c.id);
    q('#thPot').onclick = () => dd.out('outcome', { id: c.id, outcome: c.status === 'potential' ? 'read' : 'potential' });
    q('#thNot').onclick = () => dd.out('outcome', { id: c.id, outcome: c.status === 'notinterested' ? 'read' : 'notinterested' });
    q('#thSched').onclick = () => schedule({ companyId: c.id });
    if (q('#thFake')) q('#thFake').onclick = async () => { try { await dd.out('testReply', { id: c.id }); } catch (e) { App.toast(App.cleanErr(e)); } };
    q('#thSend').onclick = async () => {
      const text = q('#thText').value.trim(); if (!text) return;
      const target = lastIn || list[list.length - 1];
      if (!target) return;
      q('#thSend').disabled = true; q('#thSend').textContent = 'Sending…';
      try { await dd.out('reply', { mid: target.id, text }); App.toast('Reply sent'); q('#thText').value = ''; }
      catch (e) { App.toast(App.cleanErr(e)); }
      q('#thSend').disabled = false; q('#thSend').textContent = 'Send reply';
    };
    const th = q('.th-list'); th.scrollTop = th.scrollHeight;
  }

  // ------------------------------------------------------------ leaderboard
  let lbRange = 'week';
  function leaderboard(range = lbRange) {
    const from = range === 'today' ? new Date().setHours(0, 0, 0, 0) : range === 'week' ? (() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return +d; })() : 0;
    const by = new Map();
    const row = u => { if (!by.has(u)) by.set(u, { user: u, sent: 0, replies: 0, potential: 0, contacted: new Set(), replied: new Set() }); return by.get(u); };
    const firstBy = new Map();
    for (const m of [...M.list].reverse()) if (m.dir === 'out' && m.kind !== 'reply' && !firstBy.has(m.company)) firstBy.set(m.company, m.sentBy);
    for (const m of M.list) {
      if ((m.at || 0) < from) continue;
      if (m.dir === 'out' && m.kind !== 'reply' && m.sentBy) { const r = row(m.sentBy); r.sent++; r.contacted.add(m.company); }
      if (m.dir === 'in') { const u = firstBy.get(m.company); if (u) { const r = row(u); r.replies++; r.replied.add(m.company); } }
    }
    for (const c of S.companies) if (c.status === 'potential' && c.statusBy && (c.statusAt || 0) >= from) row(c.statusBy).potential++;
    for (const p of S.online) row(p.name);
    return [...by.values()].map(r => ({ ...r, rate: r.contacted.size ? Math.round(100 * [...r.replied].filter(x => r.contacted.has(x)).length / r.contacted.size) : 0 }))
      .sort((a, b) => b.sent - a.sent || b.replies - a.replies || b.potential - a.potential || a.user.localeCompare(b.user));
  }
  function renderLeaders() {
    const el = $('#p-leaders'); if (el.hidden) return;
    const rows = leaderboard();
    const online = new Set(S.online.map(p => p.name));
    el.innerHTML = `<div class="em-bar">${[['today', 'Today'], ['week', 'This week'], ['all', 'All time']].map(([k, l]) => `<button data-r="${k}" class="${lbRange === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <table class="lb"><thead><tr><th>#</th><th>Who</th><th title="Emails sent">Sent</th><th title="Replies to their emails">Replies</th><th title="Marked as potential sale">Sales</th><th title="Share of contacted companies that replied">Rate</th></tr></thead><tbody>
      ${rows.map((r, i) => `<tr><td>${i === 0 && r.sent ? '🏆' : i + 1}</td><td><span class="dot${online.has(r.user) ? ' on' : ''}"></span>${esc(r.user)}</td><td>${r.sent}</td><td>${r.replies}</td><td>${r.potential}</td><td>${r.rate}%</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No activity yet</td></tr>'}
      </tbody></table>
      <p class="muted small">Replies count for whoever first emailed the company. Updates live from every PC.</p>`;
    el.querySelectorAll('[data-r]').forEach(b => b.onclick = () => { lbRange = b.dataset.r; renderLeaders(); });
  }

  // ------------------------------------------------------------ wiring
  App.on('messages', () => { renderEmails(); renderLeaders(); });
  App.on('filtered', () => { if (O.filter.follow && !O.view) { clearTimeout(O.ft); O.ft = setTimeout(renderEmails, 300); } });
  App.on('data', () => { if (O.view) renderThread(); else renderEmails(); renderLeaders(); });
  App.on('peers', renderLeaders);
  App.on('changed', ents => { if (ents.includes('template')) loadTemplates(); });
  App.on('pane', p => { if (p === 'emails') renderEmails(); if (p === 'leaders') renderLeaders(); });
  App.on('compose', compose);
  App.on('schedule', schedule);
  App.on('open-message', id => { const m = M.byId.get(id); if (m) openThread(m.company, id); });
  App.on('show-emails', cid => openThread(cid));
  App.on('queue', ({ ids }) => { O.queueIds = ids; openOutreach('queue'); });
  dd.on('outreach', st => { O.status = st; renderPill(); renderDraft(); if ($('#outDlg').open && O.tab !== 'templates') drawOutreach(); });

  App.tools.emails = () => { if (App.activePane === 'emails') App.closePane('emails'); else { O.view = null; App.showPane('emails'); } };
  App.tools.leaders = () => App.togglePane('leaders');
  App.tools.outreach = () => openOutreach();
  $('#outPill').onclick = () => openOutreach(O.status && O.status.account ? (O.status.queue.total ? 'queue' : 'account') : 'account');
  App.Mail = {
    init(st) { O.status = st; renderPill(); renderDraft(); loadTemplates(); },
    leaderboard, openThread, openOutreach,
    get status() { return O.status; },
  };
})();
