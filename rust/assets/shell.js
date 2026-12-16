// Intercept presses before WebView autoscroll and the player's pointer handlers.
function blockBrowserAction(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
}
for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'auxclick', 'click', 'dblclick']) {
    addEventListener(type, event => {
        if (event.button === 1 || event.button === 2) blockBrowserAction(event);
    }, true);
}
for (const type of ['contextmenu', 'dragstart', 'dragenter', 'dragover', 'drop']) {
    addEventListener(type, event => {
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
        blockBrowserAction(event);
    }, true);
}

const header = () => document.querySelector('#top')?.classList.toggle('solid', scrollY > 30);
addEventListener('scroll', header, {passive:true});
addEventListener('koma:route', () => requestAnimationFrame(header));
addEventListener('keydown', e => {
    if (document.querySelector('dialog[open]')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        document.querySelector('#q')?.select();
    }
    if (e.key === 'Escape') document.querySelector('#q')?.blur();
});
addEventListener('pointerdown', e => {
    if (!e.target.closest('.search')) document.querySelector('#q')?.blur();
    const dialog = e.target.closest('dialog');
    if (dialog === e.target) {
        const r = dialog.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
            dialog.requestClose();
    }
});
const dismiss = () => document.querySelector('.shelf-menu:popover-open')?.hidePopover();
addEventListener('scroll', dismiss, true);
addEventListener('resize', dismiss);
