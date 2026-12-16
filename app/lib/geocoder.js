// Nominatim (OpenStreetMap) lookups, 1 request per second, cached as synced "place" records
// so each place is looked up once for the whole team. Online PCs split the work by hash.
const crypto = require('crypto');
const Countries = require('./countries');
const { placeKey } = require('./importer');
const gazetteer = require('./gazetteer');

const UA = 'DevilsDetail/0.1 (desktop outreach app; Electron)';
const GAP_MS = 1100;

class Geocoder {
  constructor(store, { peers = () => [], onProgress = () => {} } = {}) {
    this.store = store;
    this.peers = peers; // () => node ids of online peers, including this one
    this.onProgress = onProgress;
    this.running = false;
    this.paused = false;
    this.done = 0;
    this.failed = 0;
    this.pending = 0;
    this.current = '';
    this.offlineMiss = new Set();
  }

  // Unique places that companies need and that no one has looked up yet.
  todo() {
    const places = this.store.all('place');
    const want = new Map();
    for (const c of this.store.all('company').values()) {
      if (c.lat != null && c.lon != null) continue; // placed by hand
      if (!c.city && !c.country) continue;
      const k = placeKey(c);
      const p = places.get(k);
      if (p && (p.lat != null || p.status === 'failed')) continue;
      if (!want.has(k)) want.set(k, { key: k, country: c.country || '', county: c.county || '', city: c.city || '' });
    }
    return [...want.values()];
  }

  // One PC looks places up for the whole team: the online PC with the lowest id. Team PCs often sit
  // behind one office IP, and Nominatim allows 1 request per second per IP, not per PC.
  isLeader() {
    const peers = [...new Set(this.peers())].sort();
    return !peers.length || peers[0] === this.store.node;
  }

  status() {
    return { running: this.running, paused: this.paused, done: this.done, failed: this.failed, pending: this.pending, current: this.current, leader: this.isLeader(), blockedUntil: this.blockedUntil || 0 };
  }

  kick() { if (!this.running) this.loop().catch(e => { console.error('geocoder', e); this.running = false; }); }
  pause(v) { this.paused = !!v; this.onProgress(this.status()); if (!v) this.kick(); }

  async loop() {
    this.running = true;
    try {
      for (;;) {
        if (this.paused) break;
        const open = this.todo();
        this.pending = open.length;
        if (!this.isLeader()) { this.current = 'another PC is locating places'; this.onProgress(this.status()); break; }
        // Offline first: the bundled GeoNames list places most of them at once. What it can't
        // resolve is remembered for this session and goes to Nominatim.
        const fresh = open.filter(p => !this.offlineMiss.has(p.key));
        if (fresh.length && gazetteer.available()) {
          this.current = `matching ${fresh.length.toLocaleString()} places offline`;
          this.onProgress(this.status());
          await sleep(0);
          const changes = [];
          for (const p of fresh) {
            const r = gazetteer.lookup(p);
            if (!r) { this.offlineMiss.add(p.key); continue; }
            changes.push(['place', p.key, 'lat', r.lat], ['place', p.key, 'lon', r.lon], ['place', p.key, 'label', r.label], ['place', p.key, 'status', 'ok'], ['place', p.key, 'how', r.how]);
            this.done++;
          }
          gazetteer.unload(); // ~165 MB while loaded; only needed for this pass
          if (changes.length) this.store.write(changes);
          continue;
        }
        const list = open;
        this.onProgress(this.status());
        if (!list.length) break;
        // Re-check the plan every 25 lookups: peers join and leave, and their results arrive.
        for (const p of list.slice(0, 25)) {
          if (this.paused) break;
          const cached = this.store.get('place', p.key);
          if (cached.lat != null || cached.status === 'failed') continue;
          this.current = [p.city, p.county, p.country].filter(Boolean).join(', ');
          const r = await this.lookup(p);
          if (r === 'offline' || r === 'limited') {
            // Back off and never mark the place failed: the service, not the place, is the problem.
            this.backoff = Math.min((this.backoff || 30000) * 2, 30 * 60000);
            this.blockedUntil = Date.now() + this.backoff;
            this.current = r === 'offline' ? 'offline' : 'Nominatim is limiting requests';
            this.current += `, retrying at ${new Date(this.blockedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
            this.onProgress(this.status());
            await sleep(this.backoff);
            this.blockedUntil = 0;
            break;
          }
          this.backoff = 0;
          if (r) {
            this.store.write([['place', p.key, 'lat', r.lat], ['place', p.key, 'lon', r.lon], ['place', p.key, 'label', r.label], ['place', p.key, 'status', 'ok'], ['place', p.key, 'how', r.how]]);
            this.done++;
          } else {
            this.store.write([['place', p.key, 'status', 'failed'], ['place', p.key, 'query', this.current]]);
            this.failed++;
          }
          this.pending = Math.max(0, this.pending - 1);
          this.onProgress(this.status());
        }
      }
    } finally {
      this.running = false;
      this.current = '';
      this.onProgress(this.status());
    }
  }

  // Structured search first, then looser free-text tries. Returns {lat, lon, label, how}, null or 'offline'.
  async lookup(p) {
    const c = Countries.lookup(p.country);
    const cc = c ? c.iso.toLowerCase() : '';
    const tries = [];
    if (p.city) tries.push(['city+county', { city: p.city, state: p.county, country: p.country }]);
    if (p.city) tries.push(['city', { city: p.city, country: p.country }]);
    if (p.city) tries.push(['text', { q: [p.city, p.county, p.country].filter(Boolean).join(', ') }]);
    if (p.county) tries.push(['county', { q: [p.county, p.country].filter(Boolean).join(', ') }]);
    if (!p.city && !p.county && p.country) tries.push(['country', { country: p.country }]);
    for (const [how, params] of tries) {
      const qs = new URLSearchParams({ format: 'jsonv2', limit: '1', addressdetails: '0', 'accept-language': 'en' });
      for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
      if (cc) qs.set('countrycodes', cc);
      await this.wait();
      let res;
      try {
        res = await fetch('https://nominatim.openstreetmap.org/search?' + qs, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      } catch { return 'offline'; }
      // Only a 200 with an empty list means "not found"; any other answer means try again later.
      if (res.status !== 200) return 'limited';
      const j = await res.json().catch(() => null);
      if (!Array.isArray(j)) return 'limited';
      if (j && j[0]) return { lat: Number(j[0].lat), lon: Number(j[0].lon), label: j[0].display_name, how };
    }
    return null;
  }

  async wait() {
    const dt = Date.now() - (this.last || 0);
    if (dt < GAP_MS) await sleep(GAP_MS - dt);
    this.last = Date.now();
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = { Geocoder };
