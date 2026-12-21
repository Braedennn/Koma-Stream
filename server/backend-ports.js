import { readFileSync } from 'node:fs';

// The standalone development launcher and web server run in separate shells.
// Packaged launchers supply their own URLs and never use development state.
let ports = {};
if (!process.env.KOMA_DESKTOP_BUNDLE && !process.env.KOMA_ANIVAULT_URL) {
  try {
    ports = JSON.parse(readFileSync(new URL('../servers/logs/ports.json', import.meta.url), 'utf8'));
  } catch { /* Manually started services use their default ports. */ }
}

function local(port, fallback) {
  return 'http://127.0.0.1:' + (Number.isInteger(port) && port >= fallback && port <= 65535 ? port : fallback);
}

export const streamingBase = process.env.KOMA_ANIVAULT_URL || local(ports?.stream, 3000);
export const catalogueBase = process.env.KOMA_ALLANIME_URL || local(ports?.catalogue, 8000);
