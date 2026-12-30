// Local television profiles. Selection happens in bootstrap.js before any
// account, library, player, or search module is allowed to read its storage.
const MANIFEST_KEY = 'koma.tv.profiles.v1';
const SESSION_KEY = 'koma.tv.profile.session';
const LAST_KEY = 'koma.tv.profile.last';
const PENDING_KEY = 'koma.oauth.pending';
const PROFILE_PREFIX = 'koma.tv.profile.';
const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const PIN_ITERATIONS = 60000;
const MAX_PROFILES = 8;

export const PROFILE_CONTENT_KEYS = Object.freeze([
  'koma.v1', 'koma.shelf.v1', 'koma.progress', 'koma.continue.v1',
  'koma.continue.remote.v1', 'koma.journal.v1', 'koma.take.v1', 'koma.manga.v1',
  'koma.hidden.v1',
]);
export const PROFILE_STORAGE_KEYS = Object.freeze([
  ...PROFILE_CONTENT_KEYS,
  'koma.tv.recent-searches', 'koma.anilist', 'koma.myanimelist',
  'koma.sync.queue', 'koma.sync.queue.myanimelist', 'koma.account.provider',
  'koma.opensubtitles', 'koma.player', 'koma.audio', 'koma.dub', 'koma.previews',
]);

export const profilesEnabled = () => {
  try { return window.KomaAndroid?.isTv?.() === true; } catch { return false; }
}
const enabled = profilesEnabled();
let activeId = '';

const cleanName = value => String(value || '').trim().replace(/\s+/g, ' ').slice(0, 32);
const publicProfile = profile => profile ? { id: profile.id, name: profile.name, locked: !!profile.pin } : null;
const prefixFor = id => `${PROFILE_PREFIX}${id}.`;
const idForKey = key => {
  const match = /^koma\.tv\.profile\.([A-Za-z0-9_-]{8,64})\.koma\./.exec(String(key || ''));
  return match?.[1] || '';
};

export function profileBaseKey(key) {
  const value = String(key || '');
  const id = idForKey(value);
  return id ? value.slice(prefixFor(id).length) : value;
}

export function profileKey(base) {
  if (!enabled) return base;
  if (!activeId) throw new Error('Choose a TV profile before opening Koma.');
  return `${prefixFor(activeId)}${base}`;
}

function makeId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
}

function readManifest() {
  const raw = localStorage.getItem(MANIFEST_KEY);
  if (raw === null) return null;
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error('The TV profile directory is damaged. Koma left all profile data untouched.'); }
  if (!data || data.version !== 1 || !Array.isArray(data.profiles)) {
    throw new Error('The TV profile directory is not supported. Koma left all profile data untouched.');
  }
  const ids = new Set();
  const profiles = data.profiles.map(profile => {
    if (!profile || !ID_PATTERN.test(profile.id) || ids.has(profile.id) || !cleanName(profile.name)) {
      throw new Error('The TV profile directory contains an invalid profile. Koma left all profile data untouched.');
    }
    ids.add(profile.id);
    return { id: profile.id, name: cleanName(profile.name), ...(profile.pin ? { pin: profile.pin } : {}) };
  });
  return { version: 1, profiles };
}

function writeManifest(manifest) {
  const raw = JSON.stringify(manifest);
  localStorage.setItem(MANIFEST_KEY, raw);
  if (localStorage.getItem(MANIFEST_KEY) !== raw) throw new Error('Koma could not save the TV profile directory. Your existing data is still in place.');
}

function pendingRecord() {
  try { return JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null'); } catch { return null; }
}

export async function prepareProfiles() {
  if (!enabled) return null;
  let manifest = readManifest();
  if (manifest) return manifest;

  // The first profile inherits the pre-profile TV installation. Copy and verify
  // every value before committing the directory; only then remove legacy keys.
  const profile = { id: makeId(), name: 'Me' };
  const prefix = prefixFor(profile.id);
  const copied = [];
  for (const key of PROFILE_STORAGE_KEYS) {
    const value = localStorage.getItem(key);
    if (value === null) continue;
    const target = `${prefix}${key}`;
    const previous = localStorage.getItem(target);
    if (previous !== null && previous !== value) throw new Error(`Koma could not migrate ${key} without overwriting profile data.`);
    localStorage.setItem(target, value);
    if (localStorage.getItem(target) !== value) throw new Error(`Koma could not verify the migrated ${key}.`);
    copied.push(key);
  }
  manifest = { version: 1, profiles: [profile] };
  writeManifest(manifest);
  for (const key of copied) localStorage.removeItem(key);
  return manifest;
}

export function listProfiles() {
  if (!enabled) return [];
  return (readManifest()?.profiles || []).map(publicProfile);
}

export const currentProfile = () => enabled ? publicProfile(readManifest()?.profiles.find(profile => profile.id === activeId)) : null;
export const lastProfileId = () => enabled ? localStorage.getItem(LAST_KEY) || '' : '';

export function selectProfile(id) {
  if (!enabled) return null;
  const profile = readManifest()?.profiles.find(item => item.id === id);
  if (!profile) throw new Error('That TV profile no longer exists.');
  activeId = id;
  sessionStorage.setItem(SESSION_KEY, id);
  localStorage.setItem(LAST_KEY, id);
  return publicProfile(profile);
}

export function resumeProfile() {
  if (!enabled) return null;
  const params = new URLSearchParams(location.search);
  if (params.get('profiles') === '1') return null;
  const manifest = readManifest();
  const sessionId = sessionStorage.getItem(SESSION_KEY);
  if (manifest?.profiles.some(profile => profile.id === sessionId)) return selectProfile(sessionId);

  // A callback may resume only the profile that initiated its transaction. An
  // upgrade's single pre-profile transaction belongs to the migrated profile.
  if (!/^\/auth\/(anilist|myanimelist)\/?$/.test(location.pathname)) return null;
  const pending = pendingRecord();
  if (!pending || pending.provider !== location.pathname.split('/')[2]) return null;
  let id = pending.profileId || '';
  if (!id && manifest?.profiles.length === 1) {
    id = manifest.profiles[0].id;
    pending.profileId = id;
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  }
  return manifest?.profiles.some(profile => profile.id === id) ? selectProfile(id) : null;
}

function assertName(manifest, name, exceptId = '') {
  const clean = cleanName(name);
  if (!clean) throw new Error('Enter a profile name.');
  if (manifest.profiles.some(profile => profile.id !== exceptId && profile.name.toLowerCase() === clean.toLowerCase())) {
    throw new Error('Another profile already uses that name.');
  }
  return clean;
}

function bytesToHex(bytes) {
  return [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join('');
}

async function derivePin(pin, saltHex, iterations) {
  const salt = new Uint8Array((saltHex.match(/../g) || []).map(value => parseInt(value, 16)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return bytesToHex(bits);
}

async function pinRecord(pin) {
  if (!/^\d{4}$/.test(pin)) throw new Error('Use exactly four digits for the PIN.');
  const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  return { algorithm: 'PBKDF2-SHA-256', iterations: PIN_ITERATIONS, salt, hash: await derivePin(pin, salt, PIN_ITERATIONS) };
}

export async function verifyProfilePin(id, pin) {
  const profile = readManifest()?.profiles.find(item => item.id === id);
  if (!profile?.pin || !/^\d{4}$/.test(pin)) return false;
  const { algorithm, iterations, salt, hash } = profile.pin;
  if (algorithm !== 'PBKDF2-SHA-256' || !Number.isInteger(iterations) || iterations < 10000 || iterations > 500000
      || !/^[\da-f]{32}$/i.test(salt || '') || !/^[\da-f]{64}$/i.test(hash || '')) return false;
  const candidate = await derivePin(pin, salt, iterations);
  let difference = 0;
  for (let i = 0; i < hash.length; i++) difference |= candidate.charCodeAt(i) ^ hash.charCodeAt(i);
  return candidate.length === hash.length && difference === 0;
}

export async function createProfile(name, pin = '') {
  const manifest = readManifest();
  if (!manifest) throw new Error('The TV profile directory is not ready.');
  if (manifest.profiles.length >= MAX_PROFILES) throw new Error(`Koma supports up to ${MAX_PROFILES} profiles.`);
  const profile = { id: makeId(), name: assertName(manifest, name) };
  if (pin) profile.pin = await pinRecord(pin);
  manifest.profiles.push(profile);
  writeManifest(manifest);
  return publicProfile(profile);
}

export function renameProfile(id, name) {
  const manifest = readManifest();
  const profile = manifest?.profiles.find(item => item.id === id);
  if (!profile) throw new Error('That TV profile no longer exists.');
  profile.name = assertName(manifest, name, id);
  writeManifest(manifest);
  return publicProfile(profile);
}

export async function setProfilePin(id, pin = '') {
  const manifest = readManifest();
  const profile = manifest?.profiles.find(item => item.id === id);
  if (!profile) throw new Error('That TV profile no longer exists.');
  if (pin) profile.pin = await pinRecord(pin); else delete profile.pin;
  writeManifest(manifest);
  return publicProfile(profile);
}

export function deleteProfile(id) {
  const manifest = readManifest();
  if (!manifest?.profiles.some(profile => profile.id === id)) return false;
  manifest.profiles = manifest.profiles.filter(profile => profile.id !== id);
  writeManifest(manifest);
  const prefix = prefixFor(id);
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(prefix)) keys.push(key);
  }
  for (const key of keys) localStorage.removeItem(key);
  if (localStorage.getItem(LAST_KEY) === id) localStorage.removeItem(LAST_KEY);
  if (sessionStorage.getItem(SESSION_KEY) === id) sessionStorage.removeItem(SESSION_KEY);
  const pending = pendingRecord();
  if (pending?.profileId === id) sessionStorage.removeItem(PENDING_KEY);
  if (activeId === id) activeId = '';
  return true;
}

function clearSession() {
  sessionStorage.removeItem(SESSION_KEY);
  activeId = '';
}

export function switchProfiles() {
  if (!enabled) return;
  clearSession();
  location.replace('/?tv=1&profiles=1');
}

export function editCurrentProfile() {
  if (!enabled || !activeId) return;
  location.replace('/?tv=1&profileEdit=1');
}

export function deleteCurrentProfile() {
  if (!enabled || !activeId) return;
  location.replace('/?tv=1&profileDelete=1');
}

if (enabled) {
  window.komaProfiles = {
    key: profileKey,
    baseKey: profileBaseKey,
    current: currentProfile,
    list: listProfiles,
    switch: switchProfiles,
    edit: editCurrentProfile,
    remove: deleteCurrentProfile,
  };
}
