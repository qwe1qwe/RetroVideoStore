// Controller (Standardbelegung: Xbox, PlayStation, die meisten anderen).
const DEAD = 0.16;
const axis = (v) => { const a = Math.abs(v); return a < DEAD ? 0 : Math.sign(v) * ((a - DEAD) / (1 - DEAD)) ** 1.6; };
const NAMES = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'back', 'start', 'l3', 'r3', 'up', 'down', 'left', 'right'];

export class Pad {
  // on(name): Knopf gedrueckt; sticks(state, dt): Hebel in jedem Bild
  constructor({ on, sticks, onUse }) {
    Object.assign(this, { on, sticks, onUse });
    this.prev = {};
    this.repeat = {};
  }
  read() { return [...(navigator.getGamepads?.() || [])].find((p) => p?.connected && p.axes.length >= 4) || null; }
  update(dt, now) {
    const p = (this.pad = this.read());
    if (!p) { this.prev = {}; return; }
    const s = { lx: axis(p.axes[0]), ly: axis(p.axes[1]), rx: axis(p.axes[2]), ry: axis(p.axes[3]), down: {} };
    NAMES.forEach((n, i) => { s.down[n] = (p.buttons[i]?.value || 0) > 0.4 || !!p.buttons[i]?.pressed; });
    if (s.lx || s.ly || s.rx || s.ry || Object.values(s.down).some(Boolean)) this.onUse();
    this.sticks(s, dt);
    for (const n of NAMES) {
      const cross = n === 'up' || n === 'down' || n === 'left' || n === 'right';
      if (s.down[n] && !this.prev[n]) { this.repeat[n] = now + 380; this.on(n); }
      else if (cross && s.down[n] && now > this.repeat[n]) { this.repeat[n] = now + 120; this.on(n, true); }
    }
    this.prev = s.down;
  }
  rumble(strength, ms) {
    this.pad?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength })?.catch?.(() => {});
  }
}

// Naechstes bedienbares Element in einer Richtung, fuer Menues ohne Maus
export function moveFocus(root, dir) {
  const all = [...root.querySelectorAll('button, input, a[href]')].filter((e) => !e.disabled && e.offsetParent);
  if (!all.length) return;
  const cur = document.activeElement;
  if (!all.includes(cur)) { all[0].focus(); return; }
  const c = cur.getBoundingClientRect(), cx = c.left + c.width / 2, cy = c.top + c.height / 2;
  const [dx, dy] = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[dir];
  let best = null, score = Infinity;
  for (const e of all) {
    if (e === cur) continue;
    const r = e.getBoundingClientRect(), x = r.left + r.width / 2 - cx, y = r.top + r.height / 2 - cy;
    const along = x * dx + y * dy, side = Math.abs(x * dy) + Math.abs(y * dx);
    if (along < 4) continue;
    if (along + side * 2.2 < score) { score = along + side * 2.2; best = e; }
  }
  best?.focus();
  best?.scrollIntoView({ block: 'nearest' });
}
