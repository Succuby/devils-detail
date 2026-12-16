// Copies browser libraries next to the renderer so the page never reaches into node_modules,
// and builds the compact emoji list for the chat picker from emojibase (MIT).
const fs = require('fs');
const path = require('path');
const files = [
  ['maplibre-gl/dist/maplibre-gl.js', 'maplibre-gl.js'],
  ['maplibre-gl/dist/maplibre-gl.css', 'maplibre-gl.css'],
];
const nm = path.join(__dirname, '..', 'node_modules');
const outDir = path.join(__dirname, '..', 'renderer', 'vendor');
fs.mkdirSync(outDir, { recursive: true });
for (const [from, to] of files) {
  fs.copyFileSync(path.join(nm, from), path.join(outDir, to));
  console.log('vendored', to);
}

const data = require(path.join(nm, 'emojibase-data/en/compact.json'));
const codes = require(path.join(nm, 'emojibase-data/en/shortcodes/emojibase.json'));
const groups = require(path.join(nm, 'emojibase-data/en/messages.json')).groups.filter(g => g.key !== 'component').map(g => ({ id: g.order, name: g.message }));
const list = data
  .filter(e => e.group !== undefined && e.group !== 2)
  .sort((a, b) => (a.order || 0) - (b.order || 0))
  .map(e => {
    const sc = codes[e.hexcode]; const o = { u: e.unicode, n: e.label, g: e.group };
    if (sc) o.s = [].concat(sc);
    if (e.tags && e.tags.length) o.t = e.tags.slice(0, 6).join(' ');
    if (e.skins && e.skins.length >= 5) o.k = e.skins.slice(0, 5).map(s => s.unicode);
    return o;
  });
fs.writeFileSync(path.join(outDir, 'emoji.js'), '// Generated from emojibase-data (MIT) by scripts/vendor.js\nwindow.EMOJI = ' + JSON.stringify({ groups, list }) + ';\n');
console.log('vendored emoji.js', list.length, 'emoji');
