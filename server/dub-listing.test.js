import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const built = fileURLToPath(new URL('../servers/anivault-scraper/dist/scrapers/anikoto.js', import.meta.url));

test('the guessed mirror never claims a dub the site does not list', { skip: !existsSync(built) && 'the streaming server is not built' }, async () => {
  const require = createRequire(built);
  const axios = require('axios');
  const list = type => `<div class="type"><label>${type}</label><li data-link-id="1">HD-1</li></div>`;
  let html = '';
  // Set before the scraper loads: its clients copy these defaults.
  axios.defaults.adapter = async config => {
    if (!html) throw new Error('site down');
    return { data: { result: html }, status: 200, statusText: 'OK', headers: {}, config };
  };
  const { getAnikotoServers } = require(built);
  const types = async ep => [...new Set((await getAnikotoServers(`show::${ep}::ids${ep}::1::1`)).map(s => s.type))].sort();

  html = list('Sub');
  assert.deepEqual(await types(12), ['sub'], 'no dub listed: Koma has to go back to the sub');
  html = list('Sub') + list('Dub');
  assert.deepEqual(await types(9), ['dub', 'sub']);
  html = '';
  assert.deepEqual(await types(3), ['dub', 'sub'], 'a list that did not load says nothing about the dub');
});
