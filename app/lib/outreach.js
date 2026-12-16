// Outreach engine (runs in the main process of each PC): the mail account, templates, the sending
// queue with "being contacted" locks, reply checking, read receipts, reply actions, schedules and
// the meeting status. Everything shared is written to the store, so it syncs to the team.
const crypto = require('crypto');
const path = require('path');
const { ComMail, GraphMail, TestMail } = require('./mail');
const ai = require('./ai');

const sha = s => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 20);
const DAY = 86400e3;
const LOCK_MS = 15 * 60e3;
const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.de', 'yahoo.fr', 'yahoo.it', 'yahoo.es', 'hotmail.com', 'hotmail.de', 'hotmail.fr', 'hotmail.it', 'outlook.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'aol.com', 'gmx.de', 'gmx.net', 'web.de', 't-online.de', 'orange.fr', 'free.fr', 'libero.it', 'proton.me', 'protonmail.com', 'mail.ru', 'yandex.ru', 'wp.pl', 'o2.pl', 'seznam.cz', 'abv.bg', 'yahoo.ro']);
const DEFAULT_UNSUB = 'If you would rather not hear from us again, reply "unsubscribe" and we will not contact you again.';
const domainOf = e => String(e || '').toLowerCase().split('@')[1] || '';
const webDomain = w => { try { return new URL(/^https?:/i.test(w) ? w : 'https://' + w).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };

// {Company}, {Name|there}, {City}, {x:Field} or {Field} for custom columns, {Sender}.
function merge(text, c, sender) {
  const vals = {
    company: c.name, name: c.contact, contact: c.contact, city: c.city, country: c.country, county: c.county, address: c.address,
    email: c.email, phone: c.phone, website: c.website, type: c.type, category: c._catName, sender: sender.name, senderemail: sender.address,
  };
  return String(text || '').replace(/\{([^{}|]{1,60})(?:\|([^{}]{0,80}))?\}/g, (all, key, def) => {
    const k = key.trim();
    let v = vals[k.toLowerCase().replace(/\s+/g, '')];
    if (v === undefined) v = c['x:' + k.replace(/^x:/i, '')];
    if (v === undefined) { const hit = Object.keys(c).find(f => f.startsWith('x:') && f.slice(2).toLowerCase() === k.toLowerCase()); if (hit) v = c[hit]; }
    return v ? String(v) : (def !== undefined ? def : '');
  });
}

class Outreach {
  constructor({ store, sync, settings, saveSettings, secret, send, log, notify, openBrowser, dataDir, onProfile }) {
    Object.assign(this, { store, sync, settings, saveSettings, secret, emit: send, log, notify, openBrowser, dataDir, onProfile });
    this.mail = null;
    this.account = null;           // { kind, name, address, mailboxes }
    this.error = '';
    this.meeting = null;           // { until, subject }
    this.q = { running: false, draft: null, next: 0, sentToday: 0, note: '' };
    this.warned = new Set();
    this.busy = false;
    store.onChange((ops, origin) => this.onOps(ops, origin));
  }

  get cfg() { if (!this.settings.mail) this.settings.mail = {}; return this.settings.mail; }

  // ------------------------------------------------------------ account
  build(kind, opts = {}) {
    if (kind === 'com') return new ComMail();
    if (kind === 'graph') {
      return new GraphMail({
        clientId: opts.clientId || this.cfg.clientId, tenant: opts.tenant || this.cfg.tenant, shared: !!((opts.shared || this.cfg.shared || []).length),
        openBrowser: this.openBrowser,
        cacheStore: { read: () => this.secret.get('msalCache'), write: s => this.secret.set('msalCache', s) },
      });
    }
    if (kind === 'test') {
      const dir = opts.testDir || this.cfg.testDir || process.env.DD_TESTBOX || path.join(this.dataDir, 'testbox');
      const name = opts.testName || this.cfg.testName || 'Test user';
      const address = String(opts.testAddress || this.cfg.testAddress || 'me@test.local').toLowerCase();
      return new TestMail({ dir, name, address });
    }
    throw new Error('Unknown account type');
  }

  async connect(kind, opts = {}) {
    const m = this.build(kind, opts);
    const who = await m.connect();
    Object.assign(this.cfg, { kind, clientId: opts.clientId || this.cfg.clientId, tenant: opts.tenant || this.cfg.tenant });
    if (kind === 'test') Object.assign(this.cfg, { testDir: m.dir, testName: m.name, testAddress: m.address });
    this.saveSettings();
    this.mail = m;
    this.account = { kind, ...who, mailboxes: [...new Set([...(who.mailboxes || []), ...(this.cfg.shared || [])].map(s => s.toLowerCase()))] };
    this.error = '';
    this.log(`mail connected: ${who.name} <${who.address}> (${kind === 'com' ? 'classic Outlook' : kind === 'graph' ? 'Microsoft 365 / Outlook.com' : 'test mailbox'})`);
    this.onProfile();
    this.push();
    this.startTimers();
    return this.status();
  }

  // Reconnect silently on start (no sign-in window); errors only show in the panel.
  async resume() {
    if (!this.cfg.kind) return;
    try {
      const m = this.build(this.cfg.kind);
      const who = await m.connect(false);
      this.mail = m;
      this.account = { kind: this.cfg.kind, ...who, mailboxes: [...new Set([...(who.mailboxes || []), ...(this.cfg.shared || [])].map(s => s.toLowerCase()))] };
      this.onProfile();
      this.startTimers();
    } catch (e) { this.error = e.message; this.log('mail not connected: ' + e.message); }
    this.push();
  }

  async disconnect() {
    try { if (this.mail && this.mail.signOut) await this.mail.signOut(); } catch { /* already gone */ }
    if (this.cfg.kind === 'graph') this.secret.set('msalCache', null);
    this.pause('signed out');
    this.mail = null; this.account = null; delete this.cfg.kind; this.saveSettings();
    this.stopTimers(); this.meeting = null; this.onProfile(); this.push();
  }

  setConfig(patch) {
    const c = this.cfg;
    if ('dailyCap' in patch) c.dailyCap = Math.max(1, Math.min(5000, Number(patch.dailyCap) || 250));
    if ('gapMin' in patch) c.gapMin = Math.max(5, Math.min(3600, Number(patch.gapMin) || 30));
    if ('gapMax' in patch) c.gapMax = Math.max(c.gapMin || 30, Math.min(7200, Number(patch.gapMax) || 90));
    if ('shared' in patch) c.shared = String(patch.shared || '').split(/[\s,;]+/).map(s => s.trim().toLowerCase()).filter(s => /@/.test(s));
    if ('clientId' in patch) c.clientId = String(patch.clientId || '').trim();
    if ('tenant' in patch) c.tenant = String(patch.tenant || '').trim() || 'common';
    if ('autoResume' in patch) c.autoResume = !!patch.autoResume;
    if ('aiModel' in patch) c.aiModel = String(patch.aiModel || '').trim();
    if ('aiKey' in patch) this.secret.set('aiKey', patch.aiKey ? String(patch.aiKey).trim() : null);
    this.saveSettings();
    if (this.account) this.account.mailboxes = [...new Set([...(this.account.mailboxes || []), ...(c.shared || [])])];
    this.push();
    return this.status();
  }

  status() {
    const c = this.cfg;
    return {
      account: this.account, error: this.error, kind: c.kind || null,
      config: { clientId: c.clientId || '', tenant: c.tenant || 'common', dailyCap: c.dailyCap || 250, gapMin: c.gapMin || 30, gapMax: c.gapMax || 90, shared: (c.shared || []).join(', '), autoResume: c.autoResume !== false, aiModel: c.aiModel || ai.MODEL, aiKey: !!this.secret.get('aiKey') },
      queue: { running: this.q.running, draft: this.q.draft, next: this.q.next, note: this.q.note, left: this.queueLeft(), sentToday: this.sentToday(), template: (this.settings.queue || {}).template, review: !!(this.settings.queue || {}).review, ai: !!(this.settings.queue || {}).ai, total: ((this.settings.queue || {}).ids || []).length },
      meeting: this.meeting,
    };
  }
  push() { this.emit('outreach', this.status()); }

  // ------------------------------------------------------------ helpers over the store
  company(id) {
    const c = this.store.get('company', id);
    if (!c.category) return null;
    const cat = this.store.get('category', c.category);
    c._catName = cat.name || '';
    return c;
  }
  sentToday() {
    const from = new Date(); from.setHours(0, 0, 0, 0);
    let n = 0;
    for (const m of this.store.all('msg').values()) if (m.dir === 'out' && m.node === this.store.node && m.at >= +from) n++;
    return n;
  }
  lockedByOther(c) { return c.lock && c.lock.node !== this.store.node && Date.now() - (c.lock.at || 0) < LOCK_MS; }
  template(id) {
    const t = this.store.get('template', id);
    return t.name && !t._deleted ? t : null;
  }
  // Template for a company: the chosen one, or the first that fits its category.
  pickTemplate(c, id) {
    if (id) { const t = this.template(id); if (t) return t; }
    const all = [...this.store.all('template').values()];
    return all.find(t => t.category === c.category) || all.find(t => !t.category) || null;
  }
  compose(c, t) {
    const sender = this.account || { name: '', address: '' };
    const unsub = (t.unsubscribe || DEFAULT_UNSUB).trim();
    let text = merge(t.body, c, sender).trim();
    if (unsub && !text.includes(unsub)) text += '\n\n' + unsub;
    return { subject: merge(t.subject, c, sender).trim() || 'Hello', text, unsubscribe: unsub };
  }
  preview({ companyId, templateId }) {
    const c = this.company(companyId); if (!c) throw new Error('Company not found');
    const t = this.pickTemplate(c, templateId); if (!t) throw new Error('No template yet: add one in Templates.');
    return { to: c.email || '', ...this.compose(c, t) };
  }

  // ------------------------------------------------------------ the queue
  queueLeft() {
    const q = this.settings.queue; if (!q || !q.ids) return 0;
    return q.ids.length - (q.pos || 0);
  }
  eligible(c, { scheduled } = {}) {
    if (!c || c._deleted) return 'deleted';
    if (!c.email) return 'no email';
    if (c.dnc) return 'do not contact';
    if (c.status === 'notinterested') return 'not interested';
    if (!scheduled && (c.status || 'new') !== 'new') return 'already contacted';
    if (this.lockedByOther(c)) return 'being contacted by ' + c.lock.user;
    return '';
  }
  start({ ids, template, review, ai: useAi, aiInstructions, mailbox }) {
    if (!this.mail) throw new Error('Connect a mail account first (Outreach settings).');
    if (!Array.isArray(ids) || !ids.length) throw new Error('No companies selected.');
    if (template && !this.template(template)) throw new Error('Template not found.');
    if (!template && !this.store.all('template').size) throw new Error('Add a template first.');
    this.settings.queue = { ids: ids.slice(0, 20000), pos: 0, template: template || null, review: !!(review || useAi), ai: !!useAi, aiInstructions: String(aiInstructions || '').slice(0, 1000), mailbox: mailbox || '' };
    this.saveSettings();
    this.q.running = true; this.q.note = ''; this.q.draft = null;
    this.log(`outreach queue started: ${ids.length} companies${useAi ? ', AI drafts' : ''}${review || useAi ? ', review each email' : ''}`);
    this.tick(0);
    this.push();
    return this.status();
  }
  resumeQueue() { if (!this.mail) throw new Error('Connect a mail account first.'); if (!this.queueLeft()) throw new Error('The queue is empty.'); this.q.running = true; this.q.note = ''; this.tick(0); this.push(); return this.status(); }
  pause(note = 'paused') {
    if (this.q.timer) clearTimeout(this.q.timer);
    this.q.running = false; this.q.note = note; this.q.next = 0;
    if (this.q.draft) { this.unlock(this.q.draft.company); this.q.draft = null; }
    this.push(); return this.status();
  }
  clearQueue() { this.pause(''); delete this.settings.queue; this.saveSettings(); this.push(); return this.status(); }
  tick(ms) {
    if (this.q.timer) clearTimeout(this.q.timer);
    this.q.next = ms ? Date.now() + ms : 0;
    this.q.timer = setTimeout(() => this.step().catch(e => { this.log('queue error: ' + e.message); this.pause('stopped: ' + e.message); }), ms);
    this.push();
  }
  gap() {
    if (process.env.DD_GAP_MS) { const [a, b] = process.env.DD_GAP_MS.split(',').map(Number); return a + Math.random() * ((b || a) - a); }
    const a = (this.cfg.gapMin || 30) * 1000, b = Math.max(a, (this.cfg.gapMax || 90) * 1000);
    return a + Math.random() * (b - a);
  }
  async lock(c) {
    this.store.write([['company', c.id, 'lock', { node: this.store.node, user: this.store.user, at: Date.now() }]]);
    // Give a peer's competing lock a moment to arrive; last-writer-wins decides who keeps it.
    await new Promise(r => setTimeout(r, process.env.DD_LOCK_WAIT ? +process.env.DD_LOCK_WAIT : 1500));
    const now = this.store.get('company', c.id);
    return now.lock && now.lock.node === this.store.node;
  }
  unlock(id) { const c = this.store.get('company', id); if (c.lock && c.lock.node === this.store.node) this.store.write([['company', id, 'lock', null]]); }

  async step() {
    const q = this.settings.queue;
    if (!this.q.running || !q) return;
    if (this.meeting && this.cfg.pauseQueueInMeetings) { this.tick(60e3); return; }
    const cap = this.cfg.dailyCap || 250;
    if (this.sentToday() >= cap) { this.pause(`daily limit reached (${cap}); resumes tomorrow when you press Start`); return; }
    while ((q.pos || 0) < q.ids.length) {
      const id = q.ids[q.pos]; q.pos = (q.pos || 0) + 1;
      const c = this.company(id);
      const why = this.eligible(c);
      if (why) continue;
      if (!(await this.lock(c))) { this.log(`skipped ${c.name}: a teammate is contacting it`); continue; }
      const t = this.pickTemplate(c, q.template);
      if (!t) { this.unlock(id); this.pause('no template fits ' + (c._catName || 'this category')); return; }
      let draft = this.compose(c, t), aiErr = '';
      if (q.ai) {
        try { const r = await ai.personalise({ apiKey: this.secret.get('aiKey'), model: this.cfg.aiModel, draft, company: this.factsOf(c), instructions: q.aiInstructions }); draft = { ...draft, subject: r.subject, text: r.text }; }
        catch (e) { aiErr = e.message; }
      }
      this.saveSettings();
      if (q.review) {
        this.q.draft = { id: sha(id + Date.now()), company: id, name: c.name, to: c.email, subject: draft.subject, text: draft.text, template: t.id, ai: q.ai && !aiErr, aiError: aiErr, mailbox: q.mailbox || '' };
        this.push();
        return; // waits for decide()
      }
      await this.deliver(c, { to: c.email, subject: draft.subject, text: draft.text, template: t.id, mailbox: q.mailbox });
      this.tick(this.gap());
      return;
    }
    this.q.running = false; this.q.note = 'queue finished'; this.log('outreach queue finished');
    this.push();
  }

  async decide({ id, action, subject, text }) {
    const d = this.q.draft;
    if (!d || d.id !== id) throw new Error('That draft is no longer waiting.');
    this.q.draft = null;
    if (action === 'send') {
      const c = this.company(d.company);
      const why = this.eligible(c);
      if (why && !why.startsWith('being contacted by ' + this.store.user)) { this.unlock(d.company); this.log(`not sent to ${d.name}: ${why}`); this.tick(0); return this.status(); }
      await this.deliver(c, { to: d.to, subject: String(subject || d.subject), text: String(text || d.text), template: d.template, mailbox: d.mailbox });
      if (this.q.running) this.tick(this.gap());
    } else {
      this.unlock(d.company);
      if (action === 'stop') this.pause('paused'); else if (this.q.running) this.tick(0);
    }
    this.push();
    return this.status();
  }

  factsOf(c) {
    const o = { company: c.name, contact: c.contact, businessType: c.type, city: c.city, county: c.county, country: c.country, website: c.website, category: c._catName };
    for (const [k, v] of Object.entries(c)) if (k.startsWith('x:') && !/note|email/i.test(k)) o[k.slice(2)] = v;
    return o;
  }

  // Sends one email and records it (pin turns green for everyone).
  async deliver(c, { to, subject, text, template, mailbox, kind = 'outreach' }) {
    if (!this.mail) throw new Error('No mail account connected.');
    let r;
    try { r = await this.mail.send({ to, subject, text, mailbox }); }
    catch (e) { this.unlock(c.id); throw new Error(`sending to ${c.name} failed: ${e.message}`); }
    const mid = 'm' + sha(r.imid);
    const changes = [
      ['msg', mid, 'company', c.id], ['msg', mid, 'dir', 'out'], ['msg', mid, 'kind', kind], ['msg', mid, 'to', to], ['msg', mid, 'from', mailbox || this.account.address],
      ['msg', mid, 'subject', subject], ['msg', mid, 'text', text], ['msg', mid, 'at', r.at], ['msg', mid, 'convId', r.convId || ''], ['msg', mid, 'imid', r.imid],
      ['msg', mid, 'sentBy', this.store.user], ['msg', mid, 'node', this.store.node], ['msg', mid, 'template', template || null], ['msg', mid, 'mailbox', mailbox || ''],
      ['company', c.id, 'lastSentAt', r.at], ['company', c.id, 'lastSentBy', this.store.user], ['company', c.id, 'lock', null],
    ];
    if ((c.status || 'new') === 'new') changes.push(['company', c.id, 'status', 'emailed']);
    this.store.write(changes);
    this.log(`emailed ${c.name} <${to}>`);
    return mid;
  }

  // ------------------------------------------------------------ replies
  startTimers() {
    this.stopTimers();
    const poll = Number(process.env.DD_POLL_MS) || 3 * 60e3;
    this.pollTimer = setInterval(() => this.checkReplies().catch(() => {}), poll);
    setTimeout(() => this.checkReplies().catch(() => {}), 4000);
    this.meetTimer = setInterval(() => this.checkMeeting().catch(() => {}), Number(process.env.DD_MEET_MS) || 60e3);
    setTimeout(() => this.checkMeeting().catch(() => {}), 2500);
    this.schedTimer = setInterval(() => this.runSchedules().catch(e => this.log('schedule: ' + e.message)), 30e3);
  }
  stopTimers() { clearInterval(this.pollTimer); clearInterval(this.meetTimer); clearInterval(this.schedTimer); }

  async checkReplies() {
    if (!this.mail || this.busy) return { found: 0 };
    this.busy = true;
    try {
      const since = (this.cfg.lastCheck || Date.now() - 30 * DAY) - 15 * 60e3;
      const startedAt = Date.now();
      const items = await this.mail.inbox({ since, mailboxes: (this.account.mailboxes || []).filter(m => m !== this.account.address) });
      const found = this.ingest(items);
      this.cfg.lastCheck = startedAt; this.saveSettings();
      if (this.error) { this.error = ''; this.push(); }
      return { found };
    } catch (e) { this.error = e.message; this.push(); throw e; } finally { this.busy = false; }
  }

  // Matches inbox messages to companies: thread first, then sender address, then the domain of a
  // company we wrote to. Anything that matches nothing stays private on this PC.
  ingest(items) {
    const msgs = [...this.store.all('msg').values()];
    const byConv = new Map(), contacted = new Set();
    for (const m of msgs) if (m.dir === 'out') { if (m.convId) byConv.set(m.convId, m.company); contacted.add(m.company); }
    const byEmail = new Map(), byDomain = new Map();
    for (const c of this.store.all('company').values()) {
      if (c.email) { const prev = byEmail.get(c.email); if (!prev || contacted.has(c.id)) byEmail.set(c.email, c.id); }
      if (contacted.has(c.id)) for (const d of [domainOf(c.email), webDomain(c.website)]) if (d && !FREE_MAIL.has(d)) byDomain.set(d, c.id);
    }
    const mine = new Set([this.account.address, ...(this.account.mailboxes || [])]);
    let n = 0;
    for (const it of items) {
      const from = String(it.from || '').toLowerCase();
      if (!from || mine.has(from)) continue;
      const mid = 'm' + sha(it.imid || from + '|' + it.at + '|' + it.subject);
      if (this.store.get('msg', mid).company) continue;
      const cid = (it.convId && byConv.get(it.convId)) || byEmail.get(from) || byDomain.get(domainOf(from));
      if (!cid) continue;
      const c = this.company(cid); if (!c) continue;
      const unsub = /^\s*(unsubscribe|remove me|stop)\b/i.test(String(it.text || '').slice(0, 200)) || /\bunsubscribe\b/i.test(it.subject || '');
      const changes = [
        ['msg', mid, 'company', cid], ['msg', mid, 'dir', 'in'], ['msg', mid, 'from', from], ['msg', mid, 'fromName', it.fromName || ''], ['msg', mid, 'to', it.to || ''],
        ['msg', mid, 'subject', it.subject || ''], ['msg', mid, 'text', String(it.text || '').slice(0, 20000)], ['msg', mid, 'at', it.at], ['msg', mid, 'convId', it.convId || ''],
        ['msg', mid, 'imid', it.imid || ''], ['msg', mid, 'mailbox', it.mailbox || ''], ['msg', mid, 'foundBy', this.store.user],
        ['company', cid, 'lastReplyAt', it.at], ['company', cid, 'status', 'replied'],
      ];
      if (!['replied', 'read'].includes(c.status)) changes.push(['company', cid, 'prevStatus', c.status || 'emailed']);
      if (unsub) changes.push(['company', cid, 'dnc', true]);
      this.store.write(changes);
      n++;
      this.log(`reply from ${c.name}${unsub ? ' (asked to unsubscribe: marked do-not-contact)' : ''}`);
      this.notify('Reply from ' + (c.name || from), String(it.subject || '') + (it.text ? ' · ' + String(it.text).replace(/\s+/g, ' ').slice(0, 120) : ''), { company: cid, msg: mid });
    }
    return n;
  }

  // Opening a reply marks it read for everyone.
  markRead(mid) {
    const m = this.store.get('msg', mid);
    if (!m.company || m.dir !== 'in' || m.readBy) return false;
    const changes = [['msg', mid, 'readBy', this.store.user], ['msg', mid, 'readAt', Date.now()]];
    const unreadLeft = [...this.store.all('msg').values()].some(x => x.company === m.company && x.dir === 'in' && !x.readBy && x.id !== mid);
    const c = this.store.get('company', m.company);
    if (!unreadLeft && c.status === 'replied') changes.push(['company', m.company, 'status', ['potential', 'notinterested'].includes(c.prevStatus) ? c.prevStatus : 'read']);
    this.store.write(changes);
    return true;
  }

  setOutcome(cid, outcome) {
    if (!['potential', 'notinterested', 'read', 'emailed', 'new'].includes(outcome)) throw new Error('bad outcome');
    const ch = [['company', cid, 'status', outcome], ['company', cid, 'prevStatus', outcome]];
    if (outcome === 'notinterested') ch.push(['company', cid, 'schedule', null]);
    this.store.write(ch);
    return true;
  }

  async reply({ mid, text, subject }) {
    if (!this.mail) throw new Error('Connect a mail account first.');
    const m = this.store.get('msg', mid);
    const c = this.company(m.company); if (!c) throw new Error('Company not found');
    if (c.dnc) throw new Error(`${c.name} is marked do-not-contact.`);
    const to = m.dir === 'in' ? m.from : m.to;
    const subj = subject || (/^re:/i.test(m.subject || '') ? m.subject : 'RE: ' + (m.subject || ''));
    const r = await this.mail.reply({ imid: m.imid, to, subject: subj, text, mailbox: m.mailbox || '' });
    const nid = 'm' + sha(r.imid);
    this.store.write([
      ['msg', nid, 'company', c.id], ['msg', nid, 'dir', 'out'], ['msg', nid, 'kind', 'reply'], ['msg', nid, 'to', to], ['msg', nid, 'from', m.mailbox || this.account.address],
      ['msg', nid, 'subject', subj], ['msg', nid, 'text', text], ['msg', nid, 'at', r.at], ['msg', nid, 'convId', r.convId || m.convId || ''], ['msg', nid, 'imid', r.imid],
      ['msg', nid, 'sentBy', this.store.user], ['msg', nid, 'node', this.store.node], ['msg', nid, 'replyTo', mid], ['msg', nid, 'mailbox', m.mailbox || ''],
      ['company', c.id, 'lastSentAt', r.at], ['company', c.id, 'lastSentBy', this.store.user],
    ]);
    if (m.dir === 'in') this.markRead(mid);
    this.log(`replied to ${c.name}`);
    return nid;
  }

  // One-off email to one company (from its card), through the same lock.
  async sendOne({ companyId, subject, text, mailbox }) {
    if (!this.mail) throw new Error('Connect a mail account first.');
    const c = this.company(companyId);
    const why = this.eligible(c, { scheduled: true });
    if (why) throw new Error(`Not sent: ${why}.`);
    if (!(await this.lock(c))) throw new Error('A teammate is contacting this company right now.');
    return this.deliver(c, { to: c.email, subject, text, mailbox, kind: 'manual' });
  }

  // ------------------------------------------------------------ schedules
  schedule({ companyId, at, template, mailbox, note }) {
    if (!at) { this.store.write([['company', companyId, 'schedule', null]]); return true; }
    const t = Date.parse(at) || Number(at);
    if (!t) throw new Error('Pick a date and time.');
    this.store.write([['company', companyId, 'schedule', { at: t, template: template || null, mailbox: mailbox || '', by: this.store.user, node: this.store.node, note: String(note || '').slice(0, 300) }]]);
    return true;
  }
  async runSchedules() {
    if (!this.mail) return;
    const online = new Set(this.sync.online.map(p => p.node));
    const mine = new Set(this.account.mailboxes || []);
    for (const c0 of this.store.all('company').values()) {
      const s = c0.schedule;
      if (!s || !s.at || s.at > Date.now()) continue;
      const mineToSend = s.node === this.store.node || (s.mailbox && mine.has(s.mailbox) && !online.has(s.node));
      if (!mineToSend) continue;
      const c = this.company(c0.id);
      const why = this.eligible(c, { scheduled: true });
      if (why) { if (!why.startsWith('being contacted')) { this.store.write([['company', c.id, 'schedule', null]]); this.log(`scheduled email to ${c.name} cancelled: ${why}`); } continue; }
      if (this.sentToday() >= (this.cfg.dailyCap || 250)) return;
      if (!(await this.lock(c))) continue;
      const t = this.pickTemplate(c, s.template);
      if (!t) { this.unlock(c.id); continue; }
      const d = this.compose(c, t);
      await this.deliver(c, { to: c.email, subject: d.subject, text: d.text, template: t.id, mailbox: s.mailbox, kind: 'scheduled' });
      this.store.write([['company', c.id, 'schedule', null]]);
    }
  }

  // ------------------------------------------------------------ meeting status
  async checkMeeting() {
    if (!this.mail) return;
    let m = null;
    try { m = await this.mail.meeting(); } catch (e) { return; }
    const before = this.meeting ? this.meeting.until : 0;
    this.meeting = m && m.until > Date.now() ? m : null;
    if ((this.meeting ? this.meeting.until : 0) !== before) { this.onProfile(); this.push(); this.emit('meeting', this.meeting); }
  }

  // ------------------------------------------------------------ team checks
  onOps(ops, origin) {
    if (origin === 'local') return;
    const touched = new Set(ops.filter(o => o.entity === 'msg' && o.field === 'dir' && o.value === '"out"').map(o => o.eid));
    if (!touched.size) return;
    const msgs = [...this.store.all('msg').values()];
    for (const mid of touched) {
      const m = msgs.find(x => x.id === mid); if (!m || this.warned.has(m.company)) continue;
      // Only two first-touch queue emails count; follow-ups, replies and schedules are deliberate.
      if (m.kind !== 'outreach' || m.node === this.store.node) continue;
      const mineRecent = msgs.find(x => x.company === m.company && x.dir === 'out' && x.node === this.store.node && x.kind === 'outreach' && Math.abs((x.at || 0) - (m.at || 0)) < DAY);
      if (mineRecent) {
        this.warned.add(m.company);
        const c = this.store.get('company', m.company);
        this.log(`warning: ${c.name} was emailed by both you and ${m.sentBy} (the PCs were not connected at the time)`);
        this.notify('Double contact', `${c.name} was also emailed by ${m.sentBy} while your PCs were not connected.`, { company: m.company });
      }
    }
  }

  // ------------------------------------------------------------ test mailbox helpers
  testReply(companyId, text) {
    if (!this.mail || this.mail.kind !== 'test') throw new Error('Only for the test mailbox.');
    const c = this.company(companyId); if (!c) throw new Error('Company not found');
    const out = [...this.store.all('msg').values()].filter(m => m.company === companyId && m.dir === 'out').sort((a, b) => b.at - a.at)[0];
    if (!out) throw new Error('Nothing was sent to this company yet.');
    this.mail.simulateReply({ to: out.from, from: c.email, fromName: c.contact || c.name, subject: out.subject, text: text || `Hello,\n\nThanks for your email. We are interested, please call us.\n\n${c.contact || c.name}`, convId: out.convId });
    return this.checkReplies();
  }
  testMeeting(minutes) {
    if (!this.mail || this.mail.kind !== 'test') throw new Error('Only for the test mailbox.');
    this.mail.setMeeting(minutes); return this.checkMeeting();
  }
}

module.exports = { Outreach, merge, DEFAULT_UNSUB };
