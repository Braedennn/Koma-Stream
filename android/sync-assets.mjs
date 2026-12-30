// Assembles the Node project that ships inside the APK, and the asset copy
// lists the runtime reads at first launch.
//
//   node sync-assets.mjs
//
// Layout produced under app/src/main/assets/:
//   nodejs-project/
//     main.js, package.json             <- from android/node-src
//     koma/server.js, koma/server/**, koma/public/**   <- the site + its API
//     anivault/dist/**, anivault/node_modules/**       <- the streaming API
//   builtin_modules/                     <- already in place
//   dir.list, file.list                  <- one line per dir/file, nodejs-project relative
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicAuth } from '../tools/public-auth.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const assets = join(here, 'app', 'build', 'generated', 'komaAssets');
mkdirSync(assets, {recursive:true});
cpSync(join(here, 'app', 'src', 'main', 'assets', 'nodejs-builtin_modules'),
  join(assets, 'nodejs-builtin_modules'), {recursive:true});
const project = join(assets, 'nodejs-project');

// The native shell shows the shared Koma splash while Node boots.
cpSync(join(repo, 'assets', 'splash.html'), join(assets, 'splash.html'));

// Prefer the runtime staged for the Windows build: it already carries a pruned
// production dependency tree. A source checkout without that stage falls back
// to the streaming server's own node_modules.
const stagedAnivault = join(repo, 'runtime', 'build', 'anivault');
const sourceAnivault = join(repo, 'servers', 'anivault-scraper');
const anivaultDist = existsSync(join(stagedAnivault, 'dist')) ? stagedAnivault : sourceAnivault;

console.log(`anivault dependencies from: ${anivaultDist === stagedAnivault ? 'the staged runtime' : 'the source tree'}`);
if (!existsSync(join(anivaultDist, 'node_modules'))) {
  throw new Error('AniVault dependencies are missing. Run npm ci in servers/anivault-scraper, or stage the runtime with node tools/stage-runtime.mjs.');
}

rmSync(project, { recursive: true, force: true });
mkdirSync(project, { recursive: true });

// The starter and its package marker.
cpSync(join(here, 'node-src', 'main.js'), join(project, 'main.js'));
cpSync(join(here, 'node-src', 'package.json'), join(project, 'package.json'));

// Koma: the server, the API, and the site it serves.
mkdirSync(join(project, 'koma'));
cpSync(join(repo, 'server.js'), join(project, 'koma', 'server.js'));
cpSync(join(repo, 'server'), join(project, 'koma', 'server'), { recursive: true });
cpSync(join(repo, 'public'), join(project, 'koma', 'public'), { recursive: true });

// Only the public exchange address and client IDs belong in the APK.
const oauthConfig = join(repo, '.data', 'auth', 'oauth.json');
if (existsSync(oauthConfig)) {
  const providers = JSON.parse(readFileSync(oauthConfig, 'utf8').replace(/^\uFEFF/, ''));
  const config = publicAuth(providers);
  writeFileSync(join(project, 'koma', 'auth.json'), JSON.stringify(config));
}

// The language filters need the catalogue data. The desktop app keeps it in
// .data, but Android has no AllAnime server of its own, so the latest known
// index and counts travel with the APK under ordinary (non-hidden) names.
const bundledData = join(project, 'koma', 'server', 'data');
mkdirSync(bundledData, { recursive: true });
for (const name of ['dubindex.json', 'audio.json']) {
  const source = join(repo, '.data', name);
  if (name === 'dubindex.json' && existsSync(source) && !JSON.parse(readFileSync(source, 'utf8')).ids?.length) throw new Error(`${source} is empty: run Koma once so it can read the catalogue`);
  if (existsSync(source)) cpSync(source, join(bundledData, name));
}

// AniVault: compiled JS + its production dependencies.
cpSync(join(sourceAnivault, 'dist'), join(project, 'anivault', 'dist'), { recursive: true });
writeFileSync(join(project, 'anivault', 'package.json'), '{"name":"anivault-api","type":"commonjs","private":true}');
cpSync(join(anivaultDist, 'node_modules'), join(project, 'anivault', 'node_modules'), { recursive: true });

// The runtime copies faster from two lists than by walking the asset tree.
const dirs = [], files = [];
const walk = (abs, rel) => {
  for (const name of readdirSync(abs, { withFileTypes: true })) {
    // aapt2's asset ignore rules, mirrored exactly: everything starting with
    // a dot goes, so do directories starting with an underscore — but a FILE
    // named "_stream_readable.js" inside a normal folder is kept, and Node
    // requires it. What the list names must be exactly what aapt2 keeps.
    if (name.name.startsWith('.')) continue;
    if (name.isDirectory() && name.name.startsWith('_')) continue;
    const a = join(abs, name.name), r = rel ? `${rel}/${name.name}` : name.name;
    name.isDirectory() ? (dirs.push(`nodejs-project/${r}`), walk(a, r)) : files.push(`nodejs-project/${r}`);
  }
};
walk(project, '');
dirs.sort(); files.sort();
// Desktop Node accepts regex property escapes that nodejs-mobile 18 rejects
// at parse time. Check the actual server files headed into both APKs.
for (const file of files) {
  if (!/^nodejs-project\/(?:main|koma\/server(?:\/.*)?|anivault\/dist\/.*)\.js$/.test(file)) continue;
  if (/\\[pP]\{/.test(readFileSync(join(assets, file), 'utf8'))) {
    throw new Error('Android Node does not support Unicode property escapes in ' + file);
  }
}
writeFileSync(join(assets, 'dir.list'), dirs.map(d => `${d}\n`).join(''));
writeFileSync(join(assets, 'file.list'), files.map(f => `${f}\n`).join(''));

const size = p => { let n = 0; for (const f of files) { /* rough */ } return n; };
const total = files.length, dirCount = dirs.length;
const hash = createHash('sha256').update(readFileSync(join(assets, 'file.list'))).digest('hex').slice(0, 12);
console.log(`node project: ${dirCount} dirs, ${total} files (list hash ${hash})`);
