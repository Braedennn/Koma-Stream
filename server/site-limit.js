// How hard Koma may lean on a source site from this machine.
//
// A few requests at a time, spaced out, and none at all for a while after the
// site says "slow down" - otherwise impatient clicking can get the viewer's
// own address blocked.
//
// ponytail: servers/anivault-scraper/src/utils/site-limit.ts is the same thing
// for the other process. Each process counts for itself, so a site can see both
// limits added up; route these requests through AniVault if that is ever too many.

const MAX_AT_ONCE = 4;
const GAP_MS = 150;
const DEFAULT_REST_S = 60;
const LONGEST_REST_S = 3600; // some servers send a date-like number here

const sites = new Map(); // host -> { active, waiting, nextAt, restUntil }
function siteOf(host) {
  if (!sites.has(host)) sites.set(host, { active: 0, waiting: [], nextAt: 0, restUntil: 0 });
  return sites.get(host);
}

/** Seconds until the site may be asked again; 0 when it may be asked now. */
export function restLeft(host) {
  return Math.max(0, Math.ceil(((sites.get(host)?.restUntil || 0) - Date.now()) / 1000));
}

/** Leave a site alone for as long as it asked (seconds or an HTTP date), or a minute. */
export function rest(host, retryAfter) {
  let seconds = Number(retryAfter);
  if (retryAfter && !Number.isFinite(seconds)) seconds = (Date.parse(retryAfter) - Date.now()) / 1000;
  if (!(seconds > 0)) seconds = DEFAULT_REST_S;
  const site = siteOf(host);
  site.restUntil = Math.max(site.restUntil, Date.now() + Math.min(seconds, LONGEST_REST_S) * 1000);
}

// Anikoto's own addresses (its list: anikoto.site), all the same site. A registrar can take
// one away from one minute to the next, as happened to anikoto.net. The first one also
// names the site in these limits, whichever address is in use.
const ANIKOTO = ['anikoto.me', 'anikototv.bz', 'anikototv.se'];
let inUse = 0;
export const addressOf = (host) => (host === ANIKOTO[0] ? ANIKOTO[inUse] : host);

/**
 * Asks a source site. One that says nothing at all is asked once more, on a new
 * connection and at its next address: that must not cost the viewer the episode.
 */
export async function askSite(host, ask) {
  const started = Date.now(), tries = host === ANIKOTO[0] ? ANIKOTO.length : 2;
  for (let i = 1; ; i++) {
    const address = addressOf(host);
    try {
      return await ask(address, i === 1 ? 5000 : 8000);
    } catch (err) {
      if (err?.response) throw err;
      // Requests that fail together move on once, not once each.
      if (host === ANIKOTO[0] && address === ANIKOTO[inUse]) inUse = (inUse + 1) % ANIKOTO.length;
      if (i >= tries || (i > 1 && Date.now() - started > 5000)) throw err;
    }
  }
}

/** Run `send` when it is this request's turn. `resting(seconds)` makes the error for a site at rest. */
export async function takeTurn(host, send, resting, gap = GAP_MS) {
  const site = siteOf(host);
  while (site.active >= MAX_AT_ONCE) await new Promise(next => site.waiting.push(next));
  site.active++;
  try {
    const startAt = Math.max(Date.now(), site.nextAt);
    site.nextAt = startAt + gap;
    if (startAt > Date.now()) await new Promise(next => setTimeout(next, startAt - Date.now()));
    const left = restLeft(host);
    if (left) throw resting(left);
    return await send();
  } finally {
    site.active--;
    site.waiting.shift()?.();
  }
}
