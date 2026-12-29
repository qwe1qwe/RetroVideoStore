// Spielt die gemeinsame Vorfuehrung ab und haelt sie an der Uhr des Servers.
export const hms = (s) => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
};

export class Kino {
  constructor({ sound, api, onChange, onFail }) {
    Object.assign(this, { sound, api, onChange, onFail, film: null, base: 0 });
  }
  // Nachricht vom Server; zero ist der Zeitpunkt, ab dem die Uhr laeuft
  set(m) {
    const old = this.film;
    this.film = m.id ? { ...m, zero: performance.now() + m.wait * 1000 } : null;
    if (old?.id !== this.film?.id) { this.unload(); this.fails = 0; }
    this.onChange(m, old);
  }
  clock() {
    const f = this.film;
    return f ? Math.min(f.d, f.paused ? f.pos : f.pos + Math.max(0, performance.now() - f.zero) / 1000) : 0;
  }
  waiting() { return this.film && !this.film.paused ? Math.max(0, this.film.zero - performance.now()) / 1000 : 0; }
  get playing() { return !!this.film && !!this.ready; }

  async load() {
    const f = this.film, run = (this.run = {});
    this.loaded = f.id;
    this.ready = false;
    this.base = 0;
    if (!this.video) {
      this.video = document.createElement('video');
      this.video.playsInline = true;
      this.volume = this.sound.attachVideo(this.video);
    }
    const v = this.video, src = `/api/kino/${f.id}/start.m3u8`;
    // Deckt der Stream nur den Rest ab dem Einstieg ab, beginnt seine Zeit dort bei null
    const setBase = (total) => { this.base = f.o > 5 && Math.abs(f.d - f.o - total) < 30 && f.d - total > 5 ? f.d - total : 0; };
    v.oncanplay = () => { if (this.run === run) { this.ready = true; this.stuck = 0; } };
    const { default: Hls } = await import('/vendor/hls.light.min.mjs').catch(() => ({}));
    if (this.run !== run) return;
    if (Hls?.isSupported()) {
      const hls = (this.hls = new Hls({ autoStartLoad: false, maxBufferLength: 25, maxMaxBufferLength: 40, backBufferLength: 20, manifestLoadingTimeOut: 40000, levelLoadingTimeOut: 40000, fragLoadingTimeOut: 60000 }));
      hls.on(Hls.Events.MANIFEST_PARSED, () => hls.startLoad(Math.max(0, this.clock())));
      hls.on(Hls.Events.LEVEL_LOADED, (_, d) => {
        if (this.known) return;
        this.known = true;
        setBase(d.details.totalduration);
        if (this.base) hls.startLoad(Math.max(0, this.clock() - this.base));
      });
      hls.on(Hls.Events.ERROR, (_, e) => {
        if (!e.fatal || this.run !== run) return;
        if (e.type === Hls.ErrorTypes.MEDIA_ERROR && !this.recovered) { this.recovered = true; hls.recoverMediaError(); } else this.fail();
      });
      hls.attachMedia(v);
      hls.loadSource(src);
    } else if (v.canPlayType('application/vnd.apple.mpegurl')) {
      v.onloadedmetadata = () => { if (Number.isFinite(v.duration)) setBase(v.duration); v.currentTime = Math.max(0, this.clock() - this.base); };
      v.onerror = () => { if (this.run === run) this.fail(); };
      v.src = src;
    } else this.onFail('Dieser Browser kann den Film nicht abspielen.');
  }
  fail() {
    this.unload();
    if (++this.fails > 3) { this.loaded = this.film?.id; this.onFail('Der Film lässt sich gerade nicht abspielen. Beende die Vorführung und starte sie neu.'); return; }
    this.retry = performance.now() + 4000;
    // Vielleicht hat Plex die Umwandlung beendet: neu anstossen
    if (this.fails > 1) this.api('/api/film/control', { action: 'restart' }).catch(() => {});
  }
  unload() {
    this.run = null;
    this.hls?.destroy();
    this.hls = null;
    this.loaded = null;
    this.ready = this.known = this.recovered = false;
    const v = this.video;
    if (v) { v.oncanplay = v.onerror = v.onloadedmetadata = null; v.pause(); if (v.src) { v.removeAttribute('src'); v.load(); } }
  }
  update(now, inside, muted) {
    const f = this.film;
    if (!f || !inside || !this.sound.ctx) {
      // Kurz rausgehen soll nicht gleich alles neu laden
      if (this.loaded && f && !inside) { this.left ||= now; this.video?.pause(); this.volume?.(0); if (now - this.left > 20000) this.unload(); }
      return;
    }
    this.left = 0;
    if (this.loaded !== f.id && now > (this.retry || 0)) { this.load(); return; }
    const v = this.video;
    if (!v || !this.ready) return;
    this.volume?.(muted ? 0 : 1, true);
    const want = this.clock() - this.base, run = !f.paused && this.waiting() <= 0 && this.clock() < f.d;
    if (run && v.paused) v.play().catch(() => {});
    if (!run && !v.paused) v.pause();
    if (now > (this.nextSync || 0) && !v.seeking) {
      this.nextSync = now + 1000;
      const off = want - v.currentTime;
      // Kleine Abweichung unmerklich ueber das Tempo, grosse per Sprung ausgleichen
      if (Math.abs(off) > (run ? 2.5 : 0.7)) { v.playbackRate = 1; if (now > (this.nextJump || 0)) { this.nextJump = now + 7000; v.currentTime = Math.max(0, want); } }
      else v.playbackRate = run && Math.abs(off) > 0.25 ? 1 + Math.sign(off) * 0.04 : 1;
    }
    if (run && now > (this.nextReport || 0)) {
      if (this.nextReport) this.api('/api/film/progress', { k: f.k, time: this.clock() }).catch(() => {});
      this.nextReport = now + 30000;
    }
  }
}
