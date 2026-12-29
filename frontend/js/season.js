// Tageszeit vor dem Fenster und Deko je nach Monat.
import * as THREE from 'three';
import { Builder } from './geometry.js';
import { CEILING } from './layout.js';
import { canvas, fitText, toTexture } from './textures.js';

// Zum Ausprobieren: ?datum=2026-10-31T20:00
const forced = new URLSearchParams(location.search).get('datum');
export function today() {
  const d = forced ? new Date(forced) : new Date();
  return Number.isNaN(d.getTime()) ? new Date() : d;
}
// Ostersonntag nach der gregorianischen Osterformel
export function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  return new Date(y, Math.floor(n / 31) - 1, (n % 31) + 1);
}
export function season(d = today()) {
  const m = d.getMonth() + 1, day = d.getDate();
  if (m === 12 && day >= 20 && day <= 26) return 'christmas';
  if ((m === 12 && day === 31) || (m === 1 && day === 1)) return 'newyear';
  if (m === 2 && day === 14) return 'valentine';
  if (m === 10) return 'halloween';
  // Drei Tage vor Ostersonntag bis Ostermontag
  const diff = Math.round((new Date(d.getFullYear(), d.getMonth(), day) - easter(d.getFullYear())) / 864e5);
  return diff >= -3 && diff <= 1 ? 'easter' : null;
}
const snowy = (d) => d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() === 1);
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const css = (c) => `rgb(${c})`;
// Uhrzeit: oben, Mitte, Horizont, Dunkelheit
const SKY = [
  [0, [8, 11, 34], [16, 20, 52], [34, 36, 74], 1], [5, [14, 18, 50], [40, 38, 84], [110, 72, 98], 0.9],
  [7, [86, 122, 178], [190, 170, 180], [248, 190, 140], 0.35], [9, [92, 154, 222], [150, 194, 236], [208, 226, 240], 0],
  [16, [88, 148, 216], [150, 190, 230], [220, 222, 224], 0], [18, [60, 66, 124], [160, 96, 124], [242, 146, 88], 0.45],
  [20, [20, 24, 66], [58, 46, 96], [120, 76, 100], 0.9], [24, [8, 11, 34], [16, 20, 52], [34, 36, 74], 1],
];
export function streetCanvas(date) {
  let h = date.getHours() + date.getMinutes() / 60;
  // Im Winter wird es frueher dunkel und spaeter hell
  const winter = Math.cos(((date.getMonth() + date.getDate() / 30) / 12) * Math.PI * 2);
  if (h > 12) h = Math.min(24, h + winter * 1.6); else h = Math.max(0, h - winter * 1.1);
  let i = 0;
  while (i < SKY.length - 2 && SKY[i + 1][0] <= h) i++;
  const a = SKY[i], b = SKY[i + 1], t = (h - a[0]) / (b[0] - a[0]);
  const dark = a[4] + (b[4] - a[4]) * t;
  const [c, g] = canvas(2048, 512);
  let s = 5;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const sky = g.createLinearGradient(0, 0, 0, 380);
  [1, 2, 3].forEach((k, n) => sky.addColorStop(n / 2, css(mix(a[k], b[k], t))));
  g.fillStyle = sky; g.fillRect(0, 0, 2048, 512);
  if (dark > 0.7) for (let n = 0; n < 90; n++) { g.fillStyle = `rgba(255,255,255,${r() * 0.8})`; g.fillRect(r() * 2048, r() * 200, 2, 2); }
  const snow = snowy(date);
  s = 5;
  for (let x = 0; x < 2048;) {
    const w = 90 + r() * 170, bh = 110 + r() * 170, tone = r();
    g.fillStyle = css(mix([150 + tone * 50, 128 + tone * 40, 116 + tone * 30], [26 + tone * 14, 26 + tone * 14, 48 + tone * 16], dark));
    g.fillRect(x, 380 - bh, w, bh);
    if (snow) { g.fillStyle = css(mix([255, 255, 255], [150, 164, 205], dark)); g.fillRect(x - 3, 374 - bh, w + 6, 10); }
    for (let wy = 395 - bh; wy < 350; wy += 26) for (let wx = x + 12; wx < x + w - 16; wx += 24) {
      const lit = r() > 0.55, warm = r() > 0.3;
      g.fillStyle = dark > 0.3 && lit ? (warm ? '#ffd98a' : '#9fc4ff') : css(mix([92, 112, 136], [18, 20, 40], dark));
      g.fillRect(wx, wy, 11, 14);
    }
    x += w + 4;
  }
  g.fillStyle = css(snow ? mix([238, 242, 248], [92, 102, 142], dark) : mix([112, 112, 118], [25, 26, 38], dark));
  g.fillRect(0, 380, 2048, 132);
  for (let n = 0; n < 9; n++) {
    const x = 120 + n * 230;
    if (dark > 0.3) {
      const gl = g.createRadialGradient(x, 210, 0, x, 210, 74);
      gl.addColorStop(0, `rgba(255,225,160,${dark})`); gl.addColorStop(1, 'rgba(255,200,120,0)');
      g.fillStyle = gl; g.fillRect(x - 74, 136, 148, 148);
    }
    g.fillStyle = '#14151d'; g.fillRect(x - 3, 212, 6, 184); g.fillRect(x - 9, 206, 18, 8);
  }
  return c;
}

export class Season {
  constructor(world, plan, streetMesh) {
    this.world = world;
    this.street = streetMesh;
    this.next = 0;
    const kind = season();
    if (snowy(today())) this.snowfall(plan);
    if (kind) this[kind](plan);
  }
  garland(plan, colors) {
    const { room } = plan, pts = [], span = 2;
    const line = (ax, az, bx, bz) => {
      const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(len / span));
      for (let i = 0; i < n * 10; i++) {
        const t = i / (n * 10), sag = Math.sin(((i % 10) / 10) * Math.PI) * 0.16;
        pts.push([ax + (bx - ax) * t, 2.98 - sag, az + (bz - az) * t]);
      }
    };
    const e = 0.06;
    line(room.x0 + e, room.z1 - e, room.x0 + e, room.z0 + e);
    line(room.x0 + e, room.z0 + e, room.x1 - e, room.z0 + e);
    line(room.x1 - e, room.z0 + e, room.x1 - e, room.z1 - e);
    const m = new THREE.InstancedMesh(new THREE.SphereGeometry(0.032, 8, 6), new THREE.MeshBasicMaterial(), pts.length);
    const c = new THREE.Color();
    pts.forEach((p, i) => { m.setMatrixAt(i, new THREE.Matrix4().setPosition(...p)); m.setColorAt(i, c.set(colors[i % colors.length])); });
    m.frustumCulled = false;
    this.world.add(m);
    this.lights = { m, colors, n: pts.length };
  }
  snowfall({ room }) {
    const N = 700, w = room.x1 - room.x0 + 8;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) pos.set([room.x0 - 4 + Math.random() * w, Math.random() * 4, room.z1 + 0.4 + Math.random() * 3.8], i * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.snow = new THREE.Points(g, new THREE.PointsMaterial({ color: '#fff', size: 0.05 }));
    this.snow.frustumCulled = false;
    this.world.add(this.snow);
  }
  // Haengt an Faeden ueber den Gaengen verteilt
  hang(plan, n, make, y = 2.75) {
    const { room } = plan;
    this.hung ||= [];
    for (let i = 0; i < n; i++) {
      const o = make(i), h = y + (i % 3) * 0.12;
      const line = new THREE.Mesh(new THREE.BoxGeometry(0.006, CEILING - h, 0.006), new THREE.MeshBasicMaterial({ color: '#c9ccd6' }));
      const g = new THREE.Group();
      line.position.y = (CEILING - h) / 2; g.add(line, o);
      g.position.set(room.x0 + 1.4 + ((i * 0.7549) % 1) * (room.x1 - room.x0 - 2.8), h, room.z1 - 0.9 - ((i * 0.5698 + 0.1) % 1) * (room.z1 - room.z0 - 2.5));
      this.world.add(g); this.hung.push(g);
    }
  }
  christmas(plan) {
    const { room, counter } = plan;
    this.garland(plan, ['#ff5a4a', '#ffd21f', '#4fd17a', '#5aa8ff']);
    const colors = ['#c8202c', '#d9a514', '#e9ecf2', '#1f7a46'].map((color) => new THREE.MeshPhongMaterial({ color, shininess: 90, specular: '#ffffff' }));
    const ball = new THREE.SphereGeometry(0.11, 18, 14);
    this.hang(plan, 26, (i) => new THREE.Mesh(ball, colors[i % 4]));
    // Geschenke unter dem Baum und auf der Kasse
    const b = new Builder();
    const gift = (x, y, z, w, h, d, c, r) => { b.box(x, y, z, x + w, y + h, z + d, c); b.box(x + w * 0.42, y, z - 0.004, x + w * 0.58, y + h + 0.004, z + d + 0.004, r); b.box(x - 0.004, y, z + d * 0.42, x + w + 0.004, y + h + 0.005, z + d * 0.58, r); };
    const tx = room.x0 + 1.1, tz = room.z1 - 1.0;
    gift(tx + 0.35, 0, tz - 0.55, 0.34, 0.24, 0.3, '#c8202c', '#ffd21f'); gift(tx + 0.45, 0, tz - 0.1, 0.26, 0.34, 0.26, '#1546b8', '#ffffff');
    gift(tx - 0.3, 0, tz - 0.72, 0.42, 0.18, 0.28, '#1f7a46', '#ffd21f'); gift(tx - 0.72, 0, tz - 0.35, 0.26, 0.26, 0.26, '#d9a514', '#c8202c');
    gift(counter.x + 1.2, 1.0, counter.z - 0.12, 0.3, 0.2, 0.24, '#c8202c', '#ffffff');
    this.world.add(new THREE.Mesh(b.build(), new THREE.MeshLambertMaterial({ vertexColors: true })));
    // Weihnachtsbaum am Schaufenster
    const tree = new THREE.Group();
    const green = new THREE.MeshLambertMaterial({ color: '#1f6b3a' });
    [[0.62, 0.8, 0.75], [0.5, 0.7, 1.2], [0.36, 0.6, 1.62]].forEach(([r, h, y]) => { const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 14), green); m.position.y = y; tree.add(m); });
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.16, 0.36, 14), new THREE.MeshLambertMaterial({ color: '#b3182d' }));
    pot.position.y = 0.18; tree.add(pot);
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.1), new THREE.MeshBasicMaterial({ color: '#ffd21f' }));
    star.position.y = 2.0; tree.add(star);
    const balls = ['#e3342f', '#ffd21f', '#5aa8ff', '#ffffff'];
    for (let i = 0; i < 34; i++) {
      const y = 0.5 + i * 0.04, a = i * 2.4, tier = y < 1.0 ? [0.62, 0.35, 0.8] : y < 1.45 ? [0.5, 0.85, 0.7] : [0.36, 1.32, 0.6];
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), new THREE.MeshBasicMaterial({ color: balls[i % 4] }));
      const r = tier[0] * (1 - (y - tier[1]) / tier[2]) + 0.01;
      m.position.set(Math.cos(a) * r, y, Math.sin(a) * r); tree.add(m);
    }
    tree.position.set(room.x0 + 1.1, 0, room.z1 - 1.0);
    this.world.add(tree);
    plan.colliders.push([room.x0 + 0.6, room.x0 + 1.6, room.z1 - 1.5, room.z1 - 0.5]);
  }
  newyear(plan) {
    const { room, counter } = plan;
    this.garland(plan, ['#ffd21f', '#ffffff', '#e8b81c', '#bfe0ff']);
    const mats = ['#e8b81c', '#c9ced8', '#1546b8', '#c8202c'].map((color) => new THREE.MeshPhongMaterial({ color, shininess: 80, specular: '#ffffff' }));
    const balloon = new THREE.SphereGeometry(0.17, 18, 16).scale(1, 1.2, 1);
    this.hang(plan, 30, (i) => new THREE.Mesh(balloon, mats[i % 4]), 2.65);
    // Luftschlangen
    for (let i = 0; i < 16; i++) {
      const pts = [];
      for (let k = 0; k < 40; k++) pts.push(new THREE.Vector3(Math.cos(k * 0.8) * 0.07, -k * 0.022, Math.sin(k * 0.8) * 0.07));
      const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, 0.008, 4), mats[(i + 1) % 4]);
      m.position.set(room.x0 + 1 + ((i * 0.7549 + 0.3) % 1) * (room.x1 - room.x0 - 2), CEILING, room.z1 - 0.8 - ((i * 0.5698) % 1) * 9);
      this.world.add(m);
    }
    const year = today().getMonth() === 0 ? today().getFullYear() : today().getFullYear() + 1;
    this.banner(plan, `PROSIT NEUJAHR ${year}!`, '#0b2a75', '#ffd21f');
    // Sektflasche und Glaeser
    const add = (g, color, x, y, z) => { const m = new THREE.Mesh(g, new THREE.MeshPhongMaterial({ color, shininess: 100 })); m.position.set(x, y, z); this.world.add(m); };
    const bx = counter.x + 1.35;
    add(new THREE.CylinderGeometry(0.045, 0.045, 0.2, 14), '#17452b', bx, 1.1, counter.z);
    add(new THREE.CylinderGeometry(0.016, 0.042, 0.12, 14), '#17452b', bx, 1.26, counter.z);
    add(new THREE.CylinderGeometry(0.019, 0.019, 0.07, 14), '#e8b81c', bx, 1.33, counter.z);
    for (const d of [-0.16, 0.15]) { add(new THREE.CylinderGeometry(0.024, 0.014, 0.12, 12), '#f3dc95', bx + d, 1.15, counter.z - 0.05); add(new THREE.CylinderGeometry(0.004, 0.024, 0.09, 12), '#e9eef5', bx + d, 1.045, counter.z - 0.05); }
    // Raketen: ein Partikelfeld, jede Rakete belegt einen festen Abschnitt
    this.per = 90;
    this.rockets = Array.from({ length: 7 }, (_, i) => ({ start: performance.now() + i * 600, x: 0, y: 0, color: null, burst: false }));
    const n = this.per * this.rockets.length, g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3).fill(-99), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this.fire = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.13, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.fire.frustumCulled = false;
    this.fireAt = { x0: (room.x0 + room.x1) / 2 - 8, w: 16, z: room.z1 + 4.6 };
    this.dirs = Array.from({ length: this.per }, () => { const a = Math.random() * 6.283, r = 0.35 + Math.sqrt(Math.random()) * 0.65; return [Math.cos(a) * r, Math.sin(a) * r]; });
    this.world.add(this.fire);
  }
  fireworks(now) {
    const p = this.fire.geometry.attributes.position, c = this.fire.geometry.attributes.color, col = new THREE.Color();
    this.rockets.forEach((r, k) => {
      let t = (now - r.start) / 1000;
      if (t > 3.1 || !r.color) {
        r.start = now + Math.random() * 1400; t = -1;
        r.x = this.fireAt.x0 + Math.random() * this.fireAt.w; r.y = 1.9 + Math.random() * 1.2;
        r.color = new THREE.Color().setHSL(Math.random(), 1, 0.62); r.size = 0.8 + Math.random() * 0.7;
      }
      for (let i = 0; i < this.per; i++) {
        const j = k * this.per + i;
        if (t < 0) p.setXYZ(j, 0, -99, 0);
        else if (t < 0.9) { // Aufstieg mit Schweif
          const s = Math.min(t / 0.9, 1) - i * 0.004;
          p.setXYZ(j, r.x, i < 26 && s > 0 ? 0.8 + (r.y - 0.8) * (1 - (1 - s) ** 2) : -99, this.fireAt.z);
          c.setXYZ(j, 1, 0.8 * (1 - i / 26), 0.4 * (1 - i / 26));
        } else {
          const e = t - 0.9, grow = 1 - Math.exp(-e * 2.6), f = Math.max(0, 1 - e / 2.2), d = this.dirs[(i + k * 13) % this.per];
          p.setXYZ(j, r.x + d[0] * grow * r.size, r.y + d[1] * grow * r.size - e * e * 0.14, this.fireAt.z);
          col.copy(r.color).multiplyScalar(f * (e > 1 && Math.random() > 0.6 ? 0.2 : 1));
          c.setXYZ(j, col.r, col.g, col.b);
        }
      }
      if (t > 0.9 && !r.burst) { r.burst = true; this.onBang?.(); } else if (t < 0.9) r.burst = false;
    });
    p.needsUpdate = c.needsUpdate = true;
  }
  banner({ room }, text, bg, fg) {
    const [c, g] = canvas(2048, 200);
    g.fillStyle = bg; g.fillRect(0, 0, 2048, 200);
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    fitText(g, text, 1960, 170); g.fillText(text, 1024, 108);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 0.45), new THREE.MeshBasicMaterial({ map: toTexture(c), side: THREE.DoubleSide }));
    const back = m.clone(); back.rotation.y = Math.PI; back.position.z = -0.01; m.material.side = THREE.FrontSide;
    const grp = new THREE.Group(); grp.add(m, back);
    grp.position.set((room.x0 + room.x1) / 2, 2.98, 3.0);
    this.world.add(grp);
  }
  easter(plan) {
    const { gondolas, counter, room } = plan;
    const pastel = ['#f6a6c1', '#ffe27a', '#9fd8f0', '#b7e3a1', '#c9b2ee', '#ffb98a'];
    this.garland(plan, pastel);
    this.banner(plan, 'FROHE OSTERN!', '#b7e3a1', '#1f5a34');
    const egg = new THREE.SphereGeometry(0.075, 16, 14).scale(1, 1.32, 1);
    const stripes = pastel.map((c, i) => {
      const [cv, g] = canvas(64, 64);
      g.fillStyle = c; g.fillRect(0, 0, 64, 64);
      g.strokeStyle = g.fillStyle = i % 2 ? '#ffffff' : pastel[(i + 3) % 6]; g.lineWidth = 5;
      g.beginPath(); for (let x = 0; x <= 64; x += 8) g.lineTo(x, 32 + (x % 16 ? 6 : -6)); g.stroke();
      for (let x = 4; x < 64; x += 13) { g.beginPath(); g.arc(x, 14, 3.5, 0, 7); g.arc(x, 50, 3.5, 0, 7); g.fill(); }
      return new THREE.MeshLambertMaterial({ map: toTexture(cv) });
    });
    this.hang(plan, 26, (i) => { const m = new THREE.Mesh(egg, stripes[i % 6]); m.scale.setScalar(1.5); return m; });
    const lay = (x, y, z, i) => { const m = new THREE.Mesh(egg, stripes[i % 6]); m.position.set(x, y + 0.07, z); m.rotation.set(1.2, i * 1.9, 0.4); this.world.add(m); };
    // Versteckte Eier auf den Regalen und im Laden
    gondolas.slice(0, 40).forEach((g, i) => { for (let k = 0; k < 2; k++) lay(g.x, 1.79, -0.4 - ((i * 0.618 + k * 0.5) % 1) * (g.len - 0.8), i * 2 + k); });
    for (let i = 0; i < 9; i++) lay(room.x0 + 0.35 + (i % 3) * 0.2, 0, room.z1 - 0.4 - Math.floor(i / 3) * 0.22, i);
    // Osterhase auf der Kasse mit Nest
    const fur = new THREE.MeshLambertMaterial({ color: '#a9764a' }), light = new THREE.MeshLambertMaterial({ color: '#f1dcc2' }), dark = new THREE.MeshBasicMaterial({ color: '#1d1712' });
    const h = new THREE.Group();
    const part = (g, m, x, y, z, s = [1, 1, 1], rz = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.scale.set(...s); o.rotation.z = rz; h.add(o); };
    const ball = new THREE.SphereGeometry(0.1, 18, 14);
    part(ball, fur, 0, 0.13, 0, [1, 1.3, 0.95]); part(ball, light, 0, 0.12, 0.035, [0.68, 1, 0.75]); part(ball, fur, 0, 0.31, 0, [0.78, 0.78, 0.78]);
    for (const s of [-1, 1]) { part(ball, fur, s * 0.035, 0.46, 0, [0.22, 1.05, 0.16], -s * 0.14); part(ball, light, s * 0.036, 0.46, 0.012, [0.12, 0.8, 0.1], -s * 0.14); part(ball, dark, s * 0.03, 0.33, 0.07, [0.1, 0.13, 0.08]); part(ball, fur, s * 0.06, 0.03, 0.07, [0.4, 0.3, 0.65]); }
    part(ball, new THREE.MeshLambertMaterial({ color: '#e58aa4' }), 0, 0.3, 0.078, [0.13, 0.1, 0.1]);
    h.position.set(counter.x + 1.45, 1.0, counter.z - 0.02); h.rotation.y = Math.PI;
    this.world.add(h);
    for (let i = 0; i < 4; i++) lay(counter.x + 1.12 + (i % 2) * 0.1, 1.0, counter.z - 0.1 + Math.floor(i / 2) * 0.12, i + 2);
  }
  valentine(plan) {
    const { counter } = plan;
    this.garland(plan, ['#ff4d6d', '#ff9db2', '#ffffff']);
    this.banner(plan, 'ALLES LIEBE ZUM VALENTINSTAG', '#c81e45', '#ffffff');
    const s = new THREE.Shape();
    s.moveTo(0, -0.17); s.bezierCurveTo(-0.3, 0.03, -0.18, 0.24, 0, 0.1); s.bezierCurveTo(0.18, 0.24, 0.3, 0.03, 0, -0.17);
    const heart = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 3, curveSegments: 14 }).center();
    const mats = ['#d81e46', '#ff6f8d', '#ffffff', '#a3122f'].map((color) => new THREE.MeshPhongMaterial({ color, shininess: 60 }));
    this.hang(plan, 46, (i) => { const m = new THREE.Mesh(heart, mats[i % 4]); m.scale.setScalar(0.8 + (i % 4) * 0.2); return m; }, 2.7);
    // Rosen auf der Kasse
    const x = counter.x + 1.4, green = new THREE.MeshLambertMaterial({ color: '#2f7a3f' });
    const vase = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.045, 0.2, 16), mats[2]); vase.position.set(x, 1.1, counter.z); this.world.add(vase);
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4, r = 0.03 + (i % 3) * 0.035, top = 1.42 - (i % 3) * 0.03;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.26, 6), green); stem.position.set(x + Math.cos(a) * r * 0.7, top - 0.13, counter.z + Math.sin(a) * r * 0.7);
      const rose = new THREE.Mesh(new THREE.TorusKnotGeometry(0.017, 0.011, 40, 8, 2, 3), mats[i % 2 ? 0 : 3]); rose.position.set(x + Math.cos(a) * r, top, counter.z + Math.sin(a) * r);
      this.world.add(stem, rose);
    }
  }
  halloween(plan) {
    const { room, counter } = plan;
    this.garland(plan, ['#ff8a1f', '#7a3fb5']);
    const pumpkin = (x, y, z, s, ry) => {
      const g = new THREE.Group();
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.2, 18, 14), new THREE.MeshLambertMaterial({ color: '#e8741c' }));
      m.scale.y = 0.8; g.add(m);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.035, 0.09, 8), new THREE.MeshLambertMaterial({ color: '#3f5a24' }));
      stem.position.y = 0.18; g.add(stem);
      const f = new Builder();
      const tri = (a, b, c) => f.quad(a, b, c, c, '#ffe27a');
      const at = (px, py) => [px, py, 0.202 - (px * px + py * py) * 2.4];
      tri(at(-0.1, 0.03), at(-0.03, 0.03), at(-0.065, 0.085)); tri(at(0.03, 0.03), at(0.1, 0.03), at(0.065, 0.085));
      f.quad(at(-0.07, -0.075), at(0.07, -0.075), at(0.11, -0.02), at(-0.11, -0.02), '#ffe27a');
      g.add(new THREE.Mesh(f.build(), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
      g.position.set(x, y + 0.16 * s, z); g.scale.setScalar(s); g.rotation.y = ry;
      this.world.add(g);
    };
    pumpkin(counter.x + 1.45, 1.0, counter.z, 0.9, Math.PI);
    const cx = (room.x0 + room.x1) / 2;
    for (const [dx, s, r] of [[-1.7, 1.5, 3.3], [-2.2, 1, 3.6], [1.7, 1.3, 2.9]]) pumpkin(cx + dx, 0, room.z1 - 0.5, s, r);
    // Fledermaeuse, haengen unter der Decke und schaukeln
    const [c, g] = canvas(128, 64);
    g.fillStyle = '#17131f'; g.beginPath(); g.moveTo(64, 14);
    for (const [x, y] of [[70, 6], [74, 18], [96, 10], [126, 26], [110, 30], [100, 44], [84, 36], [64, 56], [44, 36], [28, 44], [18, 30], [2, 26], [32, 10], [54, 18], [58, 6]]) g.lineTo(x, y);
    g.fill();
    const t = toTexture(c);
    this.bats = [];
    for (let i = 0; i < 14; i++) {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.23), new THREE.MeshBasicMaterial({ map: t, transparent: true, side: THREE.DoubleSide, alphaTest: 0.4 }));
      b.position.set(room.x0 + 1.5 + ((i * 0.7549) % 1) * (room.x1 - room.x0 - 3), 2.9 + (i % 3) * 0.1, 5.8 - ((i * 0.5698) % 1) * 6);
      this.world.add(b); this.bats.push(b);
    }
  }
  update(now, dt, calm) {
    if (now > this.next) {
      this.next = now + 5 * 60 * 1000;
      this.street.material.map?.dispose();
      this.street.material.map = toTexture(streetCanvas(today()));
      this.street.material.needsUpdate = true;
    }
    if (calm) return;
    if (this.snow) {
      const a = this.snow.geometry.attributes.position;
      for (let i = 0; i < a.count; i++) {
        let y = a.getY(i) - dt * (0.55 + (i % 7) * 0.06);
        if (y < 0) y = 4;
        a.setY(i, y);
        a.setX(i, a.getX(i) + Math.sin(now / 900 + i) * dt * 0.12);
      }
      a.needsUpdate = true;
    }
    if (this.fire) this.fireworks(now);
    this.hung?.forEach((g, i) => { g.rotation.y = Math.sin(now / 2400 + i * 1.7) * 0.9; });
    this.bats?.forEach((b, i) => { b.rotation.set(0, Math.sin(now / 1500 + i) * 0.6, Math.sin(now / 700 + i * 2) * 0.16); });
    if (this.lights && now > (this.lights.next || 0)) {
      this.lights.next = now + 700;
      this.lights.shift = (this.lights.shift || 0) + 1;
      const c = new THREE.Color(), { m, colors, n, shift } = this.lights;
      for (let i = 0; i < n; i++) m.setColorAt(i, c.set(colors[(i + shift) % colors.length]));
      m.instanceColor.needsUpdate = true;
    }
  }
}
