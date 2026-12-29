// The "Report a problem" window. The Windows app runs this file too.
import { $, esc, icon } from './ui.js';

/** about: { title, id, episode, audio, error }; send(report) rejects with a readable message. */
export function openReport(about, send) {
  let dlg = $('#report');
  if (!dlg) {
    dlg = Object.assign(document.createElement('dialog'), { id: 'report', className: 'modal' });
    dlg.setAttribute('aria-labelledby', 'report-title');
    document.body.append(dlg);
  }
  const what = [about.title, about.episode && `episode ${about.episode}`, about.audio].filter(Boolean).join(' · ');
  dlg.innerHTML = `<form class="modal-body">
    <header class="settings-head-top"><h2 id="report-title">Report a problem</h2>
      <button class="icon-btn" type="button" data-report-close aria-label="Close">${icon('x')}</button></header>
    ${what ? `<p><b>${esc(what)}</b></p>` : ''}${about.error ? `<p class="fine">${esc(about.error)}</p>` : ''}
    <textarea rows="4" maxlength="800" aria-label="What went wrong" placeholder="${about.error ? 'Anything to add? (optional)' : 'What went wrong?'}"${about.error ? '' : ' required'}></textarea>
    <p class="fine">This goes to Koma’s developer with the app version and the last failed streams. No account or personal details are sent.</p>
    <p role="status" hidden></p>
    <div class="modal-actions"><button class="btn btn-primary" type="submit">Send report</button></div>
  </form>`;
  const form = $('form', dlg), status = $('[role="status"]', dlg), button = $('[type="submit"]', dlg);
  dlg.onclick = e => { if (e.target === dlg || e.target.closest('[data-report-close]')) dlg.close(); };
  form.onsubmit = async e => {
    e.preventDefault();
    button.disabled = true;
    status.hidden = false;
    status.textContent = 'Sending…';
    try {
      await send({ ...about, note: $('textarea', form).value });
      status.textContent = 'Sent. Thank you, this helps get it fixed.';
      button.hidden = true;
    } catch (error) {
      status.textContent = error.message;
      button.disabled = false;
    }
  };
  if (!dlg.open) dlg.showModal();
  // On a television a focused text box opens the on-screen keyboard over the window.
  (about.error ? button : $('textarea', dlg)).focus();
}

export async function sendReport(report) {
  const app = document.documentElement.classList.contains('tv') ? 'Android TV' : window.KomaAndroid?.ios ? 'iPhone' : window.KomaAndroid ? 'Android phone' : window.koma?.platform || 'Browser';
  const r = await fetch('/api/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...report, app }) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'The report could not be sent.');
}
