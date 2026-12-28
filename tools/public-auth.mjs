import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const productionExchange = 'https://koma-anilist-auth.vercel.app/api/anilist';

export function publicAuth(providers, address = process.env.KOMA_ANILIST_EXCHANGE_URL || providers.anilist?.exchangeUrl || productionExchange) {
  const config = {};
  for (const key of ['anilist', 'myanimelist']) {
    const clientId = String(providers[key]?.clientId ?? '').trim();
    if (!/^[a-zA-Z0-9_-]+$/.test(clientId)) throw new Error(`Missing ${key} client ID`);
    config[key] = { clientId };
  }
  if (address) {
    const url = new URL(address);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new Error('Expected an HTTPS AniList exchange URL without credentials, a query or a fragment.');
    }
    config.anilist.exchangeUrl = url.href;
    config.myanimelist.exchangeUrl = new URL('myanimelist', url).href;
  }
  return config;
}

export async function verifyExchange(config) {
  for (const [key, label] of [['anilist', 'AniList'], ['myanimelist', 'MyAnimeList']]) {
    const { exchangeUrl, clientId } = config[key] || {};
    if (!exchangeUrl) throw new Error('Configure KOMA_ANILIST_EXCHANGE_URL before releasing Koma.');
    const response = await fetch(exchangeUrl, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    const info = await response.json().catch(() => null);
    if (!response.ok || info?.clientId !== clientId || info?.flow !== 'code'
        || info?.redirectUri !== `http://localhost:4000/auth/${key}`) {
      throw new Error(`The ${label} exchange is unavailable or configured for a different client or callback.`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, file] = process.argv.slice(2);
  const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  if (mode === 'verify') await verifyExchange(read(file));
  else if (mode === 'write') {
    const config = publicAuth(read(new URL('../.data/auth/oauth.json', import.meta.url)));
    await verifyExchange(config);
    writeFileSync(file, JSON.stringify(config));
  } else throw new Error('Expected write or verify and a public configuration file path.');
}
