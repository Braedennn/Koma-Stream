// The native TV profile gate has its own small remote navigator. Android sends
// remote keys here before the ordinary application and its TV module are loaded.
import {
  createProfile, currentProfile, deleteProfile, lastProfileId, listProfiles,
  renameProfile, selectProfile, setProfilePin, verifyProfilePin,
} from './profiles.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const colors = ['#d45b67', '#588bd4', '#8b67d4', '#3c9b83', '#d48b45', '#bb5f9d', '#668f3f', '#4b91a8'];
const colorFor = id => colors[[...id].reduce((sum, character) => sum + character.charCodeAt(0), 0) % colors.length];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export function chooseProfile({ editId = '', initialView = '' } = {}) {
  return new Promise(resolve => {
    let root;
    const directDelete = initialView === 'delete';
    let view = directDelete ? 'delete' : editId ? 'edit' : 'main';
    let draftName = '';
    let pin = '';
    let firstPin = '';
    let pinMode = '';
    let busy = false;
    let retryAt = 0;
    let failures = 0;
    let error = '';
    let closed = false;

    const profile = id => listProfiles().find(item => item.id === id);
    const active = () => profile(editId) || currentProfile();
    const errorHtml = () => `<p class="tv-profile-error" data-profile-error role="alert"${error ? '' : ' hidden'}>${esc(error)}</p>`;
    const logo = `<div class="tv-profile-brand"><span class="tv-profile-mark"><img src="/icon-mark.svg" alt=""></span><span>koma</span></div>`;

    function focusable() {
      return [...root.querySelectorAll('button:not([disabled]), input:not([disabled])')]
        .filter(element => !element.hidden && element.getClientRects().length);
    }

    function focusEl(element) {
      if (!element) return;
      root.querySelectorAll('.tv-focus').forEach(item => item.classList.remove('tv-focus'));
      element.classList.add('tv-focus');
      element.focus({ preventScroll: true });
      element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      try { window.KomaAndroid?.setTextEntry?.(element.matches('input')); } catch { /* browser QA */ }
    }

    function focusSoon(selector = '') {
      requestAnimationFrame(() => {
        if (closed) return;
        focusEl((selector && root.querySelector(selector)) || focusable()[0]);
      });
    }

    function move(direction) {
      const items = focusable();
      const current = document.activeElement;
      if (!items.includes(current)) { focusEl(items[0]); return; }
      const origin = current.getBoundingClientRect();
      const ox = origin.left + origin.width / 2;
      const oy = origin.top + origin.height / 2;
      let best = null;
      let bestScore = Infinity;
      for (const item of items) {
        if (item === current) continue;
        const rect = item.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const dx = x - ox;
        const dy = y - oy;
        const primary = direction === 'left' ? -dx : direction === 'right' ? dx : direction === 'up' ? -dy : dy;
        if (primary <= 4) continue;
        const secondary = direction === 'left' || direction === 'right' ? Math.abs(dy) : Math.abs(dx);
        const score = primary + secondary * 3;
        if (score < bestScore) { best = item; bestScore = score; }
      }
      if (best) focusEl(best);
    }

    function remoteKey(key) {
      if (closed) return true;
      if (['left', 'right', 'up', 'down'].includes(key)) move(key);
      else if (key === 'center' || key === 'enter') {
        const current = document.activeElement;
        if (current?.matches('button')) current.click();
        else if (current?.matches('input')) focusEl(current);
        else focusEl(focusable()[0]);
      } else if (key === 'back') goBack();
      return true;
    }

    const remote = { key: remoteKey, back: () => { goBack(); return true; }, menu: () => true };
    window.__komaTv = remote;

    function documentKey(event) {
      if (closed) return;
      const input = event.target?.matches?.('input');
      if (input && !['Escape', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      const keys = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', Enter: 'center', ' ': 'center', Escape: 'back' };
      const key = keys[event.key];
      if (!key) return;
      event.preventDefault();
      event.stopPropagation();
      remoteKey(key);
    }

    function pinPad() {
      const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(number => `<button type="button" class="tv-profile-key" data-digit="${number}">${number}</button>`).join('');
      return `<div class="tv-profile-pin-dots" aria-label="${pin.length} of 4 PIN digits entered">${[0, 1, 2, 3].map(index => `<i class="${index < pin.length ? 'on' : ''}"></i>`).join('')}</div>
        <div class="tv-profile-keypad">${digits}<button type="button" class="tv-profile-key secondary" data-pin-backspace aria-label="Delete last digit">⌫</button><button type="button" class="tv-profile-key" data-digit="0">0</button><button type="button" class="tv-profile-key secondary" data-pin-clear>Clear</button></div>`;
    }

    function render(focusSelector = '') {
      const profiles = listProfiles();
      let content = '';
      if (view === 'main') {
        content = `${logo}<section class="tv-profile-panel"><p class="tv-profile-kicker">YOUR SPACE, YOUR KOMA</p><h1>Who’s watching?</h1><p class="tv-profile-sub">Lists, progress, searches, settings, and provider sign-ins stay with each profile.</p>
          ${profiles.length ? `<div class="tv-profile-grid">${profiles.map(item => `<button type="button" class="tv-profile-card" data-profile-id="${item.id}" style="--profile-color:${colorFor(item.id)}"><span class="tv-profile-avatar">${esc(item.name.charAt(0).toUpperCase())}</span><span class="tv-profile-name">${esc(item.name)}</span>${item.locked ? '<span class="tv-profile-lock">PIN</span>' : ''}</button>`).join('')}</div>` : '<p class="tv-profile-empty">Create a profile to begin.</p>'}
          <div class="tv-profile-actions"><button type="button" class="btn btn-ghost" data-profile-add${profiles.length >= 8 ? ' disabled' : ''}>Add profile</button></div>${errorHtml()}</section>`;
        if (!focusSelector) {
          const last = lastProfileId();
          focusSelector = profiles.some(item => item.id === last) ? `[data-profile-id="${last}"]` : profiles.length ? `[data-profile-id="${profiles[0].id}"]` : '[data-profile-add]';
        }
      } else if (view === 'create') {
        content = `${logo}<section class="tv-profile-panel compact"><p class="tv-profile-kicker">NEW PROFILE</p><h1>Name this profile</h1><label class="tv-profile-field">Profile name<input data-profile-name type="text" maxlength="32" value="${esc(draftName)}" autocomplete="off" spellcheck="false"></label>${errorHtml()}<div class="tv-profile-actions"><button type="button" class="btn btn-primary" data-create-next>Continue</button><button type="button" class="btn btn-ghost" data-profile-back>Back</button></div></section>`;
        focusSelector ||= '[data-profile-name]';
      } else if (view === 'pin-choice') {
        content = `${logo}<section class="tv-profile-panel compact"><p class="tv-profile-kicker">${esc(draftName)}</p><h1>Protect this profile?</h1><p class="tv-profile-sub">A four-digit PIN keeps casual viewers out. You can add one now or later.</p>${errorHtml()}<div class="tv-profile-actions vertical"><button type="button" class="btn btn-primary" data-create-pin>Set a PIN</button><button type="button" class="btn btn-ghost" data-create-skip>No PIN — create profile</button><button type="button" class="btn btn-ghost" data-profile-back>Back</button></div></section>`;
        focusSelector ||= '[data-create-pin]';
      } else if (view === 'pin') {
        const titles = { unlock: `Unlock ${profile(editId)?.name || 'profile'}`, 'create-new': 'Create a four-digit PIN', 'create-confirm': 'Enter that PIN again', 'edit-new': 'Choose a new four-digit PIN', 'edit-confirm': 'Confirm the new PIN' };
        content = `${logo}<section class="tv-profile-panel pin-panel"><p class="tv-profile-kicker">${pinMode === 'unlock' ? 'PRIVATE PROFILE' : 'FOUR DIGITS'}</p><h1>${esc(titles[pinMode] || 'Enter PIN')}</h1>${pinPad()}${errorHtml()}<div class="tv-profile-actions"><button type="button" class="btn btn-ghost" data-profile-back>Back</button></div></section>`;
        focusSelector ||= '[data-digit="1"]';
      } else if (view === 'edit') {
        const item = active();
        if (!item) { view = 'main'; render(); return; }
        draftName = item.name;
        content = `${logo}<section class="tv-profile-panel compact"><p class="tv-profile-kicker">TV PROFILE</p><h1>Edit ${esc(item.name)}</h1><label class="tv-profile-field">Profile name<input data-profile-name type="text" maxlength="32" value="${esc(item.name)}" autocomplete="off" spellcheck="false"></label>${errorHtml()}<div class="tv-profile-actions vertical"><button type="button" class="btn btn-primary" data-edit-save>Save name</button><button type="button" class="btn btn-ghost" data-edit-pin>${item.locked ? 'Change PIN' : 'Add PIN'}</button>${item.locked ? '<button type="button" class="btn btn-ghost" data-edit-remove-pin>Remove PIN</button>' : ''}<button type="button" class="btn btn-ghost danger" data-edit-delete>Delete profile</button><button type="button" class="btn btn-ghost" data-profile-finish>Back to Koma</button></div></section>`;
        focusSelector ||= '[data-profile-name]';
      } else if (view === 'delete') {
        const item = active();
        content = `${logo}<section class="tv-profile-panel compact"><p class="tv-profile-kicker">DELETE PROFILE</p><h1>Delete ${esc(item?.name)}?</h1><p class="tv-profile-sub">This removes its local lists, watch history, searches, settings, and provider sign-ins from this TV. It does not change the provider’s online list.</p>${errorHtml()}<div class="tv-profile-actions"><button type="button" class="btn btn-primary danger" data-delete-confirm>Delete permanently</button><button type="button" class="btn btn-ghost" data-profile-back>Keep profile</button></div></section>`;
        focusSelector ||= '[data-profile-back]';
      }
      root.innerHTML = content;
      focusSoon(focusSelector);
    }

    function showError(message) {
      error = String(message || '');
      const element = root.querySelector('[data-profile-error]');
      if (element) { element.hidden = !error; element.textContent = error; }
    }

    function startPin(mode) {
      pin = '';
      firstPin = '';
      pinMode = mode;
      view = 'pin';
      error = '';
      render();
    }

    function updateDots() {
      const dots = root.querySelector('.tv-profile-pin-dots');
      if (!dots) return;
      dots.setAttribute('aria-label', `${pin.length} of 4 PIN digits entered`);
      [...dots.children].forEach((dot, index) => dot.classList.toggle('on', index < pin.length));
    }

    function finish(item) {
      const selected = selectProfile(item.id);
      closed = true;
      document.removeEventListener('keydown', documentKey, true);
      if (window.__komaTv === remote) delete window.__komaTv;
      try { window.KomaAndroid?.setTextEntry?.(false); } catch { /* browser QA */ }
      root.remove();
      document.documentElement.classList.remove('tv-profile-open');
      resolve(selected);
    }

    function goBack() {
      if (closed || busy) return;
      error = '';
      pin = '';
      firstPin = '';
      if (view === 'edit' || (view === 'delete' && directDelete)) { finish(active()); return; }
      if (view === 'delete') view = 'edit';
      else if (view === 'pin' && pinMode === 'unlock') view = 'main';
      else if (view === 'pin' && pinMode.startsWith('edit')) view = 'edit';
      else if (view === 'pin' && pinMode === 'create-confirm') { view = 'pin-choice'; }
      else if (view === 'pin') view = 'pin-choice';
      else if (view !== 'main') view = 'main';
      else {
        try { window.KomaAndroid?.exit?.(); } catch { /* browser QA */ }
        return;
      }
      render();
    }

    async function completePin() {
      if (busy) return;
      busy = true;
      showError(pinMode === 'unlock' ? 'Checking PIN…' : 'Saving PIN…');
      await wait(80);
      try {
        if (pinMode === 'unlock') {
          if (Date.now() < retryAt) return;
          if (await verifyProfilePin(editId, pin)) { finish(profile(editId)); return; }
          failures++;
          pin = '';
          if (failures >= 5) {
            retryAt = Date.now() + 2000;
            failures = 0;
            showError('Too many attempts. Try again in two seconds.');
            setTimeout(() => { if (!closed) { pin = ''; updateDots(); showError(''); } }, 2000);
          } else showError('Incorrect PIN. Try again.');
          updateDots();
          return;
        }
        if (pinMode.endsWith('-new')) {
          firstPin = pin;
          pin = '';
          pinMode = pinMode.replace('-new', '-confirm');
          error = '';
          render();
          return;
        }
        if (pin !== firstPin) {
          pin = '';
          firstPin = '';
          pinMode = pinMode.replace('-confirm', '-new');
          error = 'The PINs did not match. Enter a new PIN.';
          render();
          return;
        }
        if (pinMode === 'create-confirm') finish(await createProfile(draftName, pin));
        else finish(await setProfilePin(editId, pin));
      } catch (caught) {
        pin = '';
        showError(caught?.message || 'The PIN could not be saved.');
        updateDots();
      } finally {
        busy = false;
      }
    }

    root = document.createElement('main');
    root.className = 'tv-profiles';
    root.setAttribute('aria-label', 'TV profiles');
    document.documentElement.classList.add('tv-profile-open');
    document.body.appendChild(root);
    document.addEventListener('keydown', documentKey, true);
    root.addEventListener('click', async event => {
      const button = event.target.closest('button');
      if (!button || busy || Date.now() < retryAt) return;
      error = '';
      const profileButton = button.closest('[data-profile-id]');
      try {
        if (profileButton) {
          const item = profile(profileButton.dataset.profileId);
          if (!item) { render(); return; }
          if (item.locked) { editId = item.id; failures = 0; startPin('unlock'); }
          else finish(item);
          return;
        }
        if (button.hasAttribute('data-profile-add')) {
          draftName = `Profile ${listProfiles().length + 1}`;
          view = 'create';
          render();
        } else if (button.hasAttribute('data-create-next')) {
          draftName = root.querySelector('[data-profile-name]').value.trim().replace(/\s+/g, ' ').slice(0, 32);
          if (!draftName) { showError('Enter a profile name.'); return; }
          view = 'pin-choice';
          render();
        } else if (button.hasAttribute('data-create-skip')) {
          busy = true;
          finish(await createProfile(draftName));
        } else if (button.hasAttribute('data-create-pin')) startPin('create-new');
        else if (button.hasAttribute('data-edit-save')) {
          busy = true;
          finish(renameProfile(editId, root.querySelector('[data-profile-name]').value));
        } else if (button.hasAttribute('data-edit-pin')) startPin('edit-new');
        else if (button.hasAttribute('data-edit-remove-pin')) {
          busy = true;
          finish(await setProfilePin(editId));
        } else if (button.hasAttribute('data-edit-delete')) { view = 'delete'; render(); }
        else if (button.hasAttribute('data-delete-confirm')) {
          busy = true;
          deleteProfile(editId);
          location.replace('/?tv=1&profiles=1');
          return;
        } else if (button.hasAttribute('data-profile-finish')) finish(active());
        else if (button.hasAttribute('data-profile-back')) goBack();
        else if (button.hasAttribute('data-digit')) {
          if (pin.length >= 4) return;
          pin += button.dataset.digit;
          updateDots();
          if (pin.length === 4) await completePin();
        } else if (button.hasAttribute('data-pin-backspace')) { pin = pin.slice(0, -1); updateDots(); }
        else if (button.hasAttribute('data-pin-clear')) { pin = ''; updateDots(); }
      } catch (caught) {
        showError(caught?.message || 'That profile action did not finish.');
      } finally {
        busy = false;
      }
    });
    render();
  });
}
