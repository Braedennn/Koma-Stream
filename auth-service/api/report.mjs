// Problem reports from Koma, passed on to a Discord channel. The channel's
// webhook address stays here: whoever has it can post to the channel or delete it.
const text = (value, max) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, max) : '');
// Everything in a report was typed or sent by a stranger, so it is shown as plain text.
const block = value => `\`\`\`\n${value.replaceAll('`', 'ˋ')}\n\`\`\``;

// ponytail: counted per running copy of this function; a store shared by all copies if anyone floods the channel.
const WINDOW = 10 * 60e3, PER_SENDER = 5, IN_ALL = 60;
let sent = [];
function tooMany(sender, now = Date.now()) {
  sent = sent.filter(x => now - x.at < WINDOW);
  if (sent.length >= IN_ALL || sent.filter(x => x.sender === sender).length >= PER_SENDER) return true;
  sent.push({ sender, at: now });
  return false;
}

export default async function report(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const fail = (status, error) => res.status(status).json({ error });
  const hook = process.env.KOMA_DISCORD_WEBHOOK?.trim() || '';
  const ready = /^https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(hook);
  if (req.method === 'GET') return res.status(200).json({ configured: ready });
  if (req.method !== 'POST') return fail(405, 'Use POST.');
  if (!ready) return fail(503, 'Problem reports are not set up yet.');
  if (req.headers.origin || req.headers['content-type']?.split(';')[0] !== 'application/json') return fail(400, 'Expected a Koma report.');
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const error = text(body.error, 900), note = text(body.note, 900), log = text(body.log, 1000);
  if (!error && !note) return fail(400, 'The report is empty.');
  if (tooMany(String(req.headers['x-forwarded-for'] || '').split(',')[0])) return fail(429, 'That is a lot of reports. Try again in ten minutes.');
  const id = /^\d{1,8}$/.test(body.id) ? body.id : '';
  const field = (name, value, inline = true) => (value ? [{ name, value, inline }] : []);
  try {
    const response = await fetch(hook, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'Koma reports', allowed_mentions: { parse: [] },
        embeds: [{
          title: text(body.title, 200) || 'Koma', ...(id ? { url: `https://anilist.co/anime/${id}` } : {}),
          color: 0xe5484d, timestamp: new Date().toISOString(),
          fields: [
            ...field('Episode', text(body.episode, 12)), ...field('Audio', text(body.audio, 30)),
            ...field('App', [text(body.app, 20), text(body.version, 20)].filter(Boolean).join(' ')),
            ...field('What they wrote', note && block(note), false),
            ...field('Error', error && block(error), false),
            ...field('Last failed streams', log && block(log), false),
          ],
        }],
      }),
    });
    return response.ok ? res.status(200).json({ ok: true }) : fail(502, 'Discord did not take the report. Try again later.');
  } catch {
    return fail(502, 'Discord could not be reached. Try again later.');
  }
}
