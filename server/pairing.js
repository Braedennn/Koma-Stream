import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';

const TTL = 10 * 60 * 1000;
const BODY_LIMIT = 16 * 1024;
const PROVIDERS = {
  anilist: {
    name: 'AniList',
    authorization: 'https://anilist.co/api/v2/oauth/authorize',
    redirectUri: 'http://localhost:4000/auth/anilist',
  },
  myanimelist: {
    name: 'MyAnimeList',
    authorization: 'https://myanimelist.net/v1/oauth2/authorize',
    redirectUri: 'http://localhost:4000/auth/myanimelist',
  },
};
const SECURITY = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  // no-referrer turns a browser form POST's Origin into null. same-origin
  // keeps the private pairing URL off provider requests without breaking the callback.
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

let active = null;
const finished = new Map();

class PairingError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function document(title, content) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root{color-scheme:light dark;font-family:system-ui,sans-serif}body{max-width:38rem;margin:0 auto;padding:1.25rem;line-height:1.5}main{display:block}li{margin:.7rem 0}label{display:block;font-weight:600;margin:1.25rem 0 .4rem}input{box-sizing:border-box;width:100%;padding:.8rem;font:inherit}button{display:block;width:100%;margin-top:.8rem;padding:.85rem;font:inherit;font-weight:600}.button{display:block;padding:.85rem;text-align:center;font-weight:600;border:1px solid currentColor;border-radius:.3rem}.note{overflow-wrap:anywhere}
</style>
</head>
<body><main>${content}</main></body>
</html>`;
}

function messagePage(title, heading, message) {
  return document(title, `<h1>${escapeHtml(heading)}</h1><p>${escapeHtml(message)}</p>`);
}

function send(req, res, status, body, extra = {}) {
  if (res.destroyed) return;
  const buffer = Buffer.from(body);
  res.writeHead(status, {
    ...SECURITY,
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': buffer.length,
    ...extra,
  });
  res.end(req.method === 'HEAD' ? undefined : buffer);
}

function sendMessage(req, res, status, title, heading, message, extra = {}) {
  send(req, res, status, messagePage(title, heading, message), extra);
}

function drain(req) {
  req.on('error', () => {});
  req.resume();
}

function remember(id, status) {
  finished.delete(id);
  finished.set(id, status);
  while (finished.size > 32) finished.delete(finished.keys().next().value);
}

function closeServer(session) {
  const server = session.server;
  if (!server?.listening) return;
  server.close(() => {});
  server.closeIdleConnections?.();
}

function closeSession(session, status) {
  if (!session || session.closed) return;
  session.closed = true;
  clearTimeout(session.timer);
  if (active === session) active = null;
  remember(session.id, status);
  closeServer(session);
}

function currentSession(id) {
  const session = active;
  if (!session || session.id !== id || session.closed) return null;
  if (Date.now() >= session.expiresAt) {
    closeSession(session, 'expired');
    return null;
  }
  return session;
}

function phonePage(session) {
  const provider = PROVIDERS[session.provider].name;
  const base = `/pair/${session.id}`;
  return document(`Pair ${provider}`, `<h1>Pair ${provider}</h1>
<p>Approve access on your phone, then bring the callback address back to this tab.</p>
<p><a class="button" href="${base}/authorize" target="_blank" rel="noopener noreferrer">Open ${provider} authorization</a></p>
<ol>
<li>Open the authorization link and approve access.</li>
<li>The browser will try to open <strong>localhost</strong>. That address cannot open on your phone, so the browser error is expected.</li>
<li>Copy the <strong>localhost callback URL</strong> from the browser's address bar after approval, not the provider's authorization address.</li>
<li>Return to this pairing tab, paste the URL below, and submit it. Koma adds <strong>http://</strong> if the browser omitted it.</li>
</ol>
<form method="post" action="${base}/callback">
<label for="callback-url">Full callback URL</label>
<input id="callback-url" name="url" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="localhost:4000/auth/${session.provider}?code=…&amp;state=…" required>
<button type="submit">Complete pairing</button>
</form>
<p class="note">Keep this tab open until pairing is complete. The pairing session expires in 10 minutes.</p>`);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const cleanup = () => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('aborted', onAborted);
      req.off('error', onError);
    };
    const fail = error => {
      if (settled) return;
      settled = true;
      cleanup();
      drain(req);
      reject(error);
    };
    const onData = chunk => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        chunks.length = 0;
        fail(new PairingError(413, 'The submitted URL is too large.'));
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    const onAborted = () => fail(new PairingError(400, 'The submission was interrupted. Try again.'));
    const onError = () => fail(new PairingError(400, 'The submission could not be read. Try again.'));
    req.on('data', onData);
    req.on('end', onEnd);
    req.on('aborted', onAborted);
    req.on('error', onError);
  });
}

async function submittedUrl(req) {
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > BODY_LIMIT) {
    drain(req);
    throw new PairingError(413, 'The submitted URL is too large.');
  }
  const type = String(req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/x-www-form-urlencoded' && type !== 'application/json') {
    drain(req);
    throw new PairingError(415, 'Submit the callback URL using the pairing form.');
  }
  const body = await readBody(req);
  if (type === 'application/json') {
    let data;
    try { data = JSON.parse(body); }
    catch { throw new PairingError(400, 'The submission was not valid JSON.'); }
    if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.url !== 'string') {
      throw new PairingError(400, 'The submission did not contain a callback URL.');
    }
    return data.url;
  }
  const fields = new URLSearchParams(body);
  const values = fields.getAll('url');
  if (values.length !== 1) throw new PairingError(400, 'Submit exactly one callback URL.');
  return values[0];
}

function validateCallback(session, submitted) {
  let raw = submitted.trim();
  // Some phone browsers copy the localhost authority without its scheme. Add
  // only the registered HTTP scheme; every other callback check stays exact.
  if (/^localhost:4000\//i.test(raw)) raw = `http://${raw}`;
  let callback;
  try { callback = new URL(raw); }
  catch { throw new PairingError(400, 'That is not a valid absolute callback URL. Copy the full address and try again.'); }
  if (!raw || /%(?![\da-f]{2})/i.test(raw) || raw.includes('#') || callback.hash) {
    throw new PairingError(400, 'The callback URL is malformed or contains a fragment. Copy the complete code callback instead.');
  }
  if (callback.protocol !== 'http:' || callback.hostname !== 'localhost' || callback.port !== '4000'
      || callback.username || callback.password || callback.pathname !== PROVIDERS[session.provider].redirectUri.slice('http://localhost:4000'.length)) {
    throw new PairingError(400, 'The callback protocol, host, port, or provider path does not match this pairing session.');
  }
  const params = callback.searchParams;
  if (['access_token', 'refresh_token', 'id_token', 'token_type'].some(name => params.has(name))) {
    throw new PairingError(400, 'Token callbacks are not accepted. Use the authorization-code callback.');
  }
  const states = params.getAll('state');
  if (states.length !== 1 || states[0] !== session.state) {
    throw new PairingError(400, 'The callback state did not match. Return to the provider and try again.');
  }
  const codes = params.getAll('code');
  const errors = params.getAll('error');
  if (codes.length > 1 || errors.length > 1) {
    throw new PairingError(400, 'The callback contains duplicate response fields.');
  }
  if (errors.length) {
    const error = errors[0].trim();
    if (!error || codes.length) throw new PairingError(400, 'The provider error callback was malformed.');
    return { error };
  }
  if (codes.length !== 1 || !codes[0].trim()) {
    throw new PairingError(400, 'The callback did not contain a non-empty authorization code.');
  }
  return { code: codes[0].trim() };
}

async function handleCallback(req, res, session) {
  const origin = req.headers.origin;
  if (origin !== undefined && origin !== session.origin) {
    drain(req);
    throw new PairingError(403, 'The submission origin did not match this pairing page.');
  }
  if (session.status !== 'waiting') {
    drain(req);
    throw new PairingError(409, 'A callback was already submitted for this pairing session.');
  }
  const submitted = await submittedUrl(req);
  if (Date.now() >= session.expiresAt) {
    closeSession(session, 'expired');
    throw new PairingError(410, 'This pairing session expired. Start a new pairing session.');
  }
  if (session.closed || active !== session) {
    throw new PairingError(409, 'This pairing session was replaced or cancelled.');
  }
  if (session.status !== 'waiting') {
    throw new PairingError(409, 'A callback was already submitted for this pairing session.');
  }
  const result = validateCallback(session, submitted);
  if (result.code) {
    session.code = result.code;
    session.status = 'ready';
  } else {
    session.error = result.error;
    session.status = 'error';
  }
  sendMessage(req, res, 200, 'Pairing response received', 'Response received',
    'Return to the device that started pairing. You can close this tab.');
}

async function handleRequest(req, res, sessionAtCreation) {
  let path;
  try { path = new URL(req.url, 'http://localhost').pathname; }
  catch {
    sendMessage(req, res, 400, 'Bad request', 'Bad request', 'The request path was malformed.');
    return;
  }
  const match = /^\/pair\/([A-Za-z0-9_-]{22,128})(\/authorize|\/callback)?$/.exec(path);
  if (!match) {
    drain(req);
    sendMessage(req, res, 404, 'Not found', 'Not found', 'No such pairing page.');
    return;
  }
  const session = currentSession(match[1]);
  if (!session || session !== sessionAtCreation || !session.origin) {
    drain(req);
    const expired = finished.get(match[1]) === 'expired';
    sendMessage(req, res, expired ? 410 : 404, 'Pairing unavailable', 'Pairing unavailable',
      expired ? 'This pairing session expired. Start a new pairing session.' : 'This pairing session is no longer available.');
    return;
  }
  if (req.headers.host !== new URL(session.origin).host) {
    drain(req);
    sendMessage(req, res, 403, 'Host not accepted', 'Host not accepted', 'Open the exact pairing address shown on the TV.');
    return;
  }
  const route = match[2] || 'page';
  if (route === '/authorize') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      drain(req);
      sendMessage(req, res, 405, 'Method not allowed', 'Method not allowed', 'Use GET for authorization.', { Allow: 'GET, HEAD' });
      return;
    }
    if (session.status !== 'waiting') {
      sendMessage(req, res, 409, 'Callback received', 'Callback received', 'A callback was already submitted for this pairing session.');
      return;
    }
    res.writeHead(302, { ...SECURITY, Location: session.authorizationUrl, 'Content-Length': 0 });
    res.end();
    return;
  }
  if (route === '/callback') {
    if (req.method !== 'POST') {
      drain(req);
      sendMessage(req, res, 405, 'Method not allowed', 'Method not allowed', 'Use POST to submit the callback.', { Allow: 'POST' });
      return;
    }
    await handleCallback(req, res, session);
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    drain(req);
    sendMessage(req, res, 405, 'Method not allowed', 'Method not allowed', 'Use GET for the pairing page.', { Allow: 'GET, HEAD' });
    return;
  }
  send(req, res, 200, phonePage(session));
}

function normalizeHost(host) {
  if (typeof host !== 'string' || !host.trim()) throw new TypeError('A LAN host address is required.');
  let value = host.trim();
  if (value.startsWith('[') && value.endsWith(']')) value = value.slice(1, -1);
  let normalized;
  if (isIP(value) === 6) normalized = `[${value}]`;
  else if (isIP(value) === 4 || /^(?:localhost|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)$/i.test(value)) normalized = value;
  else throw new TypeError('The pairing host must be an IP address or hostname without a port.');
  try { return new URL(`http://${normalized}:0`).hostname; }
  catch { throw new TypeError('The pairing host must be a valid IP address or hostname.'); }
}

function authorizationUrl(provider, clientId, redirectUri, state, verifier) {
  const url = new URL(PROVIDERS[provider].authorization);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', state);
  if (provider === 'myanimelist') {
    url.searchParams.set('code_challenge', verifier);
    url.searchParams.set('code_challenge_method', 'plain');
  }
  return url.href;
}

export async function startPairing({ provider, clientId, redirectUri, state, verifier = '', host } = {}) {
  if (!Object.hasOwn(PROVIDERS, provider)) throw new TypeError('Provider must be anilist or myanimelist.');
  if (typeof clientId !== 'string' || !clientId.trim()) throw new TypeError('A client ID is required.');
  if (typeof state !== 'string' || !state.trim()) throw new TypeError('OAuth state is required.');
  if (provider === 'myanimelist' && (typeof verifier !== 'string' || !verifier.trim())) {
    throw new TypeError('A PKCE verifier is required for MyAnimeList.');
  }
  if (redirectUri !== PROVIDERS[provider].redirectUri) {
    throw new TypeError(`The redirect URI must be ${PROVIDERS[provider].redirectUri}.`);
  }
  const normalizedHost = normalizeHost(host);
  const session = {
    id: randomBytes(24).toString('base64url'),
    provider,
    state,
    verifier,
    authorizationUrl: authorizationUrl(provider, clientId, redirectUri, state, verifier),
    expiresAt: Date.now() + TTL,
    status: 'waiting',
    code: '',
    error: '',
    origin: '',
    closed: false,
    timer: null,
    server: null,
  };
  if (active) closeSession(active, 'cancelled');
  active = session;

  const server = http.createServer((req, res) => {
    handleRequest(req, res, session).catch(error => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (error instanceof PairingError) {
        sendMessage(req, res, error.status, 'Callback not accepted', 'Callback not accepted', error.message,
          error.status === 413 ? { Connection: 'close' } : {});
        return;
      }
      sendMessage(req, res, 500, 'Pairing error', 'Pairing error', 'The pairing request could not be completed.');
    });
  });
  session.server = server;
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.keepAliveTimeout = 5000;
  server.on('error', () => {});
  server.on('clientError', (error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    else socket.destroy();
  });

  try {
    await new Promise((resolve, reject) => {
      const onError = error => {
        server.off('listening', onListening);
        reject(error);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(0, '0.0.0.0');
    });
  } catch (error) {
    closeSession(session, 'cancelled');
    throw error;
  }
  if (session.closed || active !== session) {
    closeServer(session);
    throw new PairingError(409, 'The pairing session was replaced before its server started.');
  }
  const address = server.address();
  if (!address || typeof address === 'string') {
    closeSession(session, 'cancelled');
    throw new Error('The pairing server did not expose a TCP port.');
  }
  session.origin = new URL(`http://${normalizedHost}:${address.port}`).origin;
  session.timer = setTimeout(() => {
    if (active === session) closeSession(session, 'expired');
  }, Math.max(0, session.expiresAt - Date.now()));
  session.timer.unref?.();
  return { id: session.id, url: `${session.origin}/pair/${session.id}`, expiresAt: session.expiresAt };
}

export function pairingStatus(id) {
  const session = currentSession(id);
  if (session) {
    if (session.status === 'ready') return { status: 'ready', code: session.code, expiresAt: session.expiresAt };
    if (session.status === 'error') return { status: 'error', error: session.error, expiresAt: session.expiresAt };
    return { status: 'waiting', expiresAt: session.expiresAt };
  }
  const status = finished.get(id);
  if (status === 'expired' || status === 'cancelled') return { status };
  return { status: 'waiting' };
}

export function cancelPairing(id) {
  if (!active || active.id !== id) return false;
  closeSession(active, 'cancelled');
  return true;
}
