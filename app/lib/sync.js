// Peer-to-peer team sync over Hyperswarm. No server: peers find each other on the DHT by a topic
// derived from the team key, connect outbound (UDP hole-punching), prove they hold the key, then
// swap the ops each side is missing and stream new ones live. Messages are newline-delimited JSON.
const crypto = require('crypto');
const Hyperswarm = require('hyperswarm');

const PROTO = 'dd/1';
const CHUNK = 2000;          // ops per message
const HEARTBEAT_MS = 5000;
const MAX_FILE = 25 * 1024 * 1024;

function newTeamKey() { return 'dd-' + crypto.randomBytes(24).toString('base64url'); }
function validKey(k) { return /^dd-[A-Za-z0-9_-]{32}$/.test(String(k || '').trim()); }
const hmac = (key, ...parts) => crypto.createHmac('sha256', key).update(parts.join('|')).digest('hex');

class Sync {
  constructor(store, { getProfile, onPeers = () => {}, onLog = () => {}, onSignal = () => {} }) {
    this.store = store;
    this.onSignal = onSignal;      // short-lived messages that are not stored (typing indicator)
    this.getProfile = getProfile; // () => { name, status }
    this.onPeers = onPeers;
    this.onLog = onLog;
    this.peers = new Map();       // node -> { conn, profile, seen }
    this.swarm = null;
    this.key = null;
    this.fileWaiters = new Map();
    store.onChange((ops, origin) => this.broadcast(ops, origin));
  }

  get online() {
    const list = [{ node: this.store.node, ...this.getProfile(), me: true }];
    for (const [node, p] of this.peers) if (p.ready) list.push({ node, ...p.profile });
    return list;
  }

  async join(teamKey) {
    await this.leave();
    if (!validKey(teamKey)) throw new Error('Not a valid team key');
    this.key = teamKey.trim();
    const topic = crypto.createHash('sha256').update('devils-detail topic|' + this.key).digest();
    this.swarm = new Hyperswarm();
    this.swarm.on('connection', (conn, info) => this.handle(conn, info));
    this.swarm.on('error', e => this.onLog('swarm error: ' + e.message));
    const disc = this.swarm.join(topic, { server: true, client: true });
    this.onLog('joining team…');
    disc.flushed().then(() => this.onLog('announced on the network')).catch(() => {});
    this.timer = setInterval(() => this.heartbeat(), HEARTBEAT_MS);
  }

  async leave() {
    clearInterval(this.timer);
    for (const p of this.peers.values()) try { p.conn.destroy(); } catch { /* gone */ }
    this.peers.clear();
    if (this.swarm) { const s = this.swarm; this.swarm = null; await s.destroy().catch(() => {}); }
    this.onPeers(this.online);
  }

  handle(conn, info) {
    const st = { conn, nonce: crypto.randomBytes(16).toString('hex'), node: null, ready: false, buf: '', profile: {}, seen: Date.now() };
    conn.on('data', d => this.onData(st, d));
    conn.on('error', () => {});
    conn.on('close', () => {
      if (st.node && this.peers.get(st.node) === st) { this.peers.delete(st.node); this.onLog('peer left: ' + (st.profile.name || st.node)); this.onPeers(this.online); }
    });
    this.send(st, { t: 'hello', proto: PROTO, node: this.store.node, nonce: st.nonce });
  }

  send(st, msg) { try { st.conn.write(JSON.stringify(msg) + '\n'); } catch { /* closed */ } }

  onData(st, d) {
    st.buf += d.toString('utf8');
    let i;
    while ((i = st.buf.indexOf('\n')) >= 0) {
      const line = st.buf.slice(0, i); st.buf = st.buf.slice(i + 1);
      if (!line) continue;
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      try { this.onMessage(st, msg); } catch (e) { this.onLog('bad message: ' + e.message); }
    }
    if (st.buf.length > 64 * 1024 * 1024) st.conn.destroy();
  }

  onMessage(st, m) {
    // Handshake: both sides prove they know the team key (the DHT only ever sees its hash).
    if (m.t === 'hello') {
      if (m.proto !== PROTO || !m.node || m.node === this.store.node) return st.conn.destroy();
      st.node = m.node;
      return this.send(st, { t: 'auth', mac: hmac(this.key, 'auth', m.nonce, this.store.node, m.node) });
    }
    if (m.t === 'auth') {
      if (!st.node || m.mac !== hmac(this.key, 'auth', st.nonce, st.node, this.store.node)) { this.onLog('peer with wrong team key refused'); return st.conn.destroy(); }
      const old = this.peers.get(st.node);
      if (old && old !== st) try { old.conn.destroy(); } catch { /* gone */ }
      st.ready = true;
      this.peers.set(st.node, st);
      this.send(st, { t: 'profile', ...this.getProfile() });
      this.send(st, { t: 'have', have: this.store.summary() });
      return;
    }
    if (!st.ready) return;
    st.seen = Date.now();
    switch (m.t) {
      case 'profile':
        { const first = !st.profile.name;
        st.profile = { name: String(m.name || '').slice(0, 80), status: String(m.status || '').slice(0, 120),
          email: String(m.email || '').slice(0, 120), meetingUntil: Number(m.meetingUntil) || 0, meeting: String(m.meeting || '').slice(0, 120),
          mailboxes: Array.isArray(m.mailboxes) ? m.mailboxes.slice(0, 20).map(x => String(x).toLowerCase().slice(0, 120)) : [] };
        if (first) this.onLog('peer online: ' + (st.profile.name || st.node)); }
        this.onPeers(this.online);
        break;
      case 'have': {
        // Send everything they lack, in chunks, oldest first per author.
        let batch = [];
        for (const op of this.store.missing(m.have || {})) {
          batch.push(op);
          if (batch.length >= CHUNK) { this.send(st, { t: 'ops', ops: batch }); batch = []; }
        }
        if (batch.length) this.send(st, { t: 'ops', ops: batch });
        this.send(st, { t: 'synced' });
        break;
      }
      case 'ops': {
        const fresh = this.store.apply(m.ops || [], st.node);
        if (fresh.length) this.onLog(`received ${fresh.length} changes from ${st.profile.name || st.node}`);
        break;
      }
      case 'synced': this.onPeers(this.online); break;
      case 'signal': this.onSignal({ ...m.data, node: st.node, name: st.profile.name }); break;
      case 'ping': break;
      case 'file-get': {
        const buf = this.store.readFile(m.hash);
        if (buf && buf.length <= MAX_FILE) this.send(st, { t: 'file', hash: m.hash, data: buf.toString('base64') });
        break;
      }
      case 'file': {
        const buf = Buffer.from(String(m.data || ''), 'base64');
        if (buf.length > MAX_FILE) break;
        const h = this.store.putFile(buf);
        if (h === m.hash) { const w = this.fileWaiters.get(h); if (w) { this.fileWaiters.delete(h); w.forEach(fn => fn(buf)); } }
        break;
      }
    }
  }

  // New ops go to every ready peer except the one they came from (that also relays peer-to-peer chains).
  broadcast(ops, origin) {
    for (const [node, st] of this.peers) {
      if (!st.ready || node === origin) continue;
      for (let i = 0; i < ops.length; i += CHUNK) this.send(st, { t: 'ops', ops: ops.slice(i, i + CHUNK) });
    }
  }

  heartbeat() {
    const now = Date.now();
    for (const [node, st] of this.peers) {
      if (now - st.seen > HEARTBEAT_MS * 4) { try { st.conn.destroy(); } catch { /* gone */ } this.peers.delete(node); this.onPeers(this.online); continue; }
      this.send(st, { t: 'ping' });
    }
  }

  // Not stored, not relayed onwards: only for peers connected right now.
  signal(data) { for (const st of this.peers.values()) if (st.ready) this.send(st, { t: 'signal', data }); }

  profileChanged() { for (const st of this.peers.values()) if (st.ready) this.send(st, { t: 'profile', ...this.getProfile() }); }

  // Fetch a content-addressed file from whichever peer has it.
  fetchFile(hash, timeoutMs = 30000) {
    const have = this.store.readFile(hash);
    if (have) return Promise.resolve(have);
    return new Promise((resolve) => {
      const list = this.fileWaiters.get(hash) || [];
      list.push(resolve); this.fileWaiters.set(hash, list);
      for (const st of this.peers.values()) if (st.ready) this.send(st, { t: 'file-get', hash });
      setTimeout(() => { if (this.fileWaiters.get(hash) === list) { this.fileWaiters.delete(hash); resolve(null); } }, timeoutMs);
    });
  }
}

module.exports = { Sync, newTeamKey, validKey };
