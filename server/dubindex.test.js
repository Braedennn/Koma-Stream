import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

test('a catalogue that is down does not empty the dub list, and an emptied list is not used', async t => {
  // A copy of its own: the module keeps its list beside the server folder.
  const root = await mkdtemp(join(tmpdir(), 'koma-dub-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'package.json'), '{"type":"module"}');
  for (const dir of ['server/data', '.data']) await mkdir(join(root, dir), { recursive: true });
  for (const f of ['dubindex.js', 'backend-ports.js']) await copyFile(new URL(f, import.meta.url), join(root, 'server', f));
  const list = (at, ids) => JSON.stringify({ at, scanned: ids.length, v: 3, ids, names: [], countIds: {}, countNames: {} });
  const saved = join(root, '.data/dubindex.json');
  await writeFile(join(root, 'server/data/dubindex.json'), list(1000, [154587]));
  await writeFile(saved, list(2000, [])); // newer, but emptied by an older version

  t.mock.method(globalThis, 'fetch', async () => new Response('{"results":[]}'));
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn)); // no waiting between the pages
  t.mock.method(console, 'warn', () => {});
  const { ensureDubIndex, hasDub } = await import(pathToFileURL(join(root, 'server/dubindex.js')).href);
  const before = await readFile(saved, 'utf8');
  await ensureDubIndex();
  assert.ok(globalThis.fetch.mock.callCount() > 0);
  assert.equal(hasDub({ id: 154587 }), true);
  assert.equal(await readFile(saved, 'utf8'), before);
});
