// Two real app instances on one PC (separate data folders, one team, shared test mailbox).
// A has the database; B starts empty and must receive everything over P2P.
// Run:  node scripts/smoke2.js <file.xlsx> <work dir>
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const [file, work] = process.argv.slice(2);
const app = path.join(__dirname, '..');
const electron = require(path.join(app, 'node_modules', 'electron')); // path to electron.exe
fs.rmSync(work, { recursive: true, force: true });
for (const d of ['A', 'B', 'shared/box']) fs.mkdirSync(path.join(work, d), { recursive: true });
execFileSync(electron, [path.join(app, 'scripts', 'seed.js'), path.join(work, 'A'), file, 'Anna'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit' });

function run(name, js) {
  return new Promise(res => {
    const p = spawn(electron, ['.'], { cwd: app, env: { ...process.env, DD_DATA_DIR: path.join(work, name), DD_SMOKE: '6000', DD_SMOKE_JS: path.join(app, 'scripts', js), DD_SMOKE_SHARED: path.join(work, 'shared'), DD_SMOKE_PNG: name + '-final.png', DD_POLL_MS: '5000', DD_NO_GEOCODE: '1', DD_MEET_MS: '3000', DD_GAP_MS: '1500,2500' } });
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { out += d; });
    p.on('close', () => { console.log(`--- ${name}\n` + out.split(/\r?\n/).filter(l => /PASS|FAIL|rror|uncaught/.test(l) && !/Image .* could not be loaded/.test(l)).join('\n')); res(); });
  });
}
Promise.all([run('A', 'ui-a.js'), run('B', 'ui-b.js')]).then(() => console.log('done'));
