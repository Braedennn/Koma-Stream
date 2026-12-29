// What Node is missing on an iPhone. iOS does not let an app compile code while
// it runs, so there is no WebAssembly, and Node's own fetch is built on it. iOS
// also closes an app's network doors while the phone is locked.
import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';

const agents = { 'http:': new http.Agent({ keepAlive: true }), 'https:': new https.Agent({ keepAlive: true }) };
const unpack = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress };

function exchange(url, method, headers, body, signal, second = false) {
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).request(url, { method, headers, signal, agent: agents[url.protocol] }, resolve);
    req.on('error', error => {
      // A kept connection the other side had already closed: that says nothing about the request.
      if (!second && req.reusedSocket && error.code === 'ECONNRESET') resolve(exchange(url, method, headers, body, signal, true));
      else reject(error);
    });
    req.end(body || undefined);
  });
}

export async function phoneFetch(input, init = {}) {
  const request = new Request(input, init);
  const signal = init.signal || undefined, redirect = init.redirect || 'follow';
  signal?.throwIfAborted();
  let { method } = request, url = new URL(request.url), body = request.body ? Buffer.from(await request.arrayBuffer()) : null;
  if (!agents[url.protocol]) throw new TypeError('fetch failed');
  const headers = { accept: '*/*', 'user-agent': 'node', 'accept-encoding': 'gzip, deflate, br', ...Object.fromEntries(request.headers) };
  try {
    for (let hops = 0; ; hops++) {
      if (body) headers['content-length'] = String(body.length);
      const res = await exchange(url, method, headers, body, signal);
      const { statusCode: status } = res, to = [301, 302, 303, 307, 308].includes(status) && res.headers.location;
      if (to && redirect !== 'manual') {
        res.resume();
        if (redirect === 'error' || hops === 20) throw new Error('unexpected redirect');
        const next = new URL(to, url);
        if (!agents[next.protocol]) throw new Error('bad redirect');
        if (next.origin !== url.origin) for (const name of ['authorization', 'cookie', 'host']) delete headers[name];
        if (status === 303 ? method !== 'HEAD' : status < 303 && method === 'POST') {
          method = 'GET'; body = null;
          for (const name of ['content-length', 'content-type']) delete headers[name];
        }
        url = next;
        continue;
      }
      const list = new Headers();
      for (let i = 0; i < res.rawHeaders.length; i += 2) list.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
      const empty = method === 'HEAD' || [204, 205, 304].includes(status);
      if (empty) res.resume();
      const decode = !empty && unpack[String(res.headers['content-encoding'] || '').toLowerCase()]?.();
      if (decode) res.on('error', error => decode.destroy(error)).pipe(decode).on('close', () => res.destroy());
      const answer = new Response(empty ? null : Readable.toWeb(decode || res), { status, statusText: res.statusMessage, headers: list });
      Object.defineProperties(answer, { url: { value: url.href }, redirected: { value: hops > 0 } });
      return answer;
    }
  } catch (cause) {
    if (signal?.aborted) throw signal.reason;
    throw Object.assign(new TypeError('fetch failed'), { cause });
  }
}

/* ---------- doors ---------- */

const doors = new Map(); // server -> the address it answered on
const listen = http.Server.prototype.listen;

export function rememberDoors() {
  http.Server.prototype.listen = function (...args) {
    this.once('listening', () => doors.set(this, this.address()));
    return listen.apply(this, args);
  };
}

/** Opens every door again on the address the apps already know. */
export async function reopenDoors() {
  for (const [server, { port, address }] of [...doors]) {
    if (!server.listening) { doors.delete(server); continue; } // closed on purpose
    await new Promise(done => {
      // Open connections do not have to end first: close() only waits for them to say so.
      server.close();
      server.once('listening', done);
      server.once('error', done);
      listen.call(server, port, address);
    });
  }
}

/** A clock that jumped means that iOS had put the app to sleep. */
export function watchSleep(every = 1000) {
  let last = Date.now();
  setInterval(() => {
    const slept = Date.now() - last > every + 4000;
    last = Date.now();
    if (slept) reopenDoors();
  }, every);
}
