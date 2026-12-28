// Account sign-in shared by AniList and MyAnimeList.
//
// The provider applications belong to Koma. A user only chooses a provider and
// approves access to their own account; no client ID or secret is ever shown
// to, or typed by, the person using the app.
import * as anilist from './anilist.js';
import * as myanimelist from './myanimelist.js';
import { currentProfile, profileKey, profilesEnabled } from './profiles.js';

const ACTIVE_KEY = profileKey('koma.account.provider');
const PENDING_KEY = 'koma.oauth.pending';
const PROVIDERS = { anilist, myanimelist };

let pending = null;
let configPromise = null;
let activeName = '';

function storedProvider() {
  let name = null;
  try { name = localStorage.getItem(ACTIVE_KEY); } catch { /* private mode */ }
  if (name !== null) return PROVIDERS[name] ? name : '';
  // Existing AniList sessions predate the provider key. Keep that session
  // active instead of making an upgrade look like a sign-out. An explicit empty
  // value is different: it records a deliberate sign-out with no automatic switch.
  if (anilist.account()) return 'anilist';
  if (myanimelist.account()) return 'myanimelist';
  return '';
}

function applyActive(name) {
  activeName = PROVIDERS[name] ? name : '';
  anilist.setActive(activeName === 'anilist');
  myanimelist.setActive(activeName === 'myanimelist');
}

applyActive(storedProvider());
addEventListener('storage', event => {
  if (event.key === ACTIVE_KEY) applyActive(storedProvider());
});

const provider = () => PROVIDERS[activeName] || null;

export const activeProvider = () => provider()?.provider || '';
export const activeProviderLabel = () => provider()?.providerLabel || '';
export const account = () => provider()?.account() || null;
export const profileUrl = user => provider()?.profileUrl(user) || '';
export const syncPending = () => provider()?.syncPending() || 0;

/** Every saved sign-in, including one that is not in use right now. */
export const savedAccounts = () => Object.values(PROVIDERS)
  .map(item => ({ provider: item.provider, label: item.providerLabel, user: item.account(), active: item.provider === activeName }))
  .filter(item => item.user);

/** What the account button offers next: the other saved sign-in, or adding one. */
export function nextAccount() {
  const saved = savedAccounts();
  const other = saved.find(item => !item.active);
  if (other) return { provider: other.provider, label: `Switch to ${other.label}` };
  return { provider: '', label: saved.length ? `Add ${activeName === 'anilist' ? 'MyAnimeList' : 'AniList'}` : 'Connect account' };
}

/** Moves to a sign-in that is already saved. No browser is involved. */
export function switchAccount(name) {
  if (!PROVIDERS[name]?.account()) return false;
  applyActive(name);
  try { localStorage.setItem(ACTIVE_KEY, name); } catch { /* private mode */ }
  dispatchEvent(new CustomEvent('koma:account'));
  syncNow().catch(error => dispatchEvent(new CustomEvent('koma:sync-error', { detail: error.message })));
  return true;
}

/** Signs out of the account in use. The other one stays, and takes over. */
export function signOut() {
  const pairingId = loadPending()?.pairingId;
  clearPending();
  if (pairingId) void cancelPairing(pairingId);
  const current = provider();
  if (current) current.signOut();
  if (switchAccount(savedAccounts()[0]?.provider)) return;
  try { localStorage.setItem(ACTIVE_KEY, ''); } catch { /* private mode */ }
  applyActive('');
  dispatchEvent(new CustomEvent('koma:account'));
}

export function syncNow() {
  return provider()?.syncNow() || Promise.resolve(false);
}

export function initAutoSync() {
  for (const item of Object.values(PROVIDERS)) item.initAutoSync();
}

function config() {
  configPromise ||= fetch('/api/auth/config', { headers: { Accept: 'application/json' } })
    .then(async response => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `The sign-in configuration could not be loaded (${response.status}).`);
      return data;
    })
    .catch(error => {
      configPromise = null;
      throw error;
    });
  return configPromise;
}

function randomToken(bytes = 32) {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  let text = '';
  for (const value of raw) text += String.fromCharCode(value);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function savePending(value) {
  if (profilesEnabled()) {
    const profileId = currentProfile()?.id || '';
    if (!profileId) throw new Error('Choose a TV profile before connecting an account.');
    value = { ...value, profileId };
  }
  pending = value;
  try { sessionStorage.setItem(PENDING_KEY, JSON.stringify(value)); } catch { /* private mode */ }
}

function assertPendingProfile(saved) {
  if (!profilesEnabled()) return;
  const profileId = currentProfile()?.id || '';
  if (!profileId || saved?.profileId !== profileId) {
    throw new Error('This sign-in belongs to a different TV profile. Switch back to the profile that started it.');
  }
}

function loadPending() {
  if (pending) return pending;
  try { pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null'); } catch { pending = null; }
  return pending;
}

function clearPending(pairingId = '') {
  // An old pairing operation may finish after a newer one has started. It
  // must never erase the newer transaction from session storage.
  if (pairingId && loadPending()?.pairingId !== pairingId) return;
  pending = null;
  try { sessionStorage.removeItem(PENDING_KEY); } catch { /* private mode */ }
}

function assertCurrent(isCurrent) {
  if (isCurrent && !isCurrent()) {
    throw Object.assign(new Error('This pairing request was cancelled.'), { name: 'AbortError' });
  }
}

const inApp = () => !!window.koma || !!window.KomaAndroid;

/** Starts the provider's own sign-in page. The app shell brings the callback back in. */
export async function startLogin(name) {
  const item = PROVIDERS[name];
  if (!item) throw new Error('That account provider is not available.');
  if (!inApp()) throw new Error('Open Koma on this device to connect your account.');
  const settings = await config();
  const selected = settings?.[name];
  if (!selected?.configured || !selected.clientId) {
    throw new Error(`${item.providerLabel} sign-in is not configured in this build yet.`);
  }

  const state = randomToken(24);
  const verifier = name === 'myanimelist' ? randomToken(64) : '';
  savePending({
    provider: name,
    state,
    verifier,
    redirectUri: selected.redirectUri,
    flow: selected.flow,
    createdAt: Date.now(),
  });

  const url = new URL(name === 'myanimelist'
    ? 'https://myanimelist.net/v1/oauth2/authorize'
    : 'https://anilist.co/api/v2/oauth/authorize');
  url.searchParams.set('client_id', selected.clientId);
  url.searchParams.set('redirect_uri', selected.redirectUri);
  url.searchParams.set('state', state);
  if (selected.flow === 'token') {
    url.searchParams.set('response_type', 'token');
  } else {
    url.searchParams.set('response_type', 'code');
    if (verifier) {
      url.searchParams.set('code_challenge', verifier);
      url.searchParams.set('code_challenge_method', 'plain');
    }
  }
  location.assign(url.toString());
}

async function pairRequest(action, body) {
  const response = await fetch(`/api/auth/pair/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'The TV pairing service could not answer.');
  return data;
}

/** Starts the temporary phone page. Only its random URL goes into the QR. */
export async function startPairing(name, isCurrent) {
  const item = PROVIDERS[name];
  if (!item) throw new Error('That account provider is not available.');
  if (!inApp()) throw new Error('Open Koma on this device to connect your account.');
  const settings = await config();
  const selected = settings?.[name];
  if (!selected?.configured || !selected.clientId) {
    throw new Error(`${item.providerLabel} sign-in is not configured in this build yet.`);
  }
  if (selected.flow !== 'code') throw new Error(`${item.providerLabel} phone pairing needs authorization-code sign-in.`);

  const state = randomToken(24);
  const verifier = name === 'myanimelist' ? randomToken(64) : '';
  let host = '';
  try { host = window.KomaAndroid?.lanAddress?.() || ''; } catch { /* the server can discover it on desktop */ }
  const data = await pairRequest('start', { provider: name, state, verifier, ...(host ? { host } : {}) });
  // The caller still receives a stale response so it can close its temporary
  // server session, but only the active operation may own pending storage.
  if (!isCurrent || isCurrent()) {
    savePending({
      provider: name,
      state,
      verifier,
      redirectUri: selected.redirectUri,
      flow: 'code',
      createdAt: Date.now(),
      pairingId: data.id,
    });
  }
  return data;
}

/** Polls the TV's temporary page and completes the ordinary provider session. */
export async function pollPairing(name, id, isCurrent, { onSigningIn = null } = {}) {
  const item = PROVIDERS[name];
  assertCurrent(isCurrent);
  const saved = loadPending();
  if (!item || !saved || saved.provider !== name || saved.pairingId !== id
    || Date.now() - Number(saved.createdAt || 0) > 15 * 60e3) {
    throw new Error('This pairing request expired. Please start again.');
  }
  assertPendingProfile(saved);
  const data = await pairRequest('status', { id });
  assertCurrent(isCurrent);
  if (data.status !== 'ready') return data;
  if (!data.code) throw new Error(`${item.providerLabel} did not send an authorization code back.`);
  onSigningIn?.();

  const response = await fetch(`/api/auth/${name}/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ code: data.code, redirectUri: saved.redirectUri, codeVerifier: saved.verifier }),
  });
  const session = await response.json().catch(() => ({}));
  assertCurrent(isCurrent);
  if (!response.ok) throw new Error(session.error || 'The sign-in code could not be exchanged.');
  const result = await completeLogin(name, session, { isCurrent, pairingId: id, backgroundSync: true });
  await pairRequest('cancel', { id }).catch(() => {});
  return { status: 'complete', ...result };
}

export async function cancelPairing(id) {
  if (!id) return;
  try { await pairRequest('cancel', { id }); } catch { /* the temporary page also expires on its own */ }
  const saved = loadPending();
  if (saved?.pairingId === id) clearPending();
}

/** Finishes the callback, exchanges its code when needed, and loads the user. */
export async function finishLogin(name) {
  const item = PROVIDERS[name];
  if (!item) throw new Error('That account provider is not available.');
  const saved = loadPending();
  if (!saved || saved.provider !== name || Date.now() - Number(saved.createdAt || 0) > 15 * 60e3) {
    clearPending();
    throw new Error('This sign-in request expired. Please try again.');
  }
  assertPendingProfile(saved);

  const query = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  // Check the transaction before reading an error. An unsolicited callback must
  // not be able to clear a valid sign-in that is still in progress.
  const returnedState = query.get('state') || hash.get('state');
  if (!returnedState || returnedState !== saved.state) {
    clearPending();
    throw new Error('The sign-in response did not match this Koma session.');
  }
  const error = query.get('error') || hash.get('error');
  if (error) {
    clearPending();
    throw new Error(query.get('error_description') || hash.get('error_description') || error);
  }

  let session;
  if (saved.flow === 'token') {
    const accessToken = hash.get('access_token');
    if (!accessToken) throw new Error(`${item.providerLabel} did not send a sign-in token back.`);
    session = { accessToken, expiresIn: Number(hash.get('expires_in')) || 365 * 86400 };
  } else {
    const code = query.get('code');
    if (!code) throw new Error(`${item.providerLabel} did not send an authorization code back.`);
    const response = await fetch(`/api/auth/${name}/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ code, redirectUri: saved.redirectUri, codeVerifier: saved.verifier }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'The sign-in code could not be exchanged.');
    session = data;
  }

  return completeLogin(name, session, { isCurrent: () => loadPending()?.state === saved.state });
}

async function completeLogin(name, session, { isCurrent = null, pairingId = '', backgroundSync = false } = {}) {
  const item = PROVIDERS[name];
  assertCurrent(isCurrent);
  assertPendingProfile(loadPending());
  const profileId = profilesEnabled() ? currentProfile()?.id : '';
  let user;
  try {
    // Validate the new token without changing the currently stored account.
    // A cancelled TV pairing can then be discarded without a rollback and
    // without touching a newer sign-in.
    user = await item.loadUser(session.accessToken);
  } catch (error) {
    if (!isCurrent || isCurrent()) clearPending(pairingId);
    throw error;
  }
  assertCurrent(isCurrent);
  if (pairingId && loadPending()?.pairingId !== pairingId) throw new Error('This pairing request was cancelled.');
  if (profilesEnabled() && currentProfile()?.id !== profileId) {
    throw new Error('The TV profile changed before sign-in finished. No account was changed.');
  }
  item.setSession(session, user);

  // Switching providers keeps the other session in storage, but only the
  // selected provider is allowed to synchronize with the local library.
  applyActive(name);
  try { localStorage.setItem(ACTIVE_KEY, name); } catch { /* private mode */ }
  clearPending(pairingId);
  dispatchEvent(new CustomEvent('koma:account'));

  const synchronize = async () => {
    try { await item.syncNow(); return ''; }
    catch (error) {
      if (error?.name === 'AbortError') return '';
      const message = error?.message || 'The first synchronization did not finish.';
      dispatchEvent(new CustomEvent('koma:sync-error', { detail: message }));
      return message;
    }
  };
  // Phone pairing is complete once the token and viewer are validated. A large
  // library can take minutes to reconcile; let that finish behind the UI.
  if (backgroundSync) {
    void synchronize();
    return { user, syncError: '', syncing: true };
  }
  const syncError = await synchronize();
  return { user, syncError };
}
