// For a self-hosted deployment, proxy HTTPS /api/anilist to this loopback server.
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import exchange from './api/anilist.mjs';

export function createExchangeServer() {
  return createServer({ requestTimeout: 20000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    res.status = code => { res.statusCode = code; return res; };
    res.json = data => res.end(JSON.stringify(data));
    if (req.url !== '/api/anilist') return res.status(404).json({ error: 'Not found' });
    try {
      if (req.method === 'POST') {
        let body = '';
        for await (const chunk of req.setEncoding('utf8')) {
          body += chunk;
          if (body.length > 32768) return res.status(413).json({ error: 'Request too large' });
        }
        req.body = Object.fromEntries(new URLSearchParams(body));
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
