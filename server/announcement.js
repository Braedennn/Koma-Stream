// A message from the developer to everyone who uses Koma. The /announce command in
// Discord (auth-service/api/discord.mjs) saves it, so sending one needs no release.
const SOURCE = process.env.KOMA_ANNOUNCEMENT_URL
  || 'https://raw.githubusercontent.com/Braedennn/Koma-Announcements/main/announcement.json';
const FRESH_MS = 60e3;

let last = { at: 0, value: {} };

export async function announcement() {
  if (Date.now() - last.at < FRESH_MS) return last.value;
  // A failed check keeps the previous answer: no internet is not worth an error here.
  last.at = Date.now();
  try {
    const response = await fetch(SOURCE, { signal: AbortSignal.timeout(15000) });
    if (response.ok) {
      const { id, title, message } = await response.json();
      last.value = id && title ? { id: String(id), title: String(title).slice(0, 120), message: String(message || '').slice(0, 2000) } : {};
    }
  } catch { /* asked again later */ }
  return last.value;
}
