// MyAnimeList account data: the signed-in session and two-way anime-list
// synchronization. OAuth is handled by account.js; this module only talks to
// the list API and maps MAL entries to the AniList ids Koma uses internally.
import { api as komaApi } from './api.js';
import { inList, listIds, mergeRemote, watchedSet } from './store.js';
import { profileKey } from './profiles.js';

const KEY = profileKey('koma.myanimelist');
const QKEY = profileKey('koma.sync.queue.myanimelist');
const ACTIVE_KEY = profileKey('koma.account.provider');
// MAL has no browser CORS support. The loopback server relays these fixed
// account routes with Node, for sign-in, list pulls, updates, and deletion.
const API = '/api/myanimelist';

let acct = load();
let active = false;
let lifetime = 0;
let remoteReady = false;
const remote = new Map(); // AniList mediaId -> { id: MAL id, mediaId, status, progress, updatedAt }

const aborted = () => Object.assign(new Error('This account sync was superseded.'), { name: 'AbortError' });
function assertLifetime(ticket) {
  if (ticket !== lifetime) throw aborted();
}

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(acct)); } catch { /* private mode */ }
  dispatchEvent(new CustomEvent('koma:account'));
}

export const provider = 'myanimelist';
export const providerLabel = 'MyAnimeList';
export const account = () => (acct.token && acct.user ? acct.user : null);
export const profileUrl = user => `https://myanimelist.net/profile/${encodeURIComponent(user?.name || '')}`;

/** Only the selected provider synchronizes. The other session is kept for a later switch. */
export function setActive(value) {
  const next = !!value;
  if (active !== next) { active = next; lifetime++; }
  if (next && outbox.length) schedule(1000);
}
const connected = () => active && !!account();

export function setSession({ accessToken, refreshToken = '', expiresIn = 3600 }, user = null) {
  if (user) { lifetime++; remote.clear(); remoteReady = false; }
  acct.token = String(accessToken || '');
  acct.refreshToken = String(refreshToken || '');
  acct.expires = Date.now() + Number(expiresIn || 0) * 1000;
  if (user) acct.user = user;
  persist();
}

export async function loadUser(accessToken = '') {
  const data = await malRequest('/users/@me?fields=id,name,picture', {}, !accessToken, accessToken);
  const user = { id: data.id, name: data.name, avatar: data.picture || '' };
  if (!accessToken) { acct.user = user; persist(); }
  return user;
}

export function signOut() {
  lifetime++;
  delete acct.token;
  delete acct.refreshToken;
  delete acct.expires;
  delete acct.user;
  active = false;
  remote.clear();
  remoteReady = false;
  persist();
}

let refreshing = null;
async function refreshAccessToken(ticket = lifetime) {
  assertLifetime(ticket);
  if (refreshing?.ticket === ticket) return refreshing.promise;
  const refreshToken = acct.refreshToken;
  if (!refreshToken) throw Object.assign(new Error('Your MyAnimeList sign-in expired. Sign in again.'), { status: 401 });
  const operation = (async () => {
    const response = await fetch('/api/auth/myanimelist/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    const data = await response.json().catch(() => ({}));
    // MAL has already replaced the old token, so the new one is kept even when
    // the viewer moved to the other account in the meantime.
    if (response.ok && acct.refreshToken === refreshToken) setSession(data);
    assertLifetime(ticket);
    if (!response.ok) {
      // Only a refusal ends the session. An outage must not.
      if (response.status === 401) signOut();
      throw Object.assign(new Error(data.error || 'Your MyAnimeList sign-in expired. Sign in again.'), { status: response.status });
    }
    return data.accessToken;
  })();
  const current = { ticket, promise: operation };
  refreshing = current;
  try { return await operation; }
  finally { if (refreshing === current) refreshing = null; }
}

async function malRequest(path, options = {}, retry = true, accessToken = '', ticket = lifetime) {
  const headers = new Headers(options.headers || {});
  headers.set('Accept', 'application/json');
  const token = accessToken || acct.token;
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/x-www-form-urlencoded');
  let response;
  try {
    response = await fetch(API + path, { ...options, headers, signal: AbortSignal.timeout(20000) });
  } catch (error) {
    if (!accessToken) assertLifetime(ticket);
    throw Object.assign(new Error(`Couldn't reach MyAnimeList (${error.cause?.code || error.name}).`), { status: 503 });
  }
  if (!accessToken) assertLifetime(ticket);
  if (response.status === 401 && retry && !accessToken && acct.refreshToken) {
    await refreshAccessToken(ticket);
    return malRequest(path, options, false, '', ticket);
  }
  if (response.status === 404 && options.accept404) return null;
  const data = await response.json().catch(() => ({}));
  if (!accessToken) assertLifetime(ticket);
  if (!response.ok) {
    if (response.status === 401 && !accessToken) signOut();
    throw Object.assign(
      new Error(data.message || `MyAnimeList answered with status ${response.status}.`),
      { status: response.status, retryAfter: Number(response.headers.get('retry-after')) || 0 },
    );
  }
  return data;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const maxWatched = id => {
  const seen = watchedSet(id);
  return seen.size ? Math.max(...seen) : 0;
};

const STATUS = {
  watching: 'CURRENT',
  completed: 'COMPLETED',
  on_hold: 'PAUSED',
  plan_to_watch: 'PLANNING',
  dropped: 'DROPPED',
};
const MAL_STATUS = Object.fromEntries(Object.entries(STATUS).map(([mal, al]) => [al, mal]));

async function pullList(ticket) {
  const entries = [];
  for (let offset = 0; offset < 10000; offset += 1000) {
    const page = await malRequest(`/users/@me/animelist?fields=list_status&limit=1000&offset=${offset}`, {}, true, '', ticket);
    const items = Array.isArray(page?.data) ? page.data : [];
    entries.push(...items);
    if (items.length < 1000) break;
  }

  const malIds = [...new Set(entries.map(item => Number(item?.node?.id)).filter(Number.isInteger))];
  const mapped = [];
  for (let i = 0; i < malIds.length; i += 500) {
    const chunk = malIds.slice(i, i + 500);
    const data = await komaApi(`/media/mal?ids=${chunk.join(',')}`);
    assertLifetime(ticket);
    mapped.push(...(data.media || []));
  }
  assertLifetime(ticket);
  const byMal = new Map(mapped.map(media => [Number(media.idMal), Number(media.id)]));

  remote.clear();
  const local = [];
  for (const item of entries) {
    const malId = Number(item?.node?.id);
    const mediaId = byMal.get(malId);
    if (!mediaId) continue;
    const listStatus = item?.list_status || {};
    const status = listStatus.is_rewatching ? 'REPEATING' : STATUS[listStatus.status] || 'PLANNING';
    const progress = Number(listStatus.num_episodes_watched) || 0;
    const entry = { id: malId, mediaId, status, progress, updatedAt: listStatus.updated_at || '' };
    remote.set(mediaId, entry);
    if (status !== 'DROPPED') local.push(entry);
  }
  // A persisted removal must not be resurrected by the pull it was waiting for.
  const visible = [...remote.values()].filter(entry => !outbox.includes(entry.mediaId) || inList(entry.mediaId));
  const allowed = new Set(visible);
  remoteReady = true;
  mergeRemote(local.filter(entry => allowed.has(entry)), visible);
}

let syncing = null;
function beginSync(pushLocal) {
  if (!connected()) return Promise.resolve(false);
  const ticket = lifetime;
  if (syncing?.ticket === ticket) return syncing.promise;
  const promise = (async () => {
    await pullList(ticket);
    if (pushLocal) for (const id of listIds()) {
      assertLifetime(ticket);
      const entry = remote.get(id);
      if (!entry || maxWatched(id) > (entry.progress || 0)) {
        await push(id, ticket).catch(error => {
          if (error?.name === 'AbortError') throw error;
          if (transient(error) && error.status !== 401) enqueue([id], rateAfter(error));
        });
        await sleep(400);
      }
    }
    return true;
  })().catch(error => {
    if (error?.name === 'AbortError') return false;
    throw error;
  }).finally(() => { if (syncing?.promise === promise) syncing = null; });
  syncing = { ticket, promise };
  return promise;
}
export function syncNow() { return beginSync(true); }
export function syncPull() { return beginSync(false); }

let outbox = (() => {
  try {
    const queue = JSON.parse(localStorage.getItem(QKEY));
    return Array.isArray(queue) ? queue.filter(Number.isInteger) : [];
  } catch { return []; }
})();
const persistBox = () => { try { localStorage.setItem(QKEY, JSON.stringify(outbox)); } catch { /* private mode */ } };
const announce = () => dispatchEvent(new CustomEvent('koma:sync', { detail: { pending: outbox.length } }));
export const syncPending = () => outbox.length;

const transient = error => error?.name !== 'AbortError' && (!error?.status || error.status === 429 || error.status >= 500 || Boolean(error?.retryAfter));
const rateAfter = error => error?.retryAfter ? Math.max(10e3, error.retryAfter * 1000) : undefined;

function enqueue(ids, at) {
  let added = 0;
  for (const id of ids) if (!outbox.includes(id)) { outbox.push(id); added++; }
  if (!added) return false;
  persistBox();
  schedule(at);
  announce();
  return true;
}
function dequeue(id) {
  const at = outbox.indexOf(id);
  if (at < 0) return false;
  outbox.splice(at, 1);
  persistBox();
  announce();
  return true;
}

const BACKOFF = [5000, 15000, 30000, 60000, 120000, 300000];
let attempt = 0;
let pumpTimer = null;
let pumping = false;

function schedule(at) {
  clearTimeout(pumpTimer);
  if (!outbox.length) return;
  pumpTimer = setTimeout(() => { pumpTimer = null; pump(); }, at ?? BACKOFF[Math.min(attempt, BACKOFF.length - 1)]);
}

async function pump() {
  if (pumping || !outbox.length || !connected()) return;
  const ticket = lifetime;
  pumping = true;
  let calmed = null;
  try {
    let failed = 0;
    for (let i = 0; i < outbox.length;) {
      const id = outbox[i];
      try {
        assertLifetime(ticket);
        await push(id, ticket);
        dequeue(id);
        attempt = 0;
      } catch (error) {
        if (error?.name === 'AbortError') break;
        if (error?.status === 401) break;
        failed++;
        if (transient(error)) i++;
        else {
          dequeue(id);
          dispatchEvent(new CustomEvent('koma:sync-error', { detail: error.message }));
        }
        if (error?.retryAfter) { calmed = Math.max(10e3, error.retryAfter * 1000); break; }
      }
      if (i < outbox.length || !failed) await sleep(400);
    }
    if (failed) attempt++;
  } finally {
    pumping = false;
    if (outbox.length && connected()) schedule(calmed);
    else if (!outbox.length) attempt = 0;
  }
}

async function push(id, ticket = lifetime) {
  assertLifetime(ticket);
  const known = remote.get(id);
  if (!inList(id)) {
    if (known) {
      await malRequest(`/anime/${known.id}/my_list_status`, { method: 'DELETE', accept404: true }, true, '', ticket);
      remote.delete(id);
    } else if (!remoteReady) {
      throw new Error('Your MyAnimeList list is still loading. This removal will retry.');
    }
    return;
  }

  let malId = known?.id;
  if (!malId) {
    const media = await komaApi(`/anime/${id}`).catch(() => null);
    assertLifetime(ticket);
    malId = Number(media?.idMal) || 0;
  }
  if (!malId) {
    throw Object.assign(new Error('This title has no MyAnimeList entry, so it cannot be synced there.'), { status: 400 });
  }

  const progress = maxWatched(id);
  let status = progress ? 'watching' : 'plan_to_watch';
  if (progress) {
    const data = await komaApi(`/media?ids=${id}`).catch(() => null);
    assertLifetime(ticket);
    const media = data?.media?.[0];
    if (media?.episodes && progress >= media.episodes && media.status === 'FINISHED') status = 'completed';
  }
  if (known && ['on_hold', 'completed'].includes(MAL_STATUS[known.status]) && status !== 'completed' && progress <= (known.progress || 0)) {
    status = MAL_STATUS[known.status];
  }
  if (known && known.status === STATUS[status] && (known.progress || 0) === progress) return;

  const body = new URLSearchParams({ status, num_watched_episodes: String(progress) });
  await malRequest(`/anime/${malId}/my_list_status`, { method: 'PUT', body }, true, '', ticket);
  remote.set(id, { id: malId, mediaId: id, status: STATUS[status], progress });
}

const timers = new Map();
addEventListener('koma:store', event => {
  const { id, remote: fromProvider } = event.detail || {};
  if (!id || fromProvider || !connected()) return;
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => {
    timers.delete(id);
    if (!connected()) return;
    const ticket = lifetime;
    push(id, ticket).then(() => dequeue(id)).catch(error => {
      if (error?.name === 'AbortError') return;
      if (!transient(error)) {
        dispatchEvent(new CustomEvent('koma:sync-error', { detail: error.message }));
        return;
      }
      if (enqueue([id], rateAfter(error))) {
        dispatchEvent(new CustomEvent('koma:sync-error', { detail: `${error.message}. It will be retried automatically.` }));
      }
    });
  }, 1500));
});

const PULL_EVERY = 10 * 60e3;
let lastPull = 0;
function pullIfDue() {
  if (!connected() || Date.now() - lastPull < PULL_EVERY) return;
  syncPull().then(ok => { if (ok) lastPull = Date.now(); }).catch(() => {});
}

export function initAutoSync() {
  lastPull = Date.now();
  addEventListener('online', () => schedule(5000));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { schedule(5000); pullIfDue(); } });
  setInterval(pullIfDue, PULL_EVERY);
  if (outbox.length) { announce(); schedule(3000); }
}
