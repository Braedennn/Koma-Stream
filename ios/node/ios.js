// Koma on an iPhone: what iOS needs, then the same starter as the Android app.

// Loading Node's network modules makes it prepare its own fetch, which ends the app
// when there is no WebAssembly. This one never gets ready, and nothing waits for it.
// It has to be there first, so everything else is imported after it.
globalThis.WebAssembly ??= { compile: () => new Promise(() => {}) };
const { phoneFetch, rememberDoors, watchSleep } = await import('./phone.js');

globalThis.fetch = phoneFetch;
rememberDoors();
watchSleep();
await import('./main.js');
