// Shared by the site, Android WebView and the Windows media bridge.
// Koma draws the captions itself: Android and Windows let the device's own
// caption style overrule ::cue, which made the subtitle settings do nothing.
(() => {
  if (globalThis.KomaCaptions) return;

  // Where a release put a cue, in percent from the top. Null is the ordinary
  // place at the bottom, which also takes anything placed down there anyway.
  const cueTop = cue => {
    if (!Number.isFinite(cue.line) || cue.line < 0) return null;
    const top = cue.snapToLines ? cue.line * 6 : cue.line;
    return top < 70 ? top : null;
  };
  const cueBox = cue => {
    if (!Number.isFinite(cue.position)) return [0, 100];
    const at = Math.min(100, Math.max(0, cue.position));
    if (cue.align === 'start' || cue.align === 'left') return [at, 100 - at];
    if (cue.align === 'end' || cue.align === 'right') return [0, at];
    const width = 2 * Math.min(at, 100 - at);
    return [at - width / 2, width];
  };

  globalThis.KomaCaptions = class {
    static cueTop = cueTop;
    static cueBox = cueBox;

    constructor(video) {
      this.video = video;
      this.layer = document.createElement('div');
      this.layer.className = 'kp-cues';
      video.parentElement.querySelector('.kp-cues')?.remove();
      video.parentElement.append(this.layer);
      const render = () => this.render();
      const watch = track => track.addEventListener('cuechange', render);
      for (const track of video.textTracks) watch(track);
      video.textTracks.addEventListener('addtrack', event => { watch(event.track); render(); });
      for (const event of ['change', 'removetrack']) video.textTracks.addEventListener(event, render);
      for (const event of ['emptied', 'seeked']) video.addEventListener(event, render);
      const layout = () => this.layout();
      video.addEventListener('resize', layout);
      if (window.ResizeObserver) {
        new ResizeObserver(layout).observe(video);
        // Also follows a new text size and the controls coming and going.
        this.sizes = new ResizeObserver(() => this.fit());
        this.sizes.observe(this.layer);
      }
    }

    // The chosen size always counts. Only a caption too long for the picture,
    // as on a phone held upright, is made smaller until all of it shows.
    fit() {
      const style = getComputedStyle(this.layer);
      const room = this.layer.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      const lines = [...this.layer.children].filter(line => getComputedStyle(line).position !== 'absolute');
      for (let scale = 1; scale > 0.4; scale -= 0.05) {
        this.layer.style.setProperty('--cue-fit', scale);
        if (room <= 0 || lines.reduce((sum, line) => sum + line.offsetHeight, 0) <= room) return;
      }
    }

    // Stay on the picture when it is letterboxed, as on a phone held upright.
    layout() {
      const v = this.video;
      const shown = v.videoWidth ? v.videoHeight * Math.min(v.offsetWidth / v.videoWidth, v.offsetHeight / v.videoHeight) : v.offsetHeight;
      const gap = getComputedStyle(v).objectFit === 'fill' ? 0 : Math.max(0, (v.offsetHeight - shown) / 2);
      this.layer.style.setProperty('--cue-gap', gap + 'px');
    }

    render() {
      const active = [];
      for (const track of this.video.textTracks) {
        if (track.mode === 'showing') active.push(...(track.activeCues || []));
      }
      if (this.active?.length === active.length && active.every((cue, i) => cue === this.active[i])) return;
      this.active = active;
      this.layer.replaceChildren(...active.map(cue => {
        const line = document.createElement('div');
        const span = document.createElement('span');
        // The browser's own sanitized WebVTT fragment.
        span.append(cue.getCueAsHTML?.() ?? cue.text ?? '');
        line.append(span);
        const top = cueTop(cue), [left, width] = cueBox(cue);
        if (top != null) { line.className = 'placed'; line.style.top = top + '%'; }
        if (width >= 20 && width < 100) { line.style.marginLeft = left + '%'; line.style.width = width + '%'; }
        if (cue.align && !['center', 'middle'].includes(cue.align)) line.style.textAlign = cue.align;
        return line;
      }));
      this.sizes?.disconnect();
      for (const box of [this.layer, ...this.layer.children]) this.sizes?.observe(box);
      this.fit();
    }
  };
})();
