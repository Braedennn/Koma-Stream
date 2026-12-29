// OAuth configuration and code exchange for the two list providers.
//
// The provider credentials belong to Koma, not to the person signing in. They
// are read from a private file (or environment variables) and the secret is
// never sent to the browser. The browser only receives the public client ID it
// needs to build the provider's authorization URL.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

// MyAnimeList validates the redirect URI before authentication and accepts
// the loopback URI registered by the application. Android bridges this same
// localhost callback back into its app; the desktop app already serves it.
const REDIRECTS = {
  anilist: 'http://localhost:4000/auth/anilist',
  myanimelist: 'http://localhost:4000/auth/myanimelist',
};

const configFiles = [
  // Packaged desktop app: resources/app-site/auth.json.
  fileURLToPath(new URL('../auth.json', import.meta.url)),
  // Source checkout: .data/auth/oauth.json.
  fileURLToPath(new URL('../.data/auth/oauth.json', import.meta.url)),
];

let fileConfig = {};
for (const file of configFiles) {
  if (!existsSync(file)) continue;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (parsed && typeof parsed === 'object') fileConfig = parsed;
  } catch (error) {
    console.error(`[auth] could not read ${file}: ${error.message}`);
  }
}

const value = (provider, name) => {
  const envName = provider === 'myanimelist' ? 'KOMA_MAL' : 'KOMA_ANILIST';
  const suffix = { clientId: 'CLIENT_ID', clientSecret: 'CLIENT_SECRET', exchangeUrl: 'EXCHANGE_URL' }[name];
  const fromEnv = process.env[`${envName}_${suffix}`];
  if (fromEnv != null && fromEnv.trim()) return fromEnv.trim();
  const section = fileConfig?.[provider];
  const raw = section && typeof section === 'object' ? section[name] : '';
  return typeof raw === 'string' ? raw.trim() : '';
};

const providers = {
  anilist: {
    clientId: value('anilist', 'clientId'),
    clientSecret: value('anilist', 'clientSecret'),
    exchangeUrl: value('anilist', 'exchangeUrl'),
    redirectUri: REDIRECTS.anilist,
  },
  myanimelist: {
    clientId: value('myanimelist', 'clientId'),
    clientSecret: value('myanimelist', 'clientSecret'),
    exchangeUrl: value('myanimelist', 'exchangeUrl'),
    redirectUri: REDIRECTS.myanimelist,
  },
};

/** Problem reports go to the same service that finishes the sign-ins. */
export const reportUrl = () => (URL.canParse(providers.anilist.exchangeUrl) ? new URL('report', providers.anilist.exchangeUrl).href : '');

export function publicConfig() {
  return {
    anilist: {
      clientId: providers.anilist.clientId,
      configured: !!(providers.anilist.clientId && (providers.anilist.exchangeUrl || providers.anilist.clientSecret)),
      // Phone, TV pairing and Windows all return to the registered localhost URL.
      flow: 'code',
      redirectUri: providers.anilist.redirectUri,
    },
    myanimelist: {
      clientId: providers.myanimelist.clientId,
      configured: !!(providers.myanimelist.clientId && (providers.myanimelist.exchangeUrl || providers.myanimelist.clientSecret)),
      flow: 'code',
      redirectUri: providers.myanimelist.redirectUri,
    },
  };
}

class AuthError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

// The browser knows the OAuth state. Only the requesting app receives the
// independent, single-use ticket that can redeem the result.
const desktop = new Map();
const nonce = () => randomBytes(32).toString('base64url');

export function startDesktop(provider) {
  const selected = publicConfig()[provider];
  if (!['anilist', 'myanimelist'].includes(provider) || !selected?.configured) {
    throw new AuthError('This provider needs an OAuth client ID and authorization-code configuration.', 400);
  }
  if (desktop.size >= 16) throw new AuthError('Too many pending sign-ins. Try again later.', 429);
  const id = nonce();
  const state = nonce();
  const mal = provider === 'myanimelist';
  const verifier = mal ? nonce() : '';
  const url = new URL(mal ? 'https://myanimelist.net/v1/oauth2/authorize' : 'https://anilist.co/api/v2/oauth/authorize');
  url.search = new URLSearchParams({
    client_id: selected.clientId, redirect_uri: selected.redirectUri, response_type: selected.flow, state,
    ...(mal ? { code_challenge: verifier, code_challenge_method: 'plain' } : {}),
  });
  const timer = setTimeout(() => desktop.delete(id), 15 * 60_000);
  timer.unref();
  desktop.set(id, { provider, flow: selected.flow, state, verifier, timer, status: 'waiting' });
  return { id, url: url.href };
}

// A distributed desktop client has no private AniList client secret. The
// browser passes the fragment to this device without putting it in a URL.
export function desktopToken({ state, access_token, expires_in }) {
  const entry = [...desktop.values()].find(item => item.state === state);
  if (entry?.flow !== 'token' || entry.status !== 'waiting') return false;
  if (typeof access_token !== 'string' || !access_token) {
    entry.status = 'denied';
    return false;
  }
  entry.session = { accessToken: access_token, refreshToken: '', expiresIn: Number(expires_in) || 31536000 };
  entry.status = 'ready';
  return true;
}

export function desktopCallback(url) {
  const state = url.searchParams.get('state');
  const entry = [...desktop.values()].find(item => item.state === state);
  if (!entry || url.pathname !== '/auth/' + entry.provider) return null;
  if (entry.status !== 'waiting') return entry.status;
  const code = url.searchParams.get('code');
  if (url.searchParams.has('error') || !code) entry.status = 'denied';
  else {
    entry.code = code;
    entry.status = 'ready';
  }
  return entry.status;
}

export async function desktopResult(id, cancel = false) {
  const entry = desktop.get(id);
  if (!entry) return { status: 'expired' };
  if (!cancel && entry.status === 'waiting') return { status: 'waiting' };
  desktop.delete(id);
  clearTimeout(entry.timer);
  if (cancel || entry.status !== 'ready') return { status: 'cancelled' };
  if (entry.session) return { status: 'complete', session: entry.session };
  const exchange = entry.provider === 'myanimelist' ? exchangeMyAnimeList : exchangeAniList;
  const session = await exchange({
    code: entry.code, codeVerifier: entry.verifier, redirectUri: REDIRECTS[entry.provider],
  });
  return { status: 'complete', session };
}

async function postForm(url, fields, headers = {}) {
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        ...headers,
      },
      body: new URLSearchParams(fields),
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    throw new AuthError(`The sign-in service could not be reached (${error.cause?.code || error.name}).`, 503);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error) {
    const detail = data.error_description || data.message || data.error || `HTTP ${response.status}`;
    throw new AuthError(`The sign-in service refused the request: ${String(detail).replace(/\.$/, '')}.`, [400, 401].includes(response.status) ? 401 : 502);
  }
  return data;
}

function requireProvider(name) {
  const provider = providers[name];
  if (!provider) throw new AuthError('Unknown sign-in provider.', 400);
  if (!provider.clientId) throw new AuthError('This sign-in provider is not configured.', 503);
  return provider;
}

// Released builds hold no secret: Koma's exchange service adds it. A checkout
// with its own secret talks to the provider directly.
function tokenEndpoint(provider, label, direct) {
  if (provider.exchangeUrl) {
    const url = URL.canParse(provider.exchangeUrl) ? new URL(provider.exchangeUrl) : null;
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new AuthError(`The ${label} exchange address is invalid.`, 503);
    }
    return url.href;
  }
  if (!provider.clientSecret) {
    throw new AuthError(`${label} sign-in is unavailable in this build. Please update Koma.`, 503);
  }
  return direct;
}

const malToken = (provider, fields) => postForm(
  tokenEndpoint(provider, 'MyAnimeList', 'https://myanimelist.net/v1/oauth2/token'),
  { client_id: provider.clientId, ...fields },
  provider.exchangeUrl ? {} : { Authorization: `Basic ${Buffer.from(`${provider.clientId}:${provider.clientSecret}`).toString('base64')}` },
);

export async function exchangeAniList(body) {
  const provider = requireProvider('anilist');
  const code = String(body?.code || '').trim();
  if (!code) throw new AuthError('AniList did not send an authorization code.', 400);
  if (String(body?.redirectUri || '') !== provider.redirectUri) {
    throw new AuthError('The AniList redirect URI did not match.', 400);
  }
  const data = await postForm(tokenEndpoint(provider, 'AniList', 'https://anilist.co/api/v2/oauth/token'), {
    grant_type: 'authorization_code',
    client_id: provider.clientId,
    ...(provider.exchangeUrl ? {} : { client_secret: provider.clientSecret }),
    redirect_uri: provider.redirectUri,
    code,
  });
  if (!data.access_token) throw new AuthError('AniList did not return an access token.', 502);
  return {
    accessToken: data.access_token,
    refreshToken: '',
    expiresIn: Number(data.expires_in) || 365 * 86400,
  };
}

export async function exchangeMyAnimeList(body) {
  const provider = requireProvider('myanimelist');
  const code = String(body?.code || '').trim();
  const verifier = String(body?.codeVerifier || '').trim();
  if (!code) throw new AuthError('MyAnimeList did not send an authorization code.', 400);
  if (verifier.length < 43 || verifier.length > 128) {
    throw new AuthError('The MyAnimeList PKCE verifier is invalid.', 400);
  }
  if (String(body?.redirectUri || '') !== provider.redirectUri) {
    throw new AuthError('The MyAnimeList redirect URI did not match.', 400);
  }
  const data = await malToken(provider, {
    grant_type: 'authorization_code',
    redirect_uri: provider.redirectUri,
    code,
    code_verifier: verifier,
  });
  if (!data.access_token) throw new AuthError('MyAnimeList did not return an access token.', 502);
  return {
    accessToken: data.access_token,
    refreshToken: String(data.refresh_token || ''),
    expiresIn: Number(data.expires_in) || 3600,
  };
}

export async function refreshMyAnimeList(body) {
  const provider = requireProvider('myanimelist');
  const refreshToken = String(body?.refreshToken || '').trim();
  if (!refreshToken) throw new AuthError('The MyAnimeList refresh token is missing.', 400);
  const data = await malToken(provider, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
  if (!data.access_token) throw new AuthError('MyAnimeList did not return a new access token.', 502);
  return {
    accessToken: data.access_token,
    refreshToken: String(data.refresh_token || refreshToken),
    expiresIn: Number(data.expires_in) || 3600,
  };
}
