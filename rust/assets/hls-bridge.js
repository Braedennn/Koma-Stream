(() => {
  if (window.komaRustMedia) return;

  const VIDEO_ID = 'koma-video';
  const PLAYER_ID = 'koma-player';
  let hls = null;
  let upscaler = null;
  let nightAudio = null;
  let step = 5; // seconds one skip moves
  let hlsPromise = null;
  let generation = 0;
  let picture = 'whole';
  let activeTrack = null;
  let syncing = false;
  const video = () => document.getElementById(VIDEO_ID);
  const player = () => document.getElementById(PLAYER_ID);

  function ensureHls(url) {
    if (window.Hls) return Promise.resolve();
    if (hlsPromise) return hlsPromise;
    hlsPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const timer = setTimeout(() => { script.remove(); hlsPromise = null; reject(new Error('HLS took too long to load.')); }, 15000);
      script.src = url;
      script.onload = () => { clearTimeout(timer); resolve(); };
      script.onerror = () => { clearTimeout(timer); hlsPromise = null; reject(new Error('HLS could not be loaded.')); };
      document.head.appendChild(script);
    });
    return hlsPromise;
  }

  function isThumbnailTrack(subtitle) {
    const url = String(subtitle?.url || '');
    const label = String(subtitle?.label || subtitle?.lang || '');
    return /thumbnails?\.vtt|sprite|\/preview\//i.test(url) || /thumbnails?|sprite/i.test(label);
  }

  function enforceTracks() {
    const v = video();
    if (!v || syncing) return;
    syncing = true;
    try {
      for (const el of v.querySelectorAll('track[data-koma-cc]')) {
        const on = el === activeTrack;
        const mode = on ? 'showing' : 'disabled';
        if (el.track && el.track.mode !== mode) el.track.mode = mode;
        if (el.default !== on) el.default = on;
      }
    } finally { syncing = false; }
  }

  function tracks(subtitles, captions, language) {
    const v = video();
    if (!v) return;
    v.querySelectorAll('track[data-koma-cc]').forEach(track => track.remove());
    activeTrack = null;
    // Watch the media's text tracks so nothing else (a browser default or a
    // stray track load) can turn a second subtitle track on beside the chosen
    // one.
    if (!v.dataset.komaCcWatch) {
      v.dataset.komaCcWatch = '1';
      v.textTracks.addEventListener('change', () => { if (!syncing) enforceTracks(); });
    }
    const usable = (subtitles || []).filter(subtitle => subtitle?.url && !isThumbnailTrack(subtitle));
    for (const [index, subtitle] of usable.entries()) {
      const track = document.createElement('track');
      track.dataset.komaCc = String(index);
      track.kind = 'subtitles';
      track.label = subtitle.label || subtitle.lang || `Subtitle ${index + 1}`;
      track.srclang = subtitle.lang || '';
      track.src = subtitle.url;
      track.default = false;
      track.addEventListener('load', position);
      v.appendChild(track);
      track.track.mode = 'disabled';
    }
    if (captions) selectSubtitle(language || 0, true);
    else selectSubtitle(-1, true);
  }

  function position() {
    const top = document.documentElement.dataset.ccPosition === 'top';
    for (const track of video()?.textTracks || []) {
      if (track.mode !== 'showing') continue;
      for (const cue of track.cues || []) {
        if ('line' in cue) { cue.snapToLines = false; cue.line = top ? 6 : 82; }
      }
    }
  }

  function selectSubtitle(which, automatic = false) {
    const v = video();
    if (!v) return;
    const tracks = [...v.querySelectorAll('track[data-koma-cc]')];
    const byLanguage = lang => tracks.find(t => t.srclang.toLowerCase().split('-')[0] === lang || t.label.toLowerCase().startsWith(lang));
    const selected = typeof which === 'string'
      ? byLanguage(which) || (automatic && (byLanguage('en') || tracks[0]))
      : (typeof which === 'number' && which >= 0 ? tracks[which] : null);
    activeTrack = selected || null;
    enforceTracks();
    position();
    if (hls) {
      hls.subtitleDisplay = which !== -1;
      if (typeof which === 'number' && which < 0) hls.subtitleTrack = -1;
    }
  }

  function layout() {
    const v = video();
    const root = player();
    if (!v || !root) return;
    root.classList.toggle('kp-fill', picture === 'fill');
    root.classList.toggle('kp-whole', picture !== 'fill');
    for (const key of ['--kp-v-w', '--kp-v-h', '--kp-v-left', '--kp-v-top']) root.style.removeProperty(key);
    if (!document.documentElement.classList.contains('fs-video') || picture !== 'fill' || !v.videoWidth || !v.videoHeight) return;
    const box = root.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const fw = v.videoWidth, fh = v.videoHeight;
    const ratio = (box.width / box.height) / (fw / fh);
    let vx = 0, vy = 0, vw = fw, vh = fh;
    if (ratio >= 1) {
      const stretch = Math.min(ratio - 1, 0.18);
      const crop = 1 - (1 + stretch) / ratio;
      vy = fh * crop / 2;
      vh = fh * (1 - crop);
    } else {
      const inverse = 1 / ratio;
      const stretch = Math.min(inverse - 1, 0.18);
      const crop = 1 - (1 + stretch) / inverse;
      vx = fw * crop / 2;
      vw = fw * (1 - crop);
    }
    const kx = box.width / vw, ky = box.height / vh;
    root.style.setProperty('--kp-v-w', `${fw * kx}px`);
    root.style.setProperty('--kp-v-h', `${fh * ky}px`);
    root.style.setProperty('--kp-v-left', `${-vx * kx}px`);
    root.style.setProperty('--kp-v-top', `${-vy * ky}px`);
  }

  async function load(options) {
    const own = ++generation;
    const v = video();
    const root = player();
    if (!v || !root) return;
    picture = options.picture === 'fill' ? 'fill' : 'whole';
    // One per video element: its sound can only be captured once.
    if (nightAudio?.video !== v) nightAudio = new window.KomaNightAudio(v);
    nightAudio.set(options.night);
    upscaler?.destroy();
    upscaler = new window.KomaUpscaler(v, new URL('upscale-renderer.js', options.hlsScript).href);
    try { if (hls) hls.destroy(); } catch { /* old stream */ }
    hls = null;
    v.pause();
    v.removeAttribute('src');
    v.poster = '';
    try { v.load(); } catch { /* media swap */ }
    root.classList.remove('kp-has-video');
    root.style.setProperty('--ar', '1.7778');
    v.volume = Math.max(0, Math.min(1, Number(options.volume ?? 1)));
    v.muted = Boolean(options.muted);
    v.defaultPlaybackRate = v.playbackRate = Number(options.speed || 1);
    root.querySelector('.kp-start-bg')?.style.setProperty('background-image', options.poster ? `url("${String(options.poster).replace(/["\\]/g, '\\$&')}")` : '');
    root.querySelector('.kp-ambient')?.style.setProperty('background-image', options.poster ? `url("${String(options.poster).replace(/["\\]/g, '\\$&')}")` : '');
    layout();

    const resume = Number(options.resumeAt || 0);
    if (options.mode === 'hls') {
      try { await ensureHls(options.hlsScript); }
      catch { if (own === generation) v.dispatchEvent(new Event('error')); return; }
      if (own !== generation || !v.isConnected) return;
      if (window.Hls?.isSupported()) {
        hls = new Hls({
          // Fetch the saved segment first, even if the opening segment stalls.
          startPosition: resume > 0 ? resume : -1,
          enableWorker: true,
          lowLatencyMode: false,
          backBufferLength: 90,
          abrEwmaDefaultEstimate: 3e6,
          maxBufferLength: 30,
          maxMaxBufferLength: 90,
          capLevelToPlayerSize: false,
          manifestLoadingMaxRetry: 4,
          manifestLoadingRetryDelay: 800,
          manifestLoadingMaxRetryTimeout: 8000,
          levelLoadingMaxRetry: 4,
          levelLoadingRetryDelay: 800,
          levelLoadingMaxRetryTimeout: 8000,
          fragLoadingMaxRetry: 8,
          fragLoadingRetryDelay: 700,
          fragLoadingMaxRetryTimeout: 10000,
        });
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (own !== generation) return;
          if (options.quality) quality(options.quality);
          root.dispatchEvent(new CustomEvent('koma-rust-levels', { bubbles: true }));
        });
        let recovered = false;
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (own !== generation || !data.fatal) return;
          if (!recovered && data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            recovered = true;
            hls?.recoverMediaError();
          }
          else v.dispatchEvent(new Event('error'));
        });
        hls.loadSource(options.src);
        hls.attachMedia(v);
      } else if (v.canPlayType('application/vnd.apple.mpegurl')) v.src = options.src;
      else {
        v.dispatchEvent(new Event('error'));
        return;
      }
    } else v.src = options.src;
    if (own !== generation) return;
    tracks(options.subtitles, options.captions, options.captionLanguage || 0);
    upscaler.setMode(options.upscale);
    if (!hls && resume > 0) v.addEventListener('loadedmetadata', () => { if (own === generation) seek(resume); }, { once: true });
    v.addEventListener('loadedmetadata', layout, { once: true });
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: options.episodeTitle || `Episode ${options.episode}`,
        artist: options.title || 'Koma',
        artwork: options.poster ? [{ src: options.poster, sizes: '256x256' }] : [],
      });
    }
    if (options.autoplay !== false) {
      try { await v.play(); } catch { /* Rust's big play button remains visible. */ }
    }
  }

  function play() { const v = video(); if (v) v.play().catch(() => {}); }
  function pause() { video()?.pause(); }
  function seek(time) { const v = video(); if (v && Number.isFinite(time)) v.currentTime = Math.max(0, Math.min((v.duration || 1e9) - 0.5, time)); }
  function volume(value) { const v = video(); if (!v) return; v.volume = Math.max(0, Math.min(1, value)); v.muted = value <= 0; }
  function speed(value) { const v = video(); if (v) v.defaultPlaybackRate = v.playbackRate = value; }
  function windowFull(root, full) {
    root.toggleAttribute('data-window-full', full);
    root.classList.toggle('is-full', full);
    document.documentElement.classList.toggle('fs-video', full);
    window.dispatchEvent(new Event('koma:window-full'));
    layout();
  }
  function fullscreen() {
    const root = player();
    if (!root) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (root.hasAttribute('data-window-full')) windowFull(root, false);
    else if (root.requestFullscreen) root.requestFullscreen().catch(() => {
      if (root.isConnected) windowFull(root, true);
    });
    else windowFull(root, true);
  }
  function quality(height) {
    if (!hls) return;
    if (!height) { hls.currentLevel = -1; return; }
    const index = hls.levels.reduce((best, level, i) => level.height === height && (best < 0 || level.bitrate > hls.levels[best].bitrate) ? i : best, -1);
    if (index >= 0) hls.currentLevel = index;
  }
  function levels() {
    if (!hls) return JSON.stringify({ heights: [], current: 0, auto: true });
    return JSON.stringify({
      heights: [...new Set(hls.levels.map(level => level.height).filter(Boolean))].sort((a, b) => b - a),
      current: hls.levels[hls.currentLevel]?.height || 0,
      auto: hls.autoLevelEnabled,
    });
  }
  function seekClientX(x) {
    const v = video();
    const rail = player()?.querySelector('.kp-rail');
    if (!v || !rail || !Number.isFinite(v.duration)) return;
    const box = rail.getBoundingClientRect();
    seek(Math.max(0, Math.min(1, (x - box.left) / box.width)) * v.duration);
  }
  function volumeClientX(x) {
    const rail = player()?.querySelector('.kp-vol-rail');
    if (!rail) return;
    const box = rail.getBoundingClientRect();
    volume(Math.max(0, Math.min(1, (x - box.left) / box.width)));
  }
  function pictureMode(mode) { picture = mode === 'fill' ? 'fill' : 'whole'; layout(); }
  function destroy() {
    generation++;
    upscaler?.destroy();
    upscaler = null;
    try { if (hls) hls.destroy(); } catch { /* leaving */ }
    hls = null;
    activeTrack = null;
    const v = video();
    if (v) {
      v.pause();
      v.querySelectorAll('track[data-koma-cc]').forEach(track => track.remove());
      v.removeAttribute('src');
      v.load();
    }
  }

  window.komaRustMedia = {
    upscale(mode) { upscaler?.setMode(mode, true); },
    night(on) { nightAudio?.set(on); },
    skipTime(seconds) { step = seconds; },
    load, play, pause, seek, volume, speed, fullscreen, quality, levels, ensureHls, position, tracks,
    selectSubtitle, seekClientX, volumeClientX, pictureMode, destroy,
    togglePlay() { const v = video(); if (v) v.paused ? play() : pause(); },
    mute() { const v = video(); if (v) v.muted = !v.muted; },
    pip() { const v = video(); if (!v) return; document.pictureInPictureElement ? document.exitPictureInPicture().catch(() => {}) : v.requestPictureInPicture?.().catch(() => {}); },
  };

  let idleTimer;
  const wake = () => {
    const root = player();
    if (!root) return;
    root.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      const v = video();
      if (v && !v.paused && !root.querySelector('.kp-menu:not([hidden]), .kp-drawer:not([hidden])')) root.classList.add('idle');
    }, document.documentElement.classList.contains('tv') ? 4200 : 2600);
  };
  document.addEventListener('pointermove', event => { if (event.target.closest?.(`#${PLAYER_ID}`)) wake(); });
  document.addEventListener('pointerdown', event => { if (event.target.closest?.(`#${PLAYER_ID}`)) wake(); });
  document.addEventListener('fullscreenchange', () => {
    const root = player();
    const full = !!root && document.fullscreenElement === root;
    root?.classList.toggle('is-full', full);
    document.documentElement.classList.toggle('fs-video', full);
    layout();
  });
  window.addEventListener('resize', layout);
  window.addEventListener('koma:route', () => {
    const root = player();
    if (root?.hasAttribute('data-window-full')) windowFull(root, false);
    if (!root) {
      document.documentElement.classList.remove('fs-video');
      window.dispatchEvent(new Event('koma:window-full'));
    }
    if (document.fullscreenElement && document.fullscreenElement === root) document.exitFullscreen().catch(() => {});
    destroy();
  });

  document.addEventListener('keydown', event => {
    const root = player();
    const v = video();
    if (!root || root.hidden || !v || document.querySelector('dialog[open]') || event.target.closest?.('input, textarea, select, [contenteditable="true"]') || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Escape' && root.hasAttribute('data-window-full')) windowFull(root, false);
    const inPlayer = root.contains(event.target) || document.fullscreenElement === root || root.hasAttribute('data-window-full');
    if (!inPlayer && event.target.closest?.('a, button, [tabindex]:not(#app)')) return;
    const key = event.key.toLowerCase();
    const click = action => root.querySelector(`[data-act="${action}"]`)?.click();
    if (event.key === ' ' || key === 'k') { event.preventDefault(); click('play'); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); seek(v.currentTime + step); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); seek(v.currentTime - step); }
    else if (key === 'l') { event.preventDefault(); seek(v.currentTime + 10); }
    else if (key === 'j') { event.preventDefault(); seek(v.currentTime - 10); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); volume(v.volume + 0.1); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); volume(v.volume - 0.1); }
    else if (key === 'f') { event.preventDefault(); fullscreen(); }
    else if (key === 'm') { event.preventDefault(); v.muted = !v.muted; }
    else if (key === 'n') { event.preventDefault(); click('next'); }
    else if (key === 'c') { event.preventDefault(); click('cc'); }
    else if (key === 's') { event.preventDefault(); click('skip'); }
    else if (event.key === 'Escape') { click('close-overlays'); }
    wake();
  });

  if ('mediaSession' in navigator) {
    const actions = { play, pause, stop: pause, previoustrack: () => player()?.querySelector('[data-act="prev"]')?.click(), nexttrack: () => player()?.querySelector('[data-act="next"]')?.click(), seekbackward: () => seek((video()?.currentTime || 0) - step), seekforward: () => seek((video()?.currentTime || 0) + step), seekto: details => seek(details.seekTime) };
    for (const [action, handler] of Object.entries(actions)) {
      try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* unsupported action */ }
    }
  }
})();
