// MyAnimeList's API does not allow the Android WebView's cross-origin requests.
// Keep the bearer token on this device and relay only the account routes Koma uses.
const API = 'https://api.myanimelist.net/v2';
const ROUTES = [
  { path: /^\/users\/@me$/, methods: new Set(['GET']) },
  { path: /^\/users\/@me\/animelist$/, methods: new Set(['GET']) },
  { path: /^\/anime\/[1-9]\d*\/my_list_status$/, methods: new Set(['PUT', 'DELETE']) },
];

function apiError(message, status) {
  return Object.assign(new Error(message), { status });
}

export async function requestMyAnimeList({ method = 'GET', path = '', search = '', authorization = '', contentType = '', body = null } = {}) {
  const route = ROUTES.find(item => item.path.test(path));
  if (!route) throw apiError('No such MyAnimeList endpoint.', 404);
  if (!route.methods.has(method)) throw apiError('That MyAnimeList method is not supported.', 405);
  if (search && !search.startsWith('?')) throw apiError('The MyAnimeList query was malformed.', 400);
  const token = String(authorization || '');
  if (!/^Bearer \S+$/.test(token) || token.length > 8192) {
    throw apiError('A MyAnimeList bearer token is required.', 401);
  }
  if (method === 'PUT' && String(contentType || '').split(';', 1)[0].trim().toLowerCase() !== 'application/x-www-form-urlencoded') {
    throw apiError('MyAnimeList list updates must be form encoded.', 415);
  }
  if (body && body.length > 32 * 1024) throw apiError('The MyAnimeList update is too large.', 413);

  const headers = { Accept: 'application/json', Authorization: token };
  if (method === 'PUT') headers['Content-Type'] = 'application/x-www-form-urlencoded';
  let response;
  let text;
  try {
    response = await fetch(API + path + search, {
      method,
      headers,
      body: method === 'PUT' ? body : undefined,
      signal: AbortSignal.timeout(20000),
    });
    text = await response.text();
  } catch (error) {
    throw apiError(`Couldn't reach MyAnimeList (${error.cause?.code || error.name}).`, 503);
  }
  return {
    status: response.status,
    body: text,
    retryAfter: response.headers.get('retry-after') || '',
  };
}
