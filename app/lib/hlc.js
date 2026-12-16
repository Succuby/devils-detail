// Hybrid logical clock. Timestamps are strings that sort correctly as text:
//   <wall ms, 15 digits>-<counter, 6 digits>-<node id>
// so "last writer wins" is a plain string comparison everywhere (SQLite included).

class HLC {
  constructor(node) {
    this.node = node;
    this.wall = 0;
    this.count = 0;
  }

  static pack(wall, count, node) {
    return String(wall).padStart(15, '0') + '-' + String(count).padStart(6, '0') + '-' + node;
  }

  static parse(ts) {
    const [w, c, ...rest] = String(ts).split('-');
    return { wall: Number(w), count: Number(c), node: rest.join('-') };
  }

  // Next timestamp for a local event.
  now() {
    const t = Date.now();
    if (t > this.wall) { this.wall = t; this.count = 0; } else { this.count++; }
    return HLC.pack(this.wall, this.count, this.node);
  }

  // Merge a timestamp seen from a peer so later local events sort after it.
  receive(ts) {
    const r = HLC.parse(ts);
    const t = Date.now();
    if (t > this.wall && t > r.wall) { this.wall = t; this.count = 0; }
    else if (r.wall > this.wall) { this.wall = r.wall; this.count = r.count + 1; }
    else if (r.wall === this.wall) { this.count = Math.max(this.count, r.count) + 1; }
    else { this.count++; }
  }
}

module.exports = { HLC };
