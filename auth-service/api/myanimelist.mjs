// MyAnimeList needs the application secret to redeem a code and to refresh a
// session. The registered browser callback still goes to Koma.
const callback = 'http://localhost:4000/auth/myanimelist';
const text = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;

export default async function exchange(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const id = process.env.KOMA_MAL_CLIENT_ID?.trim();
  const secret = process.env.KOMA_MAL_CLIENT_SECRET?.trim();
  const fail = (status, error) => res.status(status).json({ error });
  if (!id || !secret) return fail(503, 'MyAnimeList sign-in is not configured.');
  if (req.method === 'GET') return res.status(200).json({ clientId: id, redirectUri: callback, flow: 'code' });
  if (req.method !== 'POST') return fail(405, 'Use POST.');
  if (req.headers.origin || req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') {
    return fail(400, 'Expected a Koma authorization request.');
  }
  const body = req.body;
  const refresh = body?.grant_type === 'refresh_token';
  const valid = body?.client_id === id && (refresh
    ? text(body.refresh_token, 8192)
    : body.grant_type === 'authorization_code' && body.redirect_uri === callback
      && text(body.code, 8192) && text(body.code_verifier, 128));
  if (!valid) return fail(400, 'Invalid MyAnimeList authorization request.');
  try {
    const response = await fetch('https://myanimelist.net/v1/oauth2/token', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ client_id: id, client_secret: secret, grant_type: body.grant_type,
        ...(refresh ? { refresh_token: body.refresh_token }
          : { redirect_uri: callback, code: body.code, code_verifier: body.code_verifier }) }),
    });
    if (!response.ok) return response.status === 400 || response.status === 401
      ? fail(400, 'MyAnimeList declined the sign-in. Please start sign-in again.')
      : fail(502, 'MyAnimeList is temporarily unavailable.');
    const data = await response.json();
    if (!text(data.access_token, 8192)) return fail(502, 'MyAnimeList did not complete sign-in.');
    return res.status(200).json({ access_token: data.access_token, refresh_token: data.refresh_token, expires_in: Number(data.expires_in) || 3600 });
  } catch {
    return fail(502, 'MyAnimeList could not be reached. Please try again.');
  }
}
