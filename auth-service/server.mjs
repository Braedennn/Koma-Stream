// For a self-hosted deployment, proxy HTTPS /api/ to this loopback server.
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import anilist from './api/anilist.mjs';
import myanimelist from './api/myanimelist.mjs';
import report from './api/report.mjs';

const routes = { '/api/anilist': anilist, '/api/myanimelist': myanimelist, '/api/report': report };

export function createExchangeServer() {
  return createServer({ requestTimeout: 20000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    res.status = code => { res.statusCode = code; return res; };
    res.json = data => res.end(JSON.stringify(data));
    const exchange = Object.hasOwn(routes, req.url) && routes[req.url];
    if (!exchange) return res.status(404).json({ error: 'Not found' });
    try {
      if (req.method === 'POST') {
        let body = '';
        for await (const chunk of req.setEncoding('utf8')) {
          body += chunk;
          if (body.length > 32768) return res.status(413).json({ error: 'Request too large' });
        }
        req.body = req.headers['content-type']?.startsWith('application/json') ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body));
      }
      await exchange(req, res);
    } catch {
      if (!res.headersSent) res.status(400).json({ error: 'Invalid request' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.KOMA_ANILIST_CLIENT_ID || !process.env.KOMA_ANILIST_CLIENT_SECRET) {
    throw new Error('Configure KOMA_ANILIST_CLIENT_ID and KOMA_ANILIST_CLIENT_SECRET on the server.');
  }
  createExchangeServer().listen(Number(process.env.PORT || 4080), '127.0.0.1');
}
