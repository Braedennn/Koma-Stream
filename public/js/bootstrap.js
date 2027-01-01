// Profile selection is a boot boundary, not a view: provider sessions and local
// libraries are read by module initializers, so main.js loads only afterwards.
import { prepareProfiles, profilesEnabled, resumeProfile } from './profiles.js';
import { chooseProfile } from './profile-picker.js';
import { initAnnouncements } from './announcement.js';

async function start() {
  if (profilesEnabled()) {
    await prepareProfiles();
    let selected = resumeProfile();
    const params = new URLSearchParams(location.search);
    if (selected && params.get('profileEdit') === '1') selected = await chooseProfile({ editId: selected.id });
    else if (selected && params.get('profileDelete') === '1') selected = await chooseProfile({ editId: selected.id, initialView: 'delete' });
    else if (!selected) selected = await chooseProfile();
    if (!selected) throw new Error('Choose a TV profile to continue.');
    if (location.pathname === '/' && (params.has('profiles') || params.has('profileEdit') || params.has('profileDelete'))) {
      history.replaceState(null, '', '/?tv=1');
    }
  }
  await import('./main.js');
}

start().catch(error => {
  console.error(error);
  const tv = profilesEnabled();
  if (tv) document.documentElement.classList.add('tv-profile-open');
  const root = document.createElement('main');
  root.className = 'tv-profiles';
  const panel = document.createElement('section');
  panel.className = 'tv-profile-panel compact';
  const title = document.createElement('h1');
  title.textContent = tv ? 'Koma could not open TV profiles' : 'Koma could not start';
  const note = document.createElement('p');
  note.className = 'tv-profile-sub';
  note.textContent = error?.message || 'Profile storage is unavailable.';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'btn btn-primary tv-focus';
  retry.textContent = 'Try again';
  retry.addEventListener('click', () => location.reload());
  const actions = document.createElement('div');
  actions.className = 'tv-profile-actions';
  actions.appendChild(retry);
  panel.append(title, note, actions);
  root.appendChild(panel);
  document.body.appendChild(root);
  retry.focus();
  if (tv) window.__komaTv = { key: key => { if (key === 'center') retry.click(); return true; }, back: () => true, menu: () => true };
}).finally(initAnnouncements); // also when Koma could not start: that is when a message matters most
