// Night mode: loud parts come down, everything else keeps its level.
// Shared by the site, Android WebView and the Windows media bridge.
(() => {
  if (globalThis.KomaNightAudio) return;
  let context; // one for the page: a browser allows only a few
  // How late the speaker is, in seconds. Kept, so the next episode starts right.
  let delay = 0;
  try { delay = Number(localStorage.getItem('koma.sound-delay')) || 0; } catch { /* no storage */ }

  globalThis.KomaNightAudio = class {
    /** The effect itself, so a test can run it without a video. */
    static chain(ctx) {
      const level = ctx.createDynamicsCompressor();
      const threshold = -18, ratio = 8; // above normal speech
      level.threshold.value = threshold; level.ratio.value = ratio; level.knee.value = 0;
      level.attack.value = 0.005; level.release.value = 0.25;
      // Web Audio's compressor always raises its output by 60% of the most it can
      // cut, which made voices jump up. Take that out again.
      const trim = ctx.createGain();
      trim.gain.value = 10 ** (0.6 * threshold * (1 - 1 / ratio) / 20);
      level.connect(trim);
      return { input: level, output: trim };
    }

    constructor(video) {
      this.video = video;
      this.on = false;
      video.addEventListener('play', () => this.apply());
      // A running context keeps the sound device, and so the computer, awake.
      video.addEventListener('pause', () => { if (this.source) context.suspend(); });
      video.addEventListener('volumechange', () => this.level());
      video.addEventListener('playing', () => this.check());
    }

    set(on) {
      this.on = Boolean(on);
      this.detour = this.on || Boolean(this.source);
      this.apply();
    }

    /** A video waits for its speaker, which is 0.2 s late on some televisions, but
     *  not for sound that comes through here. So that sound goes into the stream
     *  earlier by the same amount.
     *  ponytail: HLS only; a plain MP4 has no separate sound to move. */
    follow(hls) {
      this.hls = hls;
      this.early = this.fixes = 0;
      this.movable = false;
      hls.on('hlsBufferCreated', (_, { tracks }) => {
        this.movable = Boolean(tracks.audio);
        this.early = this.movable && this.detour ? delay : 0;
      });
      // hls.js gives every piece its place in time; a listener would come after that.
      const trigger = hls.trigger;
      hls.trigger = (event, data) => {
        if (event === 'hlsBufferAppending' && data.type === 'audio' && data.offset !== undefined) data.offset -= this.early;
        return trigger.call(hls, event, data);
      };
    }

    /** Once the sound runs: is the speaker as late as was assumed? */
    check() {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        if (!this.movable || this.hls.media !== this.video || this.video.paused) return;
        this.detour = Boolean(this.source);
        if (this.source && context.outputLatency > 0) {
          delay = context.outputLatency;
          try { localStorage.setItem('koma.sound-delay', delay); } catch { /* no storage */ }
        }
        if (Math.abs((this.detour ? delay : 0) - this.early) < 0.05 || this.fixes++ >= 3) return;
        this.hls.recoverMediaError(); // fills the buffer again, from the same moment
        this.video.play().catch(() => {});
      }, 1500);
    }

    async apply() {
      if (!this.source) {
        if (!this.on || this.video.paused) return;
        context ||= new AudioContext();
        // Without a tap first, a browser may hold the context back. The video
        // keeps its own sound until the context runs, instead of going silent.
        await context.resume();
        if (this.source || !this.on || !this.video.isConnected) return;
        // From here on this element is only heard through the context.
        this.source = context.createMediaElementSource(this.video);
        this.before = context.createGain();
        this.after = context.createGain();
        const { input, output } = KomaNightAudio.chain(context);
        this.before.connect(input);
        output.connect(this.after).connect(context.destination);
        this.level();
        this.check();
      }
      this.source.disconnect();
      this.source.connect(this.on ? this.before : context.destination);
      if (!this.video.paused) context.resume();
    }

    /** The volume is already in the sound that arrives here. Undo it before the
     *  effect and redo it after, or turning the volume down would barely work. */
    level() {
      if (!this.source) return;
      const volume = this.video.volume || 1;
      this.before.gain.value = 1 / volume;
      this.after.gain.value = volume;
    }
  };
})();
