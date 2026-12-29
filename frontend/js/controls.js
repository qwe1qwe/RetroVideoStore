// Ego-Steuerung: Maus/Tastatur mit Pointer Lock, sonst Ziehen und Touch-Joystick.
const KEYS = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r' };
const RADIUS = 0.28;
const EYE = 1.66;
const EYE_LOW = 0.92;
// Strg+W & Co. gibt Chrome nur im Vollbild und nur ueber https oder localhost frei
export const canLockKeys = !!(window.isSecureContext && navigator.keyboard?.lock && document.documentElement.requestFullscreen);

export class Controls {
  constructor(dom, { onPick, onLockChange }) {
    this.dom = dom;
    this.x = 0; this.z = 0; this.yaw = 0; this.pitch = 0;
    this.vx = 0; this.vz = 0; this.walked = 0;
    this.enabled = false;
    this.eye = EYE; this.lift = 0; this.vy = 0;
    this.duck = false; this.duckAt = 0; this.ctrl = false;
    this.keys = {};
    this.stick = { x: 0, y: 0 };
    this.colliders = [];
    this.room = null;
    this.touch = matchMedia('(pointer: coarse)').matches;
    this.noLock = this.touch || !dom.requestPointerLock;
    this.onPick = onPick;

    addEventListener('keydown', (e) => {
      if (e.target.closest?.('input,textarea') || e.metaKey || e.altKey) return;
      if (e.ctrlKey && this.enabled) e.preventDefault();
      if (e.key === 'Control' && !this.keysLocked) { this.ctrl = true; return; } // sonst waere Strg+W der Tab
      if (e.key === 'Control' || (e.code === 'KeyC' && !e.ctrlKey)) {
        // Halten duckt solange gedrueckt, kurzes Antippen bleibt geduckt
        if (this.enabled && !e.repeat) { this.duck = !this.duck; this.duckAt = this.duck ? performance.now() : 0; }
        this.ctrl = e.key === 'Control';
        return;
      }
      if (e.code === 'Space' && this.enabled) {
        e.preventDefault();
        if (!e.repeat && this.lift === 0) { this.vy = 3.4; this.duck = false; }
        return;
      }
      if (KEYS[e.code]) { this.keys[KEYS[e.code]] = true; if (this.enabled) e.preventDefault(); }
      if (e.key === 'Shift') this.keys.run = true;
    });
    addEventListener('keyup', (e) => {
      if (KEYS[e.code]) this.keys[KEYS[e.code]] = false;
      if (e.key === 'Shift') this.keys.run = false;
      if (e.key === 'Control' || e.code === 'KeyC') {
        this.ctrl = false;
        if (this.duck && this.duckAt && performance.now() - this.duckAt > 300) this.duck = false;
      }
    });
    addEventListener('blur', () => { this.keys = {}; this.ctrl = false; });
    // Strg+W laesst sich nicht abfangen: vor dem Schliessen wenigstens nachfragen
    addEventListener('beforeunload', (e) => { if (this.enabled && this.ctrl) e.preventDefault(); });

    document.addEventListener('pointerlockchange', () => onLockChange(this.locked));
    addEventListener('mousemove', (e) => {
      if (!this.locked || !this.enabled) return;
      // Manche Browser liefern beim Einrasten einzelne Riesenspruenge
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.look(e.movementX * 0.0021, e.movementY * 0.0021);
    });

    let drag = null;
    dom.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      if (this.locked) { if (e.button === 0) this.onPick(null); return; }
      if (!this.noLock) { this.lock(); return; }
      if (drag) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
      dom.setPointerCapture(e.pointerId);
    });
    dom.addEventListener('pointermove', (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      if (this.enabled && drag.moved > 6) this.look(-dx * 0.0045, -dy * 0.0045);
    });
    const end = (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      if (drag.moved <= 6 && this.enabled && e.type === 'pointerup') this.onPick({ x: e.clientX, y: e.clientY });
      drag = null;
    };
    dom.addEventListener('pointerup', end);
    dom.addEventListener('pointercancel', end);
  }
  get keysLocked() { return canLockKeys && !!document.fullscreenElement; }
  async fullscreen(on) {
    try {
      if (!on) { if (document.fullscreenElement) await document.exitFullscreen(); return; }
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      await navigator.keyboard.lock();
    } catch (_) { /* ohne Vollbild geht es mit C zum Ducken weiter */ }
  }
  get locked() { return document.pointerLockElement === this.dom; }
  async lock() {
    if (this.noLock || this.locked) return;
    try {
      const lock = this.dom.requestPointerLock(); // vor dem Vollbild, das verbraucht den Klick
      if (canLockKeys && !this.windowed && !document.fullscreenElement) this.fullscreen(true);
      await lock;
    } catch (e) {
      // Kurz nach Esc sperrt der Browser das Einrasten; nur echte Verbote schalten um
      if (e.name === 'NotSupportedError' || e.name === 'WrongDocumentError') this.noLock = true;
    }
  }
  unlock() { if (this.locked) document.exitPointerLock(); }
  look(dx, dy) {
    this.yaw -= dx;
    this.pitch = Math.max(-1.35, Math.min(1.2, this.pitch - dy));
  }
  bindStick(el, knob) {
    let id = null;
    const move = (e) => {
      const r = el.getBoundingClientRect(), R = r.width / 2;
      let x = (e.clientX - r.left - R) / R, y = (e.clientY - r.top - R) / R;
      const l = Math.hypot(x, y);
      if (l > 1) { x /= l; y /= l; }
      this.stick = { x, y };
      knob.style.transform = `translate(${x * R * 0.55}px,${y * R * 0.55}px)`;
    };
    el.addEventListener('pointerdown', (e) => { id = e.pointerId; el.setPointerCapture(id); move(e); });
    el.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
    const up = (e) => { if (e.pointerId === id) { id = null; this.stick = { x: 0, y: 0 }; knob.style.transform = ''; } };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }
  blocked(x, z) {
    const r = this.room;
    if (r && (x < r.x0 + RADIUS || x > r.x1 - RADIUS || z < r.z0 + RADIUS || z > r.z1 - RADIUS)) return true;
    return this.colliders.some(([a, b, c, d]) => x > a - RADIUS && x < b + RADIUS && z > c - RADIUS && z < d + RADIUS);
  }
  update(dt) {
    let mx = 0, mz = 0;
    if (this.enabled) {
      mx = (this.keys.r ? 1 : 0) - (this.keys.l ? 1 : 0) + this.stick.x;
      mz = (this.keys.b ? 1 : 0) - (this.keys.f ? 1 : 0) + this.stick.y;
      const l = Math.hypot(mx, mz);
      if (l > 1) { mx /= l; mz /= l; }
    }
    const speed = this.duck ? 1.5 : this.keys.run ? 6.5 : 3.1;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    const tx = (mx * c + mz * s) * speed, tz = (-mx * s + mz * c) * speed;
    const k = 1 - Math.exp(-dt * 11);
    this.vx += (tx - this.vx) * k;
    this.vz += (tz - this.vz) * k;
    const nx = this.x + this.vx * dt, nz = this.z + this.vz * dt;
    if (!this.blocked(nx, this.z)) this.x = nx; else this.vx = 0; // an Regalen entlanggleiten
    if (!this.blocked(this.x, nz)) this.z = nz; else this.vz = 0;
    if (this.lift === 0) this.walked += Math.hypot(this.vx, this.vz) * dt;
    this.eye += ((this.duck ? EYE_LOW : EYE) - this.eye) * k;
    if (this.vy || this.lift) {
      this.vy -= 9.8 * dt;
      this.lift += this.vy * dt;
      if (this.lift <= 0) { this.lift = 0; this.vy = 0; }
    }
  }
}
