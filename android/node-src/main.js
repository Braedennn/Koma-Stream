// Koma on Android: the starter that Node runs inside the app.
//
// One Node runtime hosts both servers, exactly as the desktop shell does with
// two processes: Koma's own server (what the WebView loads) and the AniVault
// streaming API (what Koma proxies to over the loopback).
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
// Where the app may write. On an iPhone the project itself is read-only.
const home = process.env.KOMA_HOME || join(root, '..');
process.chdir(root);

// The phone app and the television app can be installed side by side, and
// then they both want the same ports. Only the site needs a port in the
// native bridge's approved range. The API takes the next free port.
const free = port => new Promise(done => {
  const probe = createServer();
  probe.once('error', () => done(false));
  probe.once('listening', () => probe.close(() => done(true)));
  probe.listen(port, '127.0.0.1');
});

let site = 4180;
while (site <= 4370 && !await free(site)) site += 10;
if (site > 4370) throw new Error('No available Koma site port');
let api = site + 1;
while (api <= 65535 && !await free(api)) api++;
if (api > 65535) throw new Error('No available Koma playback port');

// The servers read their ports and the API key from the environment, so they
// are set before either module is imported.
process.env.PORT = String(site);
process.env.HOST = '127.0.0.1';
process.env.KOMA_ANIVAULT_URL = `http://127.0.0.1:${api}`;
try {
  // Android's interface API is more reliable than Node's on televisions that
  // mask MAC addresses. Only the temporary pairing/room doors use these LAN
  // addresses; the Koma site itself remains on loopback.
  const addresses = JSON.parse(readFileSync(join(home, 'lan-addresses.json'), 'utf8'));
  if (Array.isArray(addresses)) process.env.KOMA_LAN_ADDRESSES = JSON.stringify(addresses);
} catch { /* desktop-style interface discovery remains available */ }
// A new loopback key belongs to this process only.
process.env.KOMA_ANIVAULT_KEY = process.env.ANIVAULT_API_KEY = randomBytes(32).toString('hex');
process.env.ALLOWED_ORIGINS = 'http://127.0.0.1:' + site;
// The packaged Android app carries a seed dub index and audio counts; there is
// no catalogue server on the device, so those seeds are the answer and must
// not expire into blank or stale-updated badges.
process.env.KOMA_OFFLINE = '1';
process.env.KOMA_DATA_DIR = join(home, 'data');
mkdirSync(process.env.KOMA_DATA_DIR, { recursive: true });

// The television flavor writes its application key into private app storage
// before starting Node. The phone has no such file and keeps the personal-key
// flow. A viewer-supplied key still takes precedence in the subtitle server.
try {
  const config = JSON.parse(readFileSync(join(home, 'opensubtitles.json'), 'utf8'));
  if (typeof config.apiKey === 'string' && config.apiKey.trim()) {
    process.env.KOMA_OPENSUBTITLES_API_KEY = config.apiKey.trim();
  }
} catch { /* only the TV flavor supplies an application key */ }

// Publish the site port only when both services are accepting requests.
process.env.PORT = String(api);
await import('./anivault/dist/server.js');
process.env.PORT = String(site);
await import('./koma/server.js');
writeFileSync(join(home, 'koma-site.port'), String(site));

