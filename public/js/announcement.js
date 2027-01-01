// Shows the developer's announcement once, on top of the page, until OK is pressed.
// The Windows app runs this file too, so it imports nothing.
const NOTICE_KEY = 'koma.announcement';
const NOTICE_MS = 5 * 60e3;

export function initAnnouncements() {
  let shown = '';
  // Never over an episode or a manga chapter: it waits until the viewer leaves the page.
  const busy = () => /^\/(?:watch|read)\//.test(location.pathname)
    || document.querySelector('#koma-player, html.manga-reader-open');

  async function check() {
    if (busy()) return;
    const response = await fetch('/api/announcement');
    const { id, title, message } = response.ok ? await response.json() : {};
    // `shown` covers a panel closed with Back: that one returns at the next start, not in five minutes.
    if (!id || id === shown || localStorage.getItem(NOTICE_KEY) === id || busy()) return;
    shown = id;
    document.querySelector('#announcement')?.remove();
    const panel = document.createElement('dialog');
    panel.className = 'modal';
    panel.id = 'announcement';
    panel.setAttribute('aria-labelledby', 'announcement-title');
    panel.innerHTML = `<div class="modal-body"><h2 id="announcement-title"></h2><p></p>
      <div class="modal-actions"><button class="btn btn-primary" type="button" autofocus>OK</button></div></div>`;
    panel.querySelector('h2').textContent = title;
    panel.querySelector('p').textContent = message;
    panel.querySelector('button').addEventListener('click', () => {
      localStorage.setItem(NOTICE_KEY, id);
      panel.close();
    });
    panel.addEventListener('cancel', e => e.preventDefault()); // a stray click or Escape is not an OK
    panel.addEventListener('close', () => panel.remove());
    document.body.append(panel);
    panel.showModal();
  }

  const look = () => check().catch(() => {});
  setTimeout(look, 2000);
  setInterval(look, NOTICE_MS);
  addEventListener('koma:route', () => setTimeout(look, 1000)); // the new page is in by then
}
