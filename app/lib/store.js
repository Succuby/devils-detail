// Local SQLite replica. Every change is an operation in an append-only log (ops); the current
// value of each field is the op with the highest HLC timestamp (fields). Every PC holds all of it.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const { HLC } = require('./hlc');

class Store {
  constructor(dir) {
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    this.dir = dir;
    this.db = new Database(path.join(dir, 'devils-detail.db'));
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS ops (
        id TEXT PRIMARY KEY, author TEXT NOT NULL, seq INTEGER NOT NULL, hlc TEXT NOT NULL,
        user TEXT, entity TEXT NOT NULL, eid TEXT NOT NULL, field TEXT NOT NULL, value TEXT);
      CREATE INDEX IF NOT EXISTS ops_author ON ops(author, seq);
      CREATE INDEX IF NOT EXISTS ops_target ON ops(entity, eid, field);
      CREATE TABLE IF NOT EXISTS fields (
        entity TEXT NOT NULL, eid TEXT NOT NULL, field TEXT NOT NULL,
        value TEXT, hlc TEXT NOT NULL, user TEXT,
        PRIMARY KEY (entity, eid, field));
    `);
    this.node = this.meta('node') || this.meta('node', crypto.randomBytes(8).toString('hex'));
    this.seq = Number(this.meta('seq') || 0);
    this.clock = new HLC(this.node);
    const last = this.db.prepare('SELECT MAX(hlc) h FROM ops').get().h;
    if (last) this.clock.receive(last);
    this.user = '';
    this.listeners = new Set();

    this.q = {
      insOp: this.db.prepare('INSERT OR IGNORE INTO ops (id, author, seq, hlc, user, entity, eid, field, value) VALUES (@id, @author, @seq, @hlc, @user, @entity, @eid, @field, @value)'),
      upField: this.db.prepare(`INSERT INTO fields (entity, eid, field, value, hlc, user) VALUES (@entity, @eid, @field, @value, @hlc, @user)
        ON CONFLICT(entity, eid, field) DO UPDATE SET value = excluded.value, hlc = excluded.hlc, user = excluded.user
        WHERE excluded.hlc > fields.hlc`),
      summary: this.db.prepare('SELECT author, MAX(seq) seq, COUNT(*) n FROM ops GROUP BY author'),
      gap: this.db.prepare('SELECT MIN(seq) s FROM ops o WHERE author = ? AND NOT EXISTS (SELECT 1 FROM ops p WHERE p.author = o.author AND p.seq = o.seq + 1)'),
      since: this.db.prepare('SELECT * FROM ops WHERE author = ? AND seq > ? ORDER BY seq'),
      authors: this.db.prepare('SELECT DISTINCT author FROM ops'),
      entity: this.db.prepare('SELECT eid, field, value, hlc, user FROM fields WHERE entity = ?'),
      one: this.db.prepare('SELECT field, value, hlc, user FROM fields WHERE entity = ? AND eid = ?'),
      history: this.db.prepare('SELECT hlc, user, value FROM ops WHERE entity = ? AND eid = ? AND field = ? ORDER BY hlc DESC'),
    };
  }

  meta(k, v) {
    if (v === undefined) { const r = this.db.prepare('SELECT v FROM meta WHERE k = ?').get(k); return r ? r.v : null; }
    this.db.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, String(v));
    return String(v);
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(ops, origin) { for (const fn of this.listeners) { try { fn(ops, origin); } catch (e) { console.error(e); } } }

  // Local changes: a list of [entity, eid, field, value]. One transaction, one change event.
  write(changes) {
    const ops = [];
    const tx = this.db.transaction(() => {
      for (const [entity, eid, field, value] of changes) {
        const op = { id: this.node + ':' + (++this.seq), author: this.node, seq: this.seq, hlc: this.clock.now(),
          user: this.user, entity, eid: String(eid), field, value: JSON.stringify(value === undefined ? null : value) };
        this.q.insOp.run(op);
        this.q.upField.run(op);
        ops.push(op);
      }
      this.meta('seq', this.seq);
    });
    tx();
    if (ops.length) this.emit(ops, 'local');
    return ops;
  }

  // Ops from a peer. Returns those that were new here (to relay onwards).
  apply(ops, origin = 'peer') {
    const fresh = [];
    const tx = this.db.transaction(() => {
      for (const op of ops) {
        if (!op || !op.id || !op.hlc) continue;
        if (this.q.insOp.run(op).changes) { this.q.upField.run(op); this.clock.receive(op.hlc); fresh.push(op); }
      }
    });
    tx();
    if (fresh.length) this.emit(fresh, origin);
    return fresh;
  }

  // Per author, the highest seq up to which this PC has every op (relayed ops can arrive with gaps,
  // so the max alone would hide the missing ones after a dropped connection).
  summary() {
    const s = {};
    for (const r of this.q.summary.all()) {
      if (r.n === r.seq) { s[r.author] = r.seq; continue; }
      const one = this.db.prepare('SELECT 1 FROM ops WHERE author = ? AND seq = 1').get(r.author);
      s[r.author] = one ? this.q.gap.get(r.author).s : 0;
    }
    return s;
  }

  // Ops the other side is missing, per author in sequence order.
  *missing(have) {
    for (const { author } of this.q.authors.all()) yield* this.q.since.iterate(author, have[author] || 0);
  }

  // All live records of an entity as { eid: { field: value, _by: {field: {user, hlc}} } }.
  all(entity, withMeta = false) {
    const out = new Map();
    for (const r of this.q.entity.iterate(entity)) {
      let o = out.get(r.eid);
      if (!o) { o = { id: r.eid }; if (withMeta) o._by = {}; out.set(r.eid, o); }
      o[r.field] = JSON.parse(r.value);
      if (withMeta) o._by[r.field] = { user: r.user, hlc: r.hlc };
    }
    for (const [k, o] of out) if (o._deleted) out.delete(k);
    return out;
  }

  get(entity, eid) {
    const o = { id: eid, _by: {} };
    for (const r of this.q.one.iterate(entity, String(eid))) { o[r.field] = JSON.parse(r.value); o._by[r.field] = { user: r.user, hlc: r.hlc }; }
    return o;
  }

  history(entity, eid, field) {
    return this.q.history.all(entity, String(eid), field).map(r => ({ hlc: r.hlc, user: r.user, value: JSON.parse(r.value) }));
  }

  // Content-addressed file store (Excel sources, later chat attachments).
  putFile(buf) {
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    const p = path.join(this.dir, 'files', hash);
    if (!fs.existsSync(p)) fs.writeFileSync(p, buf);
    return hash;
  }
  hasFile(hash) { return /^[0-9a-f]{64}$/.test(hash) && fs.existsSync(path.join(this.dir, 'files', hash)); }
  readFile(hash) { return this.hasFile(hash) ? fs.readFileSync(path.join(this.dir, 'files', hash)) : null; }
}

module.exports = { Store };
