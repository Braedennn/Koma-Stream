// The /announce command: Discord calls this address when it is used, so no bot has
// to stay online. The message is saved as announcement.json in a repository of its
// own, where every Koma app reads it. Its key cannot reach Koma's code or releases.
import { createPublicKey, verify } from 'node:crypto';

const FILE = 'https://api.github.com/repos/Braedennn/Koma-Announcements/contents/announcement.json';
const env = name => process.env[name]?.trim() || '';
const admins = () => env('KOMA_DISCORD_ADMINS').split(/[\s,]+/).filter(id => /^\d{15,20}$/.test(id));
const reply = content => Response.json({ type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } }); // 64: only the sender sees it

const COMMANDS = [
  { name: 'announce', description: 'Send a pop-up message to everyone who uses Koma' },
  { name: 'announce-clear', description: 'Stop showing the current announcement' },
].map(command => ({ ...command, type: 1, contexts: [0, 1], integration_types: [0], default_member_permissions: '0' }));

const input = (label, custom_id, style, max_length) => ({ type: 18, label, component: { type: 4, custom_id, style, max_length, required: true } });
const FORM = { type: 9, data: { custom_id: 'announce', title: 'Announcement for all Koma apps', components: [
  input('Title', 'title', 1, 120), input('Message', 'message', 2, 2000),
] } };

function signed(request, body) {
  const key = env('KOMA_DISCORD_PUBLIC_KEY'), signature = request.headers.get('x-signature-ed25519') || '';
  if (!/^[0-9a-f]{64}$/i.test(key) || !/^[0-9a-f]{128}$/i.test(signature)) return false;
  const publicKey = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(key, 'hex').toString('base64url') }, format: 'jwk' });
  return verify(null, Buffer.from((request.headers.get('x-signature-timestamp') || '') + body), publicKey, Buffer.from(signature, 'hex'));
}

/** Discord waits three seconds for an answer, so GitHub gets a little less. */
async function publish(content, message) {
  const signal = AbortSignal.timeout(2500);
  const headers = { Authorization: `Bearer ${env('KOMA_GITHUB_TOKEN')}`, Accept: 'application/vnd.github+json', 'User-Agent': 'Koma' };
  const current = await fetch(FILE, { headers, signal });
  if (!current.ok && current.status !== 404) throw new Error(`GitHub answered ${current.status}`);
  const sha = current.ok ? (await current.json()).sha : undefined;
  const saved = await fetch(FILE, { method: 'PUT', headers, signal,
    body: JSON.stringify({ message, sha, content: Buffer.from(`${JSON.stringify(content, null, 2)}\n`).toString('base64') }) });
  if (!saved.ok) throw new Error(`GitHub answered ${saved.status}`);
}

/** Which settings are filled in, never what they are. */
export function GET() {
  return Response.json({
    publicKey: !!env('KOMA_DISCORD_PUBLIC_KEY'), botToken: !!env('KOMA_DISCORD_BOT_TOKEN'),
    admins: admins().length, github: !!env('KOMA_GITHUB_TOKEN'),
  }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request) {
  const body = await request.text();
  if (!signed(request, body)) return new Response('Bad signature', { status: 401 });
  const interaction = JSON.parse(body);

  // Discord sends this when the address is saved: the moment to register the commands.
  if (interaction.type === 1) {
    const response = await fetch(`https://discord.com/api/v10/applications/${interaction.application_id}/commands`, {
      method: 'PUT', signal: AbortSignal.timeout(2500), body: JSON.stringify(COMMANDS),
      headers: { Authorization: `Bot ${env('KOMA_DISCORD_BOT_TOKEN')}`, 'Content-Type': 'application/json' },
    }).catch(error => ({ ok: false, status: error.message }));
    if (!response.ok) {
      console.error(`Discord did not take the commands: ${response.status}`);
      return new Response('Commands not registered', { status: 502 });
    }
    return Response.json({ type: 1 });
  }

  // Anyone may add a public bot to their own server, so the server's permissions are not enough.
  if (!admins().includes((interaction.member?.user || interaction.user)?.id)) return reply('You can’t send Koma announcements.');
  const name = interaction.data?.name || interaction.data?.custom_id;
  try {
    if (interaction.type === 2 && name === 'announce') return Response.json(FORM);
    if (interaction.type === 2 && name === 'announce-clear') {
      await publish({}, 'Clear the announcement');
      return reply('Done. Nobody new will see the announcement. It can take about 10 minutes.');
    }
    if (interaction.type === 5 && name === 'announce') {
      const values = Object.fromEntries(interaction.data.components.map(({ component }) => [component.custom_id, component.value.trim()]));
      if (!values.title || !values.message) return reply('The title and the message can’t be empty.');
      await publish({ id: String(Date.now()), title: values.title, message: values.message }, 'New announcement');
      return reply(`Sent. Koma apps that are open show it within about 10 minutes.\n\n**${values.title}**\n${values.message.slice(0, 1500)}`);
    }
  } catch (error) {
    console.error(`Announcement: ${error.message}`);
    return reply(`That didn’t go through (${error.message}). Try again in a moment.`);
  }
  return reply('Koma does not know this command.');
}
