// Alle Geraeusche werden erzeugt, es gibt keine Audiodateien.
export class Sound {
  constructor() {
    try { this.on = localStorage.getItem('ton') !== 'aus'; } catch (_) { this.on = true; }
    this.step = 0;
  }
  // Browser erlauben Ton erst nach einem Klick
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const c = (this.ctx = new Ctx());
    this.out = c.createGain();
    this.out.gain.value = this.on ? 1 : 0;
    this.out.connect(c.destination);
    const len = c.sampleRate;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    // Leuchtstoffroehren: 100 Hz Netzbrummen, sehr leise
    const hum = c.createGain();
    hum.gain.value = 0.006;
    hum.connect(this.out);
    for (const [f, g] of [[100, 1], [200, 0.5], [400, 0.16]]) {
      const o = c.createOscillator(), v = c.createGain();
      o.type = 'triangle'; o.frequency.value = f; v.gain.value = g;
      o.connect(v).connect(hum); o.start();
    }
  }
  toggle() {
    this.on = !this.on;
    try { localStorage.setItem('ton', this.on ? 'an' : 'aus'); } catch (_) { /* egal */ }
    this.start();
    this.out?.gain.setTargetAtTime(this.on ? 1 : 0, this.ctx.currentTime, 0.04);
    return this.on;
  }
  burst(freq, q, vol, dur, delay = 0) {
    if (!this.ctx || !this.on) return;
    const c = this.ctx, t = c.currentTime + delay;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise;
    f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.out);
    s.start(t, Math.random() * 0.8, dur);
  }
  tone(freq, vol, dur, delay = 0) {
    if (!this.ctx || !this.on) return;
    const c = this.ctx, t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.out);
    o.start(t); o.stop(t + dur);
  }
  walk(dist, carpet) {
    const n = Math.floor(dist / 0.78);
    if (n === this.step) return;
    this.step = n;
    const v = 0.9 + Math.random() * 0.2;
    if (carpet) this.burst(210 * v, 0.8, 0.16, 0.11);
    else { this.burst(950 * v, 1.4, 0.13, 0.06); this.burst(260 * v, 1, 0.13, 0.09); }
  }
  take() { this.burst(2300, 3, 0.2, 0.05); this.burst(1500, 4, 0.16, 0.07, 0.07); }
  put() { this.burst(1300, 3, 0.2, 0.06); this.burst(520, 2, 0.22, 0.09, 0.05); }
  // Tuerklocke: "Ding" (E5), dann tiefer "Dong" (C5), mit Obertoenen wie ein Klangstab
  bell() {
    for (const [f, at, len] of [[659.3, 0, 1.6], [523.3, 0.55, 2.4]]) {
      this.tone(f, 0.22, len, at);
      this.tone(f * 2, 0.07, len * 0.6, at);
      this.tone(f * 3.01, 0.035, len * 0.35, at);
      this.tone(f * 5.4, 0.015, 0.12, at);
    }
  }
  purr() { for (let i = 0; i < 26; i++) this.burst(70 + (i % 2) * 18, 1.2, 0.2, 0.06, i * 0.065); }
  pop() { this.burst(1900, 1.5, 0.06, 0.05); this.burst(1200, 1.5, 0.05, 0.06, 0.05); }
  good() { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.08, 0.35, i * 0.09)); }
  bad() { this.tone(196, 0.1, 0.3); this.tone(147, 0.1, 0.45, 0.16); }
  swing() { this.burst(700, 0.7, 0.07, 0.13); }
  hit(v = 1) { this.burst(170, 0.8, 0.5 * v, 0.16); this.burst(1100, 1, 0.12 * v, 0.06); }
  // Rakete draussen, durch die Scheibe gedaempft und mit Abstand leiser
  bang(d) { const v = 0.16 / (1 + Math.abs(d) * 0.35); this.burst(130, 0.7, v, 0.5); this.burst(1800, 0.6, v * 0.16, 0.9, 0.12); }
  ping() { this.tone(880, 0.06, 0.18); this.tone(1175, 0.06, 0.3, 0.12); }
  // Ton des Fernsehers, klingt wie ein kleiner Roehrenlautsprecher
  attachVideo(video) {
    if (!this.ctx) return null;
    const c = this.ctx, src = c.createMediaElementSource(video);
    const hp = c.createBiquadFilter(), lp = c.createBiquadFilter(), g = c.createGain();
    hp.type = 'highpass'; hp.frequency.value = 220;
    lp.type = 'lowpass'; lp.frequency.value = 4200;
    g.gain.value = 0;
    src.connect(hp).connect(lp).connect(g).connect(this.out);
    // Im Kino voller Klang statt Roehrenlautsprecher
    return (v, full) => {
      g.gain.setTargetAtTime(v, c.currentTime, 0.12);
      hp.frequency.value = full ? 20 : 220;
      lp.frequency.value = full ? 18000 : 4200;
    };
  }
}
