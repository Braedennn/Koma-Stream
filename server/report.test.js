import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createExchangeServer } from '../auth-service/server.mjs';

test('a report reaches the channel as plain text, and the channel stays private', async () => {
  const realFetch = globalThis.fetch, posts = [];
  const service = createExchangeServer().listen(0, '127.0.0.1');
  await once(service, 'listening');
  const url = `http://127.0.0.1:${service.address().port}/api/report`;
  globalThis.fetch = async (to, init) => {
    if (!String(to).startsWith('https://discord.com/')) return realFetch(to, init);
    posts.push(JSON.parse(init.body));
    return new Response(null, { status: 204 });
  };
  const send = (body, headers = {}) => realFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  try {
    delete process.env.KOMA_DISCORD_WEBHOOK;
    assert.equal((await send({ note: 'x' })).status, 503);
    process.env.KOMA_DISCORD_WEBHOOK = 'https://evil.example/api/webhooks/1/a';
    assert.equal((await send({ note: 'x' })).status, 503, 'only Discord may be posted to');
    process.env.KOMA_DISCORD_WEBHOOK = 'https://discord.com/api/webhooks/1/secret';
    assert.doesNotMatch(await (await realFetch(url)).text(), /secret/);

    // Koma's own server adds the version and forwards only the listed fields.
    process.env.KOMA_ANILIST_EXCHANGE_URL = url.replace('report', 'anilist');
    const { sendReport } = await import('./report.js');
    await sendReport({ title: 'Zero Believers', id: 205896, episode: 12, audio: 'Dub (en)', error: 'Couldn’t get a stream', note: '```@everyone', token: 'private' }, '1.15.0');
    assert.equal(posts.length, 1);
    const text = JSON.stringify(posts[0]);
    assert.deepEqual(posts[0].allowed_mentions, { parse: [] });
    assert.match(text, /1\.15\.0/);
    assert.match(text, /anilist\.co\/anime\/205896/);
    assert.doesNotMatch(text, /private/);
    assert.equal(posts[0].embeds[0].fields.find(f => f.name === 'What they wrote').value.split('```').length, 3, 'the text cannot leave its block');

    assert.equal((await send({ note: '' })).status, 400);
    assert.equal((await send({ note: 'x' }, { Origin: 'https://evil.example' })).status, 400);
    const more = [];
    for (let i = 0; i < 6; i++) more.push((await send({ note: `again ${i}` })).status);
    assert.equal(more.at(-1), 429);
  } finally {
    globalThis.fetch = realFetch;
    service.close();
  }
});
