// Figuren: Mitspieler und der Verkaeufer.
import * as THREE from 'three';
import { FONT, canvas, toTexture, wrap } from './textures.js';
import { coverUrl } from './covers.js';

const SHIRTS = ['#c7324a', '#1c8c6a', '#d9791a', '#6b3fa0', '#2c7fb8', '#a8326e', '#5d7a1f', '#b8941f'];
const PANTS = ['#2b3a5c', '#4a4238', '#1f2430', '#5a6478'];
const HAIR = ['#2a1b12', '#5b3a1e', '#a8752e', '#1a1a1e', '#7a2f1a'];
const SKIN = ['#f0c8a4', '#d9a37a', '#a8714b', '#7a4a30'];
const hash = (s) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const geo = {
  leg: new THREE.CapsuleGeometry(0.075, 0.62, 4, 10).translate(0, -0.36, 0),
  arm: new THREE.CapsuleGeometry(0.05, 0.46, 4, 10).translate(0, -0.26, 0),
  body: new THREE.CapsuleGeometry(0.17, 0.36, 6, 16),
  head: new THREE.SphereGeometry(0.115, 20, 16),
  hair: new THREE.SphereGeometry(0.125, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
  shoe: new THREE.BoxGeometry(0.11, 0.07, 0.24),
  hand: new THREE.SphereGeometry(0.055, 12, 10),
  eye: new THREE.SphereGeometry(0.014, 8, 8),
  peak: new THREE.CylinderGeometry(0.11, 0.11, 0.012, 20, 1, false, 0, Math.PI).rotateY(Math.PI / 2),
  cover: new THREE.BoxGeometry(0.165, 0.2475, 0.026),
};
const mat = (color) => new THREE.MeshLambertMaterial({ color });

function speech(lines, { size = 40, bg = '#0b2a75', fg = '#ffffff', tail = false } = {}) {
  const [c, g] = canvas(8, 8);
  g.font = `600 ${size}px ${FONT}`;
  const w = Math.ceil(Math.max(...lines.map((l) => g.measureText(l).width))) + size;
  const h = Math.ceil(lines.length * size * 1.15 + size * 0.7);
  c.width = w; c.height = h + (tail ? 24 : 0);
  g.fillStyle = bg;
  g.beginPath(); g.roundRect(0, 0, w, h, size * 0.25); g.fill();
  if (tail) { g.beginPath(); g.moveTo(w / 2 - 18, h - 1); g.lineTo(w / 2 + 18, h - 1); g.lineTo(w / 2, h + 24); g.fill(); }
  g.fillStyle = fg; g.font = `600 ${size}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  lines.forEach((l, i) => g.fillText(l, w / 2, size * 0.92 + i * size * 1.15));
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: toTexture(c), transparent: true }));
  s.scale.set(c.width * 0.0034, c.height * 0.0034, 1);
  s.center.set(0.5, 0);
  return s;
}

export class Person {
  constructor(name, { uniform = false } = {}) {
    const h = hash(name);
    const g = (this.group = new THREE.Group());
    const shirt = mat(uniform ? '#1546b8' : SHIRTS[h % SHIRTS.length]);
    const pants = mat(uniform ? '#c9b78f' : PANTS[(h >>> 3) % PANTS.length]);
    const skin = mat(SKIN[(h >>> 5) % SKIN.length]), shoe = mat('#e9e9ec'), hair = mat(HAIR[(h >>> 7) % HAIR.length]);
    const part = (geom, m, x, y, z, parent = g) => { const o = new THREE.Mesh(geom, m); o.position.set(x, y, z); parent.add(o); return o; };
    // Blick nach -z, wie die Kamera
    this.legs = [-0.09, 0.09].map((x) => {
      const l = part(geo.leg, pants, x, 0.84, 0);
      part(geo.shoe, shoe, 0, -0.79, -0.045, l);
      return l;
    });
    this.top = new THREE.Group();
    this.top.position.y = 0.84;
    g.add(this.top);
    const body = part(geo.body, shirt, 0, 0.28, 0, this.top);
    body.scale.z = 0.68;
    this.arms = [-0.225, 0.225].map((x) => {
      const a = part(geo.arm, shirt, x, 0.5, 0, this.top);
      a.rotation.order = 'YXZ';
      part(geo.hand, skin, 0, -0.55, 0, a);
      return a;
    });
    this.head = new THREE.Group();
    this.head.position.y = 0.76;
    this.top.add(this.head);
    part(geo.head, skin, 0, 0, 0, this.head).scale.y = 1.14;
    for (const x of [-0.042, 0.042]) part(geo.eye, mat('#1a1a1e'), x, 0.02, -0.106, this.head);
    if (uniform || h & 1024) {
      const cap = uniform ? mat('#ffd21f') : shirt;
      part(geo.hair, cap, 0, 0.03, 0, this.head);
      part(geo.peak, cap, 0, 0.045, -0.09, this.head);
    } else part(geo.hair, hair, 0, 0.03, 0.012, this.head).rotation.x = 0.28;
    // Weicher Schatten
    const [sc, sg] = canvas(64, 64);
    const r = sg.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(5,8,30,.6)'); r.addColorStop(1, 'rgba(5,8,30,0)');
    sg.fillStyle = r; sg.fillRect(0, 0, 64, 64);
    this.shadow = part(new THREE.PlaneGeometry(0.8, 0.8).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: toTexture(sc), transparent: true, depthWrite: false }), 0, 0.02, 0);
    this.tag = speech([name], uniform ? { size: 34, bg: '#ffd21f', fg: '#0b2a75' } : {});
    g.add(this.tag);
    this.phase = 0; this.waveUntil = 0; this.pointUntil = 0; this.pointPitch = 0;
    this.to = null; this.headPitch = 0; this.headYaw = 0; this.eyeY = 1.66; this.speed = 0;
  }
  // Neue Zielposition; Zwischenschritte werden geglaettet
  punch() { this.punchAt = performance.now(); this.fist = 1 - (this.fist || 0); }
  hit(ko) {
    const now = performance.now();
    this.hitAt = now;
    if (ko) { this.koUntil = now + 2900; this.say('K. o.!', 3); }
  }
  target(p) {
    if (!this.to) { this.group.position.set(p.x, 0, p.z); this.group.rotation.y = p.y; }
    this.to = p;
  }
  say(text, seconds = 6) {
    this.hush();
    const g = canvas(8, 8)[1];
    g.font = `600 40px ${FONT}`;
    this.bubble = speech(wrap(g, text, 460, 5), { bg: '#ffffff', fg: '#161a28', tail: true });
    this.bubble.position.y = 1.98;
    this.group.add(this.bubble);
    this.sayUntil = performance.now() + seconds * 1000;
  }
  hush() {
    if (!this.bubble) return;
    this.group.remove(this.bubble);
    this.bubble.material.map.dispose(); this.bubble.material.dispose();
    this.bubble = null;
  }
  hold(item) {
    const k = item?.ratingKey || null;
    if (k === this.heldKey) return;
    this.heldKey = k;
    if (this.box) { this.top.remove(this.box); this.box.material.map?.dispose(); this.box.material.dispose(); this.box = null; }
    if (!item) return;
    const m = new THREE.MeshBasicMaterial({ color: '#777' });
    this.box = new THREE.Mesh(geo.cover, m);
    this.box.position.set(0.12, 0.36, -0.42);
    this.box.rotation.set(-0.45, Math.PI, 0); // Vorderseite zum Gesicht
    this.top.add(this.box);
    const url = coverUrl(item, 288, 432);
    if (url) new THREE.TextureLoader().load(url, (t) => {
      if (this.box?.material !== m) { t.dispose(); return; }
      t.colorSpace = THREE.SRGBColorSpace;
      m.map = t; m.color.set('#fff'); m.needsUpdate = true;
    });
  }
  update(dt, now) {
    const k = 1 - Math.exp(-dt * 10), g = this.group;
    if (this.to) {
      const px = g.position.x, pz = g.position.z;
      const far = Math.hypot(this.to.x - px, this.to.z - pz) > 6; // Teleport per Suche
      g.position.x += (this.to.x - px) * (far ? 1 : k);
      g.position.z += (this.to.z - pz) * (far ? 1 : k);
      let d = (this.to.y - g.rotation.y) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2;
      g.rotation.y += d * k;
      this.headPitch += (this.to.p - this.headPitch) * k;
      this.eyeY += (this.to.e - this.eyeY) * k;
      this.lift = (this.lift || 0) + ((this.to.l || 0) - (this.lift || 0)) * k;
      const v = far ? 0 : Math.hypot(g.position.x - px, g.position.z - pz) / Math.max(dt, 0.001);
      this.speed += (v - this.speed) * k;
    }
    // Geduckt: Rumpf runter, Knie angedeutet. Gesprungen: ganze Figur hoch
    const crouch = this.to?.s ? 0 : now < (this.koUntil || 0) + 500 ? 0 : Math.max(0, Math.min(1, (1.66 - this.eyeY) / 0.74));
    g.position.y = this.lift || 0;
    this.shadow.position.y = 0.02 - g.position.y;
    this.top.position.y = 0.84 - crouch * 0.42;
    this.top.rotation.x = -crouch * 0.35;
    this.phase += this.speed * dt * 4.2;
    const swing = Math.min(0.62, this.speed * 0.24) * Math.sin(this.phase);
    this.legs.forEach((l, i) => {
      l.position.y = 0.84 - crouch * 0.36;
      l.rotation.x = (i ? -swing : swing) + crouch * 0.5;
      l.scale.y = 1 - crouch * 0.42;
    });
    if (this.to?.s) { // sitzt im Kino
      this.top.position.y = 0.5;
      this.top.rotation.x = 0;
      this.legs.forEach((l) => { l.position.y = 0.5; l.rotation.x = 1.4; l.scale.y = 0.62; });
      g.position.y = 0;
    }
    this.head.rotation.set(this.headPitch * 0.7 + crouch * 0.35, this.headYaw, 0);
    const [left, right] = this.arms;
    const aim = [-swing * 0.8, swing * 0.8, 0.06];
    if (this.box) { aim[0] = 1.15; aim[1] = 1.15; }
    if (now < this.waveUntil) { aim[1] = 0; aim[2] = 2.65 + Math.sin(now / 95) * 0.32; }
    else if (now < this.pointUntil) aim[1] = Math.PI / 2 + this.pointPitch;
    const jab = now - (this.punchAt || -1e4);
    if (jab < 260) {
      const arm = this.arms[this.fist], out = jab < 130;
      arm.rotation.x = out ? 1.62 : 0.8;
      arm.position.z = out ? -0.16 : 0;
      aim[this.fist] = arm.rotation.x;
      this.top.rotation.y = (this.fist ? 1 : -1) * (out ? 0.45 : 0.15);
    } else { left.position.z = right.position.z = 0; this.top.rotation.y *= 1 - k; }
    // Taumeln nach einem Treffer, bei K.o. auf den Ruecken fallen
    const reel = Math.max(0, 1 - (now - (this.hitAt || -1e4)) / 420);
    this.top.rotation.x += reel * 0.75;
    this.fall = (this.fall || 0) + ((now < (this.koUntil || 0) ? 1 : 0) - (this.fall || 0)) * k;
    this.group.rotation.order = 'YXZ';
    this.group.rotation.x = this.fall * 1.5;
    if (this.fall > 0.02) { g.position.y += this.fall * 0.14; this.shadow.position.y = 0; }
    left.rotation.x += (aim[0] - left.rotation.x) * k;
    left.rotation.z = -0.06;
    right.rotation.x += (aim[1] - right.rotation.x) * k;
    right.rotation.z += (aim[2] - right.rotation.z) * k;
    this.tag.position.y = this.top.position.y + 0.98;
    if (this.bubble) {
      this.bubble.position.y = this.tag.position.y + 0.2;
      if (now > this.sayUntil) this.hush();
    }
  }
  dispose() {
    this.hush();
    this.hold(null);
    this.group.removeFromParent();
    this.group.traverse((o) => { o.material?.map?.dispose(); o.material?.dispose(); });
  }
}
