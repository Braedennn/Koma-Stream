// Stages the shared Node runtime that the Windows installer and the Android
// asset sync both build from. Everything lands in runtime/ (gitignored):
//
//   runtime/build/app-site/   the Koma server and its frontend
//   runtime/build/anivault/   compiled streaming API + production dependencies
//   runtime/build/allanime/   the FastAPI catalogue server
//   runtime/embedded/py/      portable Python used by allanime
//
// Run with: node tools/stage-runtime.mjs
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { publicAuth } from './public-auth.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const runtime = join(repo, 'runtime');
const stage = join(runtime, 'build');
const embedded = join(runtime, 'embedded');
const anivault = join(repo, 'servers', 'anivault-scraper');
const allanime = join(repo, 'servers', 'allanime-api');
const PY_EMBED_URL = 'https://www.python.org/ftp/python/3.13.3/python-3.13.3-embed-amd64.zip';
const GET_PIP_URL = 'https://bootstrap.pypa.io/get-pip.py';
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const copy = (from, to) => cpSync(from, to, { recursive: true });
const run = (command, args, cwd = here) => {
  console.log(`  > ${[command, ...args].join(' ')}`);
  if (process.platform === 'win32' && command.endsWith('.cmd')) {
    execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command, ...args], { cwd, stdio: 'inherit' });
  } else {
    execFileSync(command, args, { cwd, stdio: 'inherit' });
  }
};

async function download(url, file) {
  if (existsSync(file) && statSync(file).size > 0) return;
  console.log(`  downloading ${url}`);
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`Could not download ${url} (HTTP ${response.status})`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
}

function prepareAnivault() {
  console.log('[1/4] Compiling the streaming server (AniVault)...');
  const tsc = join(anivault, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
  if (!existsSync(tsc)) run(npm, ['ci', '--no-audit', '--no-fund'], anivault);
  run(npm, ['run', 'build'], anivault);
  if (!existsSync(join(anivault, 'dist', 'server.js'))) {
    throw new Error('AniVault build produced no dist/server.js');
  }
}

async function preparePython() {
  console.log('[2/4] Preparing the portable Python (AllAnime)...');
  const py = join(embedded, 'py');
  if (existsSync(join(py, 'python.exe')) && existsSync(join(py, 'Lib', 'site-packages', 'fastapi'))) {
    return py;
  }
  rmSync(py, { recursive: true, force: true });
  mkdirSync(py, { recursive: true });
  const zip = join(embedded, 'python-embed.zip');
  await download(PY_EMBED_URL, zip);
  run('tar', ['-xf', zip, '-C', py]);
  const pth = readdirSync(py).find(name => name.endsWith('._pth'));
  if (!pth) throw new Error('The embedded Python has no ._pth file');
  const pthFile = join(py, pth);
  writeFileSync(pthFile, readFileSync(pthFile, 'utf8').replace(/^#import site/m, 'import site'));
  const getPip = join(embedded, 'get-pip.py');
  await download(GET_PIP_URL, getPip);
  const python = join(py, 'python.exe');
  run(python, [getPip, '--no-warn-script-location']);
  run(python, ['-m', 'pip', 'install', '--no-warn-script-location', '-r', join(allanime, 'requirements.txt')]);
  return py;
}

function stageSite() {
  const out = join(stage, 'app-site');
  mkdirSync(out, { recursive: true });
  copy(join(repo, 'server.js'), join(out, 'server.js'));
  copy(join(repo, 'package.json'), join(out, 'package.json'));
  copy(join(repo, 'server'), join(out, 'server'));
  copy(join(repo, 'public'), join(out, 'public'));
  const data = join(out, 'server', 'data');
  mkdirSync(data, { recursive: true });
  for (const name of ['dubindex.json', 'audio.json']) {
    const cached = join(repo, '.data', name);
    if (name === 'dubindex.json' && existsSync(cached) && !JSON.parse(readFileSync(cached, 'utf8')).ids?.length) throw new Error(`${cached} is empty: run Koma once so it can read the catalogue`);
    if (existsSync(cached)) copy(cached, join(data, name));
    else writeFileSync(join(data, name), '{}');
  }
  // The packaged site only ever receives public OAuth configuration.
  const oauth = join(repo, '.data', 'auth', 'oauth.json');
  if (existsSync(oauth)) {
    const providers = JSON.parse(readFileSync(oauth, 'utf8').replace(/^\uFEFF/, ''));
    writeFileSync(join(out, 'auth.json'), JSON.stringify(publicAuth(providers)));
  }
}

function stageStreaming(py) {
  const ani = join(stage, 'anivault');
  mkdirSync(ani, { recursive: true });
  copy(join(anivault, 'dist'), join(ani, 'dist'));
  copy(join(anivault, 'package.json'), join(ani, 'package.json'));
  copy(join(anivault, 'package-lock.json'), join(ani, 'package-lock.json'));
  run(npm, ['ci', '--omit=dev', '--no-audit', '--no-fund'], ani);

  if (py) {
    const all = join(stage, 'allanime');
    mkdirSync(all, { recursive: true });
    copy(join(allanime, 'main.py'), join(all, 'main.py'));
    copy(py, join(all, 'py'));
  }
}

export async function stageRuntime({ python = true } = {}) {
  mkdirSync(runtime, { recursive: true });
  prepareAnivault();
  const py = python ? await preparePython() : null;
  rmSync(stage, { recursive: true, force: true });
  console.log('[3/4] Staging the site...');
  stageSite();
  console.log('[4/4] Staging the streaming runtime...');
  stageStreaming(py);
  for (const part of ['app-site/server.js', 'anivault/dist/server.js', 'anivault/node_modules']) {
    if (!existsSync(join(stage, part))) throw new Error(`Staging failed: ${part} is missing`);
  }
  if (py && !existsSync(join(stage, 'allanime', 'py', 'python.exe'))) {
    throw new Error('Staging failed: the portable Python is missing');
  }
  console.log(`Runtime staged in ${stage}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await stageRuntime({ python: !process.argv.includes('--skip-python') });
}
