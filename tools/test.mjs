// Runs every Node test in one process: the server suite plus the public-auth
// and sign-in integration checks. Keeping the file list here makes the command
// identical on Windows, macOS and Linux.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const tests = [];
for (const name of readdirSync('server').sort()) {
  if (name.endsWith('.test.js')) tests.push(`server/${name}`);
}
for (const name of readdirSync('tools').sort()) {
  if (name.endsWith('.test.mjs')) tests.push(`tools/${name}`);
}
if (tests.length === 0) throw new Error('No tests found');
const result = spawnSync(process.execPath, ['--test', ...tests], { stdio: 'inherit' });
process.exit(result.status ?? 1);
