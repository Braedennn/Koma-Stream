// "Report a problem": hands a report to the small Koma service that posts it to
// the developer's Discord channel. Only what is listed here is sent.
import { reportUrl } from './auth.js';
import { recentFailures } from './streaming.js';

const wrong = (message, status) => Object.assign(new Error(message), { status });

export async function sendReport(body, version) {
  const url = reportUrl();
  if (!url) throw wrong('This copy of Koma has nowhere to send reports.', 503);
  const pick = Object.fromEntries(['title', 'id', 'episode', 'audio', 'error', 'note', 'app']
    .map(key => [key, String(body?.[key] ?? '').slice(0, 1000)]));
  let response;
  try {
    response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...pick, version, log: recentFailures().join('\n') }),
    });
  } catch { throw wrong('The report could not be sent. Check the internet connection and try again.', 502); }
  if (!response.ok) throw wrong((await response.json().catch(() => ({}))).error || 'The report could not be sent. Try again later.', response.status);
  return { ok: true };
}
