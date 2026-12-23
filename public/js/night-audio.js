// Night mode: loud parts come down, everything else keeps its level.
// Shared by the site, Android WebView and the Windows media bridge.
(() => {
  if (globalThis.KomaNightAudio) return;
  let context; // one for the page: a browser allows only a few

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
    }

    set(on) {
      this.on = Boolean(on);
      this.apply();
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
