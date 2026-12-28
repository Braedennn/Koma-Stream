import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import '../public/js/captions.js';

const { cueTop, cueBox } = KomaCaptions;

test('ordinary captions sit at the bottom and placed signs keep their place', () => {
  assert.equal(cueTop({ line: 'auto', snapToLines: true }), null);
  assert.equal(cueTop({ line: -3, snapToLines: true }), null);
  assert.equal(cueTop({ line: 84, snapToLines: false }), null);
  assert.equal(cueTop({ line: 10, snapToLines: false }), 10);
  assert.equal(cueTop({ line: 0, snapToLines: true }), 0);
});

test('a cue keeps its sideways place inside the picture', () => {
  assert.deepEqual(cueBox({ position: 'auto', align: 'center' }), [0, 100]);
  assert.deepEqual(cueBox({ position: 50, align: 'center' }), [0, 100]);
  assert.deepEqual(cueBox({ position: 30, align: 'center' }), [0, 60]);
  assert.deepEqual(cueBox({ position: 20, align: 'start' }), [20, 80]);
  assert.deepEqual(cueBox({ position: 60, align: 'end' }), [0, 60]);
});

test('the Windows bridge defines everything the shared controllers import', () => {
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const shared = ['room', 'icons', 'preview'].map(name => read(`public/js/${name}.js`));
  const bridge = read('rust/assets/integrations.js');
  const scope = [bridge, ...shared].join('\n');
  for (const [, names] of shared.join('\n').matchAll(/^import \{([^}]+)\}/gm)) {
    for (const name of names.split(',').map(part => part.trim())) {
      assert.ok(['const', 'let', 'function'].some(kind => scope.includes(`${kind} ${name} `) || scope.includes(`${kind} ${name}(`)), `${name} is missing`);
    }
  }
});
