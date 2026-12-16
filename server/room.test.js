import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lanAddresses, parseLanAddresses } from './room.js';

test('native Android LAN addresses take precedence over masked Node interfaces', () => {
  const previous = process.env.KOMA_LAN_ADDRESSES;
  try {
    process.env.KOMA_LAN_ADDRESSES = JSON.stringify(['192.168.0.212', '192.168.0.212', '10.0.0.8']);
    assert.deepEqual(lanAddresses(), ['192.168.0.212', '10.0.0.8']);
  } finally {
    if (previous === undefined) delete process.env.KOMA_LAN_ADDRESSES;
    else process.env.KOMA_LAN_ADDRESSES = previous;
  }
});

test('native LAN addresses reject malformed, loopback, link-local, and non-IPv4 values', () => {
  assert.deepEqual(parseLanAddresses(JSON.stringify([
    '192.168.1.20', '127.0.0.1', '169.254.1.2', '::1', '192.168.1.20', 42, null, 'example.com',
  ])), ['192.168.1.20']);
  assert.deepEqual(parseLanAddresses('{bad json'), []);
  assert.deepEqual(parseLanAddresses('{"address":"192.168.1.20"}'), []);
});
