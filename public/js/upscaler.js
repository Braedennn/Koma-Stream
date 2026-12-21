// Shared by the site, Android WebView and the Windows media bridge.
(() => {
  if (globalThis.KomaUpscaler) return;

  const presets = ['light', 'C', 'A'];
  const names = ['Light', 'Balanced', 'High'];
  let loading;
  function loadRenderer(url) {
    if (window.KomaUpscaleRenderer) return Promise.resolve(window.KomaUpscaleRenderer);
    if (!loading) loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = url;
      script.onload = () => window.KomaUpscaleRenderer ? resolve(window.KomaUpscaleRenderer) : reject(new Error('Missing renderer'));
      script.onerror = () => reject(new Error('Cannot load renderer'));
      document.head.append(script);
    }).catch(error => { loading = null; throw error; });
    return loading;
  }

  function autoLimit(video) {
    const pixels = video.videoWidth * video.videoHeight;
    const constrained = navigator.deviceMemory <= 4 || navigator.hardwareConcurrency <= 4;
    const mobile = /Android/i.test(navigator.userAgent);
    if (pixels > 1920 * 1080 || (navigator.deviceMemory <= 2 && pixels > 1280 * 720)) return -1;
    if (constrained || (mobile && pixels > 960 * 540)) return 0;
    return mobile || pixels > 1280 * 720 ? 1 : 2;
  }

  globalThis.KomaUpscaler = class {
    constructor(video, url) {
      this.video = video;
      this.root = video.parentElement;
      this.url = url;
      this.mode = 'off';
      this.version = 0;
    }

    notice(message) {
      clearTimeout(this.timer);
      this.note?.remove();
      if (!message || !this.root.isConnected) return;
      const note = this.note = document.createElement('div');
      note.className = 'kp-state kp-upscale-note';
      note.setAttribute('role', 'status');
      note.textContent = 'Upscaler · ' + message;
      this.root.append(note);
      this.timer = setTimeout(() => note.remove(), 3000);
    }

    setMode(mode, announce = false) {
      this.destroy();
      if (!['auto', 'light', 'balanced', 'high'].includes(mode)) return;
      if (!window.WebGL2RenderingContext || !window.ResizeObserver) {
        return this.notice('WebGL2 unavailable · Playing original video');
      }
      this.mode = mode;
      if (announce && mode === 'auto') this.notice('Auto');
      this.events = new AbortController();
      const opts = { signal: this.events.signal };
      const v = this.video;
      const refresh = () => this.refresh();
      for (const event of ['loadeddata', 'resize', 'emptied', 'enterpictureinpicture', 'leavepictureinpicture']) {
        v.addEventListener(event, refresh, opts);
      }
      document.addEventListener('visibilitychange', refresh, opts);
      v.addEventListener('seeking', () => { if (this.layer) this.layer.hidden = true; }, opts);
      v.addEventListener('seeked', () => this.draw(), opts);
      v.addEventListener('play', () => { this.resetMeter(); this.schedule(); }, opts);
      v.addEventListener('pause', () => this.draw(), opts);
      v.textTracks.addEventListener('change', () => this.subtitles(), opts);
      const watchCues = track => track.addEventListener('cuechange', () => this.subtitles(), opts);
      for (const track of v.textTracks) watchCues(track);
      v.textTracks.addEventListener('addtrack', event => watchCues(event.track), opts);
      this.observer = new ResizeObserver(() => this.layout());
      this.observer.observe(v);
      this.observer.observe(this.root);
      this.refresh();
    }

    destroy() {
      this.mode = 'off';
      this.events?.abort();
      this.observer?.disconnect();
      this.clear();
      this.notice('');
    }

    clear() {
      this.version++;
      this.starting = false;
      if (this.frame != null) {
        if (this.video.requestVideoFrameCallback) this.video.cancelVideoFrameCallback(this.frame);
        else cancelAnimationFrame(this.frame);
      }
      this.frame = null;
      this.renderer?.destroy();
      this.renderer = null;
      this.layer?.remove();
      this.layer = null;
      this.active = null;
      this.cues = null;
      this.lastTime = -1;
    }

    refresh() {
      const v = this.video;
      if (this.mode === 'off' || document.hidden || document.pictureInPictureElement === v ||
          !v.isConnected || v.readyState < 2 || !v.videoWidth || !v.videoHeight) return this.clear();
      // A resolution switch can fire both resize and loadeddata while shaders compile.
      if (this.sourceWidth === v.videoWidth && this.sourceHeight === v.videoHeight &&
          (this.starting || this.renderer)) return this.layout();
      this.sourceWidth = v.videoWidth;
      this.sourceHeight = v.videoHeight;
      this.limit = autoLimit(v);
      if (this.limit < 0 && (this.mode === 'auto' || v.videoWidth * v.videoHeight > 1920 * 1080)) {
        this.clear();
        if (this.mode !== 'auto') this.notice('Original video · Source exceeds GPU memory budget');
        return;
      }
      const level = this.mode === 'auto' ? Math.min(1, this.limit) : ['light', 'balanced', 'high'].indexOf(this.mode);
      this.start(level);
    }

    async start(level) {
      this.clear();
      this.starting = true;
      const version = this.version;
      const v = this.video;
      const fail = () => {
        if (version !== this.version) return;
        this.clear();
        this.notice('Unavailable · Playing original video');
      };
      try {
        const create = await loadRenderer(this.url);
        if (version !== this.version || !v.isConnected) return;
        const canvas = document.createElement('canvas');
        const renderer = await create(v, canvas, { preset: presets[level], antialias: level > 0 }, fail, 2);
        if (version !== this.version || !v.isConnected) { renderer.destroy(); return; }
        this.level = level;
        this.renderer = renderer;
        this.layer = document.createElement('div');
        this.layer.className = 'kp-upscale';
        this.layer.hidden = true;
        this.layer.setAttribute('aria-hidden', 'true');
        this.cues = document.createElement('div');
        this.layer.append(canvas, this.cues);
        this.root.append(this.layer);
        this.resetMeter();
        this.layout();
        if (!v.paused) this.draw();
        if (this.renderer === renderer) {
          if (this.mode !== 'auto') this.notice(names[level] + ' 2×');
          this.schedule();
        }
      } catch { fail(); }
      finally { if (version === this.version) this.starting = false; }
    }

    layout() {
      if (!this.renderer) return;
      const v = this.video;
      const fit = getComputedStyle(v).objectFit;
      const scale = Math.min(v.offsetWidth / v.videoWidth, v.offsetHeight / v.videoHeight);
      const w = fit === 'fill' ? v.offsetWidth : v.videoWidth * scale;
      const h = fit === 'fill' ? v.offsetHeight : v.videoHeight * scale;
      Object.assign(this.layer.style, {
        width: w + 'px', height: h + 'px',
        left: (v.offsetLeft + (v.offsetWidth - w) / 2) + 'px',
        top: (v.offsetTop + (v.offsetHeight - h) / 2) + 'px',
      });
      const crop = Math.max(0, this.layer.offsetTop + h - this.root.clientHeight);
      this.cues.style.bottom = crop + 'px';
      this.renderer.setDisplaySize(w * devicePixelRatio, h * devicePixelRatio);
      if (v.paused) this.draw();
    }

    // Native cues are composited into the video below the canvas. Mirror only
    // showing tracks, using the browser's sanitized WebVTT fragments.
    subtitles() {
      if (!this.cues) return;
      const active = [];
      for (const track of this.video.textTracks) {
        if (track.mode === 'showing') active.push(...(track.activeCues || []));
      }
      if (this.active?.length === active.length && active.every((cue, i) => cue === this.active[i])) return;
      this.active = active;
      this.cues.replaceChildren();
      for (const cue of active) {
        const line = document.createElement('div');
        const span = document.createElement('span');
        span.append(cue.getCueAsHTML?.() ?? cue.text ?? '');
        line.append(span);
        if (!cue.snapToLines && Number.isFinite(cue.line) && !cue._komaMoved) {
          line.style.top = cue.line + '%';
        } else if (cue._komaMoved && cue.line === 7) {
          line.style.top = '7%';
        }
        this.cues.append(line);
      }
    }

    schedule() {
      const v = this.video;
      if (!this.renderer || this.frame != null || v.paused || v.ended || document.hidden) return;
      const tick = () => {
        this.frame = null;
        if (!v.isConnected) return this.destroy();
        if (v.requestVideoFrameCallback || v.currentTime !== this.lastTime) this.draw();
        this.schedule();
      };
      this.frame = v.requestVideoFrameCallback ? v.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
    }

    draw() {
      const v = this.video;
      if (!this.renderer || v.readyState < 2 || v.seeking || document.hidden) return;
      try {
        this.subtitles();
        // A pending fence means the previous frame is still on the GPU.
        const busy = this.renderer.busy();
        if (!busy) {
          this.renderer.render();
          this.layer.hidden = false;
          this.lastTime = v.currentTime;
        }
        if (this.mode === 'auto' && !v.paused) this.measure(busy);
      } catch (error) {
        this.clear();
        if (error.name === 'SourceSizeChanged') this.refresh();
        else this.notice('Unavailable · Playing original video');
      }
    }

    resetMeter() {
      this.since = performance.now();
      this.quality = this.video.getVideoPlaybackQuality?.();
      this.frames = this.skipped = 0;
    }

    measure(busy) {
      this.frames++;
      if (busy) this.skipped++;
      const elapsed = performance.now() - this.since;
      if (elapsed < 2400) return;
      const quality = this.video.getVideoPlaybackQuality?.();
      const total = quality ? quality.totalVideoFrames - this.quality.totalVideoFrames : this.frames;
      const dropped = quality ? quality.droppedVideoFrames - this.quality.droppedVideoFrames : 0;
      const stats = this.renderer.stats();
      const samples = stats.timerSupported ? stats.samples : stats.busySamples;
      const cost = samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : 0;
      const budget = elapsed / Math.max(total, this.frames);
      const missed = Math.max(this.skipped / this.frames, dropped / Math.max(1, total));
      const slow = missed > .08 || cost > budget * .75 || stats.cpuMs > budget;
      const fast = samples.length >= 8 && cost > 0 && cost < budget * .25 && missed < .02;
      if ((this.frames >= 12 || total >= 12) && slow) {
        this.limit = this.level - 1;
        if (this.limit >= 0) return this.start(this.limit);
        this.clear();
        return;
      }
      if (fast && this.level < this.limit) return this.start(this.level + 1);
      this.resetMeter();
    }
  };
})();
