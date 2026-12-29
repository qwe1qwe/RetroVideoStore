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
    this.eye = EYE; this.lift = 0; this.vy = 0; this.grounded = true;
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
        if (this.enabled && !e.repeat) this.toggleDuck();
        this.ctrl = e.key === 'Control';
        return;
      }
      if (e.code === 'Space' && this.enabled) {
        e.preventDefault();
        if (!e.repeat) this.jump();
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
      if (this.locked) { if (e.button === 0) this.onPick(null); else if (e.button === 2) this.onPunch?.(); return; }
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
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    this.padMove = { x: 0, y: 0 };
    this.stun = 0;
    this.floored = 0;
  }
  get keysLocked() { return canLockKeys && !!document.fullscreenElement; }
  async fullscreen(on) {
    try {
      if (!on) { if (document.fullscreenElement) await document.exitFullscreen(); return; }
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      if (canLockKeys) await navigator.keyboard.lock();
    } catch (_) { /* ohne Vollbild geht es mit C zum Ducken weiter */ }
  }
  sit(x, z) { this.seat = { x, z }; this.duck = false; this.yaw = 0; this.pitch = 0.08; }
  stand() {
    if (!this.seat) return;
    this.z = this.seat.z - 0.62; // in den Gang davor
    this.x = this.seat.x;
    this.seat = null;
    this.lift = this.vy = 0;
  }
  toggleDuck() { this.duck = !this.duck; this.duckAt = this.duck ? performance.now() : 0; }
  jump() {
    if (this.seat) { this.stand(); return; }
    if (!this.grounded || this.floored) return;
    // Vor einer Theke oder Kiste reicht der Sprung gerade hinauf
    const fx = -Math.sin(this.yaw) * 0.55, fz = -Math.cos(this.yaw) * 0.55;
    const up = Math.max(this.ground(this.x + fx, this.z + fz), this.ground(this.x + fx * 0.4, this.z + fz * 0.4)) - this.lift;
    this.vy = up > 0.05 ? Math.max(3.4, Math.sqrt(2 * 9.8 * (up + 0.2))) : 3.4;
    this.duck = false;
    this.grounded = false;
  }
  // Hoehe der Standflaeche: Boden oder das, worauf man springen kann
  ground(x, z) {
    let h = 0;
    for (const [a, b, c, d, top] of this.colliders) if (top && x > a - RADIUS && x < b + RADIUS && z > c - RADIUS && z < d + RADIUS) h = Math.max(h, top);
    return h;
  }
  // Treffer: wegstossen, kurz keine Kontrolle; bei K.o. liegt man am Boden
  knock(dx, dz, force, ko) {
    this.stand();
    this.vx = dx * force; this.vz = dz * force;
    this.stun = ko ? 3.2 : 0.32;
    this.floored = ko ? 3.2 : 0;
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
    // Der Joystick springt dorthin, wo der Daumen aufsetzt; ganz aussen wird gerannt
    const base = knob.parentElement, R = 62;
    let id = null, ox = 0, oy = 0, moved = 0, t0 = 0;
    const move = (e) => {
      let x = (e.clientX - ox) / R, y = (e.clientY - oy) / R;
      const l = Math.hypot(x, y);
      moved = Math.max(moved, l);
      this.stickRun = l > 1.25;
      base.classList.toggle('run', this.stickRun);
      if (l > 1) { x /= l; y /= l; }
      this.stick = { x, y };
      knob.style.transform = `translate(${x * R * 0.55}px,${y * R * 0.55}px)`;
    };
    el.addEventListener('pointerdown', (e) => {
      if (id != null) return;
      id = e.pointerId; el.setPointerCapture(id);
      ox = e.clientX; oy = e.clientY; moved = 0; t0 = performance.now();
      const r = el.getBoundingClientRect();
      base.style.left = ox - r.left - R + 'px'; base.style.top = oy - r.top - R + 'px'; base.style.bottom = 'auto';
      move(e);
    });
    el.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
    const up = (e) => { if (e.pointerId !== id) return;
      id = null; this.stick = { x: 0, y: 0 }; this.stickRun = false;
      knob.style.transform = base.style.left = base.style.top = base.style.bottom = '';
      base.classList.remove('run');
      if (e.type === 'pointerup' && moved < 0.12 && performance.now() - t0 < 300 && this.enabled) this.onPick({ x: e.clientX, y: e.clientY });
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }
  blocked(x, z) {
    if (this.zones && !this.zones.some((r) => x >= r.x0 + RADIUS && x <= r.x1 - RADIUS && z >= r.z0 + RADIUS && z <= r.z1 - RADIUS)) return true;
    return this.colliders.some(([a, b, c, d, top]) => !(top && this.lift >= top - 0.04) && x > a - RADIUS && x < b + RADIUS && z > c - RADIUS && z < d + RADIUS);
  }
  update(dt) {
    let mx = 0, mz = 0;
    this.stun = Math.max(0, this.stun - dt);
    this.floored = Math.max(0, this.floored - dt);
    if (this.enabled && !this.stun) {
      mx = (this.keys.r ? 1 : 0) - (this.keys.l ? 1 : 0) + this.stick.x + this.padMove.x;
      mz = (this.keys.b ? 1 : 0) - (this.keys.f ? 1 : 0) + this.stick.y + this.padMove.y;
      const l = Math.hypot(mx, mz);
      if (l > 1) { mx /= l; mz /= l; }
    }
    if (this.seat) {
      if (Math.hypot(mx, mz) > 0.4) this.stand();
      else {
        const s = 1 - Math.exp(-dt * 8);
        this.x += (this.seat.x - this.x) * s; this.z += (this.seat.z - 0.05 - this.z) * s;
        this.eye += (1.16 - this.eye) * s;
        this.vx = this.vz = this.lift = this.vy = 0; this.grounded = true;
        return;
      }
    }
    const speed = this.duck ? 1.5 : this.keys.run || this.stickRun || this.padRun ? 6.5 : 3.1;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    const tx = (mx * c + mz * s) * speed, tz = (-mx * s + mz * c) * speed;
    const e = 1 - Math.exp(-dt * 11);
    const k = this.stun ? 1 - Math.exp(-dt * 3.5) : e;
    this.vx += (tx - this.vx) * k;
    this.vz += (tz - this.vz) * k;
    const nx = this.x + this.vx * dt, nz = this.z + this.vz * dt;
    if (!this.blocked(nx, this.z)) this.x = nx; else this.vx = 0; // an Regalen entlanggleiten
    if (!this.blocked(this.x, nz)) this.z = nz; else this.vz = 0;
    if (this.grounded) this.walked += Math.hypot(this.vx, this.vz) * dt;
    this.eye += ((this.floored > 0.5 ? 0.35 : this.duck ? EYE_LOW : EYE) - this.eye) * e;
    const floor = this.ground(this.x, this.z);
    if (this.vy || this.lift > floor) {
      this.grounded = false;
      this.vy -= 9.8 * dt;
      this.lift += this.vy * dt;
      if (this.lift > 1.45) { this.lift = 1.45; this.vy = Math.min(0, this.vy); } // Decke
    }
    if (this.lift <= floor && this.vy <= 0) { this.lift = floor; this.vy = 0; this.grounded = true; }
  }
}
