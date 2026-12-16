// Deploy only auth-service. The registered browser callback still goes to Koma.
const callback = 'http://localhost:4000/auth/anilist';

export default async function exchange(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const id = process.env.KOMA_ANILIST_CLIENT_ID?.trim();
  const secret = process.env.KOMA_ANILIST_CLIENT_SECRET?.trim();
  const fail = (status, error) => res.status(status).json({ error });
  if (!id || !secret) return fail(503, 'AniList sign-in is not configured.');
  if (req.method === 'GET') return res.status(200).json({ clientId: id, redirectUri: callback, flow: 'code' });
  if (req.method !== 'POST') return fail(405, 'Use POST.');
  if (req.headers.origin || req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') {
    return fail(400, 'Expected a Koma authorization request.');
  }
  const body = req.body;
  if (body?.client_id !== id || body.redirect_uri !== callback || body.grant_type !== 'authorization_code'
      || typeof body.code !== 'string' || !body.code.trim() || body.code.length > 8192) {
    return fail(400, 'Invalid AniList authorization request.');
  }
  try {
    const response = await fetch('https://anilist.co/api/v2/oauth/token', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ grant_type: 'authorization_code', client_id: id, client_secret: secret,
        redirect_uri: callback, code: body.code }),
    });
    if (!response.ok) return response.status === 400 || response.status === 401
      ? fail(400, 'AniList declined the code. Please start sign-in again.')
      : fail(502, 'AniList is temporarily unavailable.');
    const data = await response.json();
    if (typeof data.access_token !== 'string' || !data.access_token) return fail(502, 'AniList did not complete sign-in.');
    return res.status(200).json({ access_token: data.access_token, expires_in: Number(data.expires_in) || 31536000 });
  } catch {
    return fail(502, 'AniList could not be reached. Please try again.');
  }
}
