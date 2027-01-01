import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { announcement } from './announcement.js';
import { GET, POST } from '../auth-service/api/discord.mjs';

const ADMIN = '123456789012345678';

test('only the owner can send an announcement from Discord, and the apps get it', async t => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  Object.assign(process.env, {
    KOMA_DISCORD_PUBLIC_KEY: Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('hex'),
    KOMA_DISCORD_BOT_TOKEN: 'bot-secret', KOMA_DISCORD_ADMINS: ADMIN, KOMA_GITHUB_TOKEN: 'github-secret',
  });
  let file = null, commands = null, github = 200;
  globalThis.fetch = async (url, init = {}) => {
    if (url.startsWith('https://discord.com/')) { commands = { url, list: JSON.parse(init.body), auth: init.headers.Authorization }; return new Response('[]'); }
    if (url.startsWith('https://raw.')) return new Response(file, { status: file ? 200 : 404 });
    assert.match(url, /repos\/Braedennn\/Koma-Announcements\/contents\/announcement\.json$/);
    if (github !== 200) return new Response('{}', { status: github });
    if (init.method !== 'PUT') return file ? Response.json({ sha: 'abc' }) : new Response('{}', { status: 404 });
    const body = JSON.parse(init.body);
    assert.equal(body.sha, file ? 'abc' : undefined);
    file = Buffer.from(body.content, 'base64').toString();
    return Response.json({});
  };
  const send = async (data, { tamper = '' } = {}) => {
    const body = JSON.stringify(data), stamp = '1700000000';
    const response = await POST(new Request('https://koma.example/api/discord', { method: 'POST', body: body + tamper, headers: {
      'x-signature-timestamp': stamp, 'x-signature-ed25519': sign(null, Buffer.from(stamp + body), privateKey).toString('hex') } }));
    return { status: response.status, body: response.ok ? await response.json() : null };
  };
  const submit = (user, title, message) => send({ type: 5, member: { user: { id: user } }, data: { custom_id: 'announce', components: [
    { type: 18, component: { type: 4, custom_id: 'title', value: title } }, { type: 18, component: { type: 4, custom_id: 'message', value: message } }] } });

  assert.equal((await send({ type: 1, application_id: '1' }, { tamper: ' ' })).status, 401);
  assert.equal((await POST(new Request('https://koma.example', { method: 'POST', body: '{"type":1}' }))).status, 401);
  assert.equal(commands, null);
  assert.deepEqual((await send({ type: 1, application_id: '42' })).body, { type: 1 });
  assert.match(commands.url, /applications\/42\/commands$/);
  assert.deepEqual(commands.list.map(c => c.name), ['announce', 'announce-clear']);

  // Someone who is an admin somewhere else gets nowhere.
  assert.equal((await send({ type: 2, member: { user: { id: '999999999999999999' }, permissions: '8' }, data: { name: 'announce' } })).body.type, 4);
  await submit('999999999999999999', 'Hi', 'spam');
  assert.equal(file, null);

  assert.equal((await send({ type: 2, user: { id: ADMIN }, data: { name: 'announce' } })).body.type, 9);
  const sent = await submit(ADMIN, 'Playback is broken', 'Line one\n# line two');
  assert.match(sent.body.data.content, /^Sent/);
  assert.equal(sent.body.data.flags, 64);
  const { id, ...shown } = await announcement();
  assert.deepEqual(shown, { title: 'Playback is broken', message: 'Line one\n# line two' });
  assert.match(id, /^\d+$/);

  github = 401;
  const failed = await submit(ADMIN, 'Second', 'text');
  assert.match(failed.body.data.content, /didn’t go through \(GitHub answered 401\)/);
  github = 200;
  await send({ type: 2, member: { user: { id: ADMIN } }, data: { name: 'announce-clear' } });
  assert.equal(file.trim(), '{}');
  assert.equal((await announcement()).id, id, 'asked again only after a minute');

  process.env.KOMA_DISCORD_ADMINS = '';
  assert.equal((await send({ type: 2, member: { user: {} }, data: { name: 'announce' } })).body.type, 4, 'nobody is allowed until someone is named');
  assert.doesNotMatch(await GET().text(), /secret/);
});
