// Kino, Hinterzimmer, Quizautomat, Ladenkatze, Popcorn und goldenes Ticket.
import * as THREE from 'three';
import { Builder } from './geometry.js';
import { CEILING, DEPT } from './layout.js';
import { FONT, canvas, carpet, fitText, logo, toTexture } from './textures.js';

const basic = (o) => new THREE.MeshBasicMaterial(o);
const seeded = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

export class Extras {
  constructor(store, plan, hooks) {
    Object.assign(this, { store, plan, hooks, world: store.world, doors: [], coolUntil: 0 });
    this.doorway(plan.kino.door, 'KINO', { title: 'Kino', sub: 'Klick oder hineinlaufen' }, plan.kino.spawn);
    this.curtain(plan.lager.door, { title: 'Vorhang', sub: 'Was da wohl dahinter ist?' }, plan.lager.spawn);
    this.cinema(plan.kino);
    this.storage(plan.lager);
    this.doorway(plan.archive.door, 'MEINE SAMMLUNG', { title: 'Meine Sammlung', sub: 'Nur für dich: alles, was du schon gesehen hast' }, plan.archive.spawn);
    this.collection(plan.archive);
    if (plan.passage) this.passage(plan);
    this.arcade(plan.arcade);
    this.cat(plan);
    this.popcorn();
    this.zone(plan.spawn);
  }
  add(geo, mat, x, y, z, ry = 0, parent = this.world) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    parent.add(m);
    return m;
  }
  sign(text, w, h, bg, fg, x, y, z, ry, parent) {
    const [c, g] = canvas(1024, Math.round((1024 * h) / w));
    g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    fitText(g, text, 960, c.height * 0.8);
    g.fillText(text, 512, c.height * 0.54);
    return this.add(new THREE.PlaneGeometry(w, h), basic({ map: toTexture(c) }), x, y, z, ry, parent);
  }
  act(mesh, item, run, far) {
    mesh.userData.act = { item, run, far };
    this.store.targets.push(mesh);
  }
  // ry: Blickrichtung der Tuer in den Raum
  door(d, item, to) {
    this.doors.push({ ...d, to });
    const hit = this.add(new THREE.PlaneGeometry(1.3, 2.1), basic({ visible: false }), d.x + Math.sin(d.ry) * 0.12, 1.05, d.z + Math.cos(d.ry) * 0.12, d.ry, d.parent);
    this.act(hit, item, () => this.go(to));
  }
  go(to) {
    const now = performance.now();
    if (now < this.coolUntil) return;
    this.coolUntil = now + 1200;
    this.hooks.onDoor(to);
  }
  doorway(d, text, item, to) {
    const g = new THREE.Group(), b = new Builder();
    g.position.set(d.x, 0, d.z);
    g.rotation.y = d.ry;
    (d.parent || this.world).add(g);
    b.box(-0.72, 0, 0, 0.72, 2.2, 0.03, '#0b0b12');
    for (const x of [-0.78, 0.7]) b.box(x, 0, 0, x + 0.08, 2.24, 0.07, '#ffcc1a');
    b.box(-0.78, 2.2, 0, 0.78, 2.28, 0.07, '#ffcc1a');
    this.add(b.build(), basic({ vertexColors: true }), 0, 0, 0, 0, g);
    this.sign(text, 1.9, 0.4, '#b3182d', '#fff3c4', 0, 2.52, 0.05, 0, g);
    this.door(d, item, to);
  }
  curtain(d, item, to) {
    const folds = 26, w = 1.4, g = new THREE.PlaneGeometry(w, 2.15, folds * 2, 1);
    const p = g.attributes.position, col = [];
    for (let i = 0; i < p.count; i++) {
      const f = Math.sin((p.getX(i) / w) * folds * 1.6);
      p.setZ(i, 0.07 + f * 0.035);
      const c = new THREE.Color('#8c1226').multiplyScalar(0.62 + (f + 1) * 0.3);
      col.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    this.add(g, basic({ vertexColors: true, side: THREE.DoubleSide }), d.x, 1.08, d.z, d.ry, d.parent);
    this.add(new THREE.CylinderGeometry(0.02, 0.02, 1.6, 10).rotateZ(Math.PI / 2), basic({ color: '#c9a13b' }), d.x, 2.18, d.z + Math.cos(d.ry) * 0.08, 0, d.parent);
    this.door(d, item, to);
  }
  shell(r, h, colors) {
    const b = new Builder();
    b.quad([r.x0, 0, r.z1], [r.x1, 0, r.z1], [r.x1, 0, r.z0], [r.x0, 0, r.z0], colors.floor, [0.7, 0.7, 1, 1]);
    b.quad([r.x0, h, r.z0], [r.x1, h, r.z0], [r.x1, h, r.z1], [r.x0, h, r.z1], colors.ceiling);
    const wall = (ax, az, bx, bz) => b.quad([ax, 0, az], [bx, 0, bz], [bx, h, bz], [ax, h, az], colors.wall, [0.55, 0.55, 1, 1]);
    wall(r.x0, r.z0, r.x1, r.z0); wall(r.x0, r.z1, r.x0, r.z0); wall(r.x1, r.z0, r.x1, r.z1); wall(r.x1, r.z1, r.x0, r.z1);
    return b;
  }

  // ---------------- Kino ----------------
  cinema(k) {
    const g = (this.kino = new THREE.Group()), r = k.room, cx = (r.x0 + r.x1) / 2;
    this.world.add(g);
    const b = this.shell(r, 4.4, { floor: '#3a1220', ceiling: '#0d0b14', wall: '#4a1426' });
    // Wandlampen und Stufenlichter am Gang
    for (const z of [2, 5.5, 9]) for (const s of [0, 1]) {
      const x = s ? r.x1 - 0.06 : r.x0;
      b.box(x, 2.0, r.z0 + z, x + 0.06, 2.35, r.z0 + z + 0.22, '#ffcf7a');
    }
    b.box(r.x0 + 1, 0, r.z0, r.x1 - 1, 0.35, r.z0 + 1.1, '#1a1018');
    for (const s of k.rows) for (const x of [cx - 0.42, cx + 0.38]) b.box(x, 0, s - 0.1, x + 0.04, 0.03, s, '#ffcf7a');
    this.add(b.build(), basic({ vertexColors: true }), 0, 0, 0, 0, g);
    const w = 6.6, h = 3.72, y = 2.4;
    this.add(new THREE.PlaneGeometry(w + 0.3, h + 0.3), basic({ color: '#050508' }), cx, y, r.z0 + 0.03, 0, g);
    const [c, sg] = canvas(1024, 576);
    sg.fillStyle = '#0b1e58'; sg.fillRect(0, 0, 1024, 576);
    const name = this.store.serverName;
    if (name) { sg.fillStyle = '#ffd21f'; sg.textAlign = 'center'; sg.textBaseline = 'middle'; fitText(sg, name, 900, 190); sg.fillText(name, 512, 270, 900); } else logo(sg, 512, 270, 170);
    sg.fillStyle = '#fff'; sg.textAlign = 'center'; sg.font = `600 44px ${FONT}`; sg.fillText('Gleich geht es los', 512, 420);
    this.idle = toTexture(c);
    this.screen = this.add(new THREE.PlaneGeometry(w, h), basic({ map: this.idle, toneMapped: false }), cx, y, r.z0 + 0.05, 0, g);
    const store = this.store;
    this.screen.userData.act = { get item() { return store.kino.film ? store.filmLabel() : store.tvLabel(true); }, run: () => this.hooks.onProgram(), far: 16 };
    this.view = { x: cx, y, z: r.z0 + 4.2, h, w };
    store.targets.push(this.screen);
    // Roter Vorhang links und rechts der Leinwand
    for (const s of [-1, 1]) {
      const p = new THREE.PlaneGeometry(1.1, 4.1, 30, 1), a = p.attributes.position, col = [];
      for (let i = 0; i < a.count; i++) { const f = Math.sin(a.getX(i) * 34); a.setZ(i, f * 0.05); const q = 0.45 + (f + 1) * 0.27; col.push(0.55 * q, 0.04 * q, 0.1 * q); }
      p.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      this.add(p, basic({ vertexColors: true }), cx + s * 4.0, 2.2, r.z0 + 0.16, 0, g);
    }
    // Lichtschein der Leinwand auf dem Boden
    const [gc, gg] = canvas(128, 128), gr = gg.createRadialGradient(64, 0, 0, 64, 0, 128);
    gr.addColorStop(0, 'rgba(150,180,255,.34)'); gr.addColorStop(1, 'rgba(150,180,255,0)');
    gg.fillStyle = gr; gg.fillRect(0, 0, 128, 128);
    this.add(new THREE.PlaneGeometry(9, 7).rotateX(-Math.PI / 2), basic({ map: toTexture(gc), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), cx, 0.02, r.z0 + 4.5, 0, g);
    // Sitze, ein Modell fuer alle
    const s = new Builder(), red = '#8f1a2c';
    s.box(-0.25, 0.3, -0.24, 0.25, 0.44, 0.2, red, { top: [1.25, 1.25, 1, 1] });
    s.box(-0.25, 0.36, 0.14, 0.25, 0.98, 0.26, red, { top: [1.4, 1.4, 1.4, 1.4] });
    for (const x of [-0.31, 0.25]) s.box(x, 0, -0.2, x + 0.06, 0.6, 0.24, '#241a20');
    const seats = new THREE.InstancedMesh(s.build(), basic({ vertexColors: true }), k.seats.length);
    k.seats.forEach((p, i) => seats.setMatrixAt(i, new THREE.Matrix4().setPosition(p.x, 0, p.z)));
    seats.frustumCulled = false;
    g.add(seats);
    const free = { title: 'Kinosessel', sub: 'Klick: hinsetzen' }, taken = { title: 'Kinosessel', sub: 'besetzt' };
    const busy = (p) => [...store.people.values()].some((a) => Math.hypot(a.group.position.x - p.x, a.group.position.z - p.z) < 0.45);
    for (const p of k.seats) {
      const hit = this.add(new THREE.BoxGeometry(0.56, 0.9, 0.5), basic({ visible: false }), p.x, 0.5, p.z, 0, g);
      hit.userData.act = { get item() { return busy(p) ? taken : free; }, run: () => { if (!busy(p)) store.controls.sit(p.x, p.z); }, far: 3 };
      store.targets.push(hit);
    }
    this.doorway({ ...k.exit, parent: g }, 'AUSGANG', { title: 'Ausgang', sub: 'zurück in den Laden' }, k.back);
  }

  // Vor dem Film: Titelkarte mit Countdown
  curtainText() {
    const k = this.store.kino, w = Math.ceil(k.waiting()), text = k.film.id + '|' + w;
    if (text === this.cardText) return;
    this.cardText = text;
    if (!this.card) { const [c, g] = canvas(1280, 720); this.card = { g, tex: toTexture(c) }; }
    const { g, tex } = this.card;
    g.fillStyle = '#0a0910'; g.fillRect(0, 0, 1280, 720);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#ffd21f'; fitText(g, k.film.title, 1120, 120); g.fillText(k.film.title, 640, 270);
    g.fillStyle = '#ffffff'; g.font = `600 46px ${FONT}`;
    if (k.film.sub) g.fillText(k.film.sub, 640, 370, 1120);
    g.fillStyle = '#b9c0d8'; g.fillText(w > 0 ? `Beginnt in ${w}` : 'Film wird geladen', 640, 480);
    tex.needsUpdate = true;
    this.screen.material.map = tex; this.screen.material.needsUpdate = true;
    this.shown = null;
  }

  // ---------------- Hinterzimmer ----------------
  storage(l) {
    const g = (this.lager = new THREE.Group()), r = l.room, cx = (r.x0 + r.x1) / 2;
    this.world.add(g);
    const b = this.shell(r, 2.7, { floor: '#6b6459', ceiling: '#8d877b', wall: '#a39a88' });
    // Kartons
    const box = (x, y, z, w, h, d, c) => { b.box(x, y, z, x + w, y + h, z + d, c); b.box(x + w * 0.43, y, z - 0.003, x + w * 0.57, y + h + 0.003, z + d + 0.003, '#d8c08c'); };
    box(r.x0 + 0.1, 0, r.z1 - 1.2, 0.7, 0.5, 0.55, '#a87b4a'); box(r.x0 + 0.15, 0.5, r.z1 - 1.15, 0.55, 0.4, 0.45, '#b98a55'); box(r.x0 + 0.1, 0, r.z1 - 1.95, 0.6, 0.42, 0.6, '#9c7040');
    box(r.x1 - 0.85, 0, r.z1 - 1.1, 0.75, 0.55, 0.6, '#a87b4a'); box(r.x1 - 0.75, 0, r.z1 - 1.8, 0.6, 0.4, 0.55, '#b98a55');
    this.add(b.build(), basic({ vertexColors: true }), 0, 0, 0, 0, g);
    this.add(new THREE.SphereGeometry(0.07, 14, 10), basic({ color: '#fff3c4' }), cx, 2.28, (r.z0 + r.z1) / 2, 0, g);
    this.add(new THREE.CylinderGeometry(0.008, 0.008, 0.4, 6), basic({ color: '#333' }), cx, 2.5, (r.z0 + r.z1) / 2, 0, g);
    this.sign('SAMMLERECKE', 2.4, 0.36, '#3b2f1e', '#ffd21f', cx, 2.2, r.z0 + 0.03, 0, g);
    this.curtain({ ...l.exit, parent: g }, { title: 'Vorhang', sub: 'zurück in den Laden' }, l.back);
  }

  // ---------------- Weitere Abteilungen ----------------
  passage({ passage: p, wings, room }) {
    const g = (this.annexes = new THREE.Group()), b = new Builder(), wall = (...a) => this.store.wall(b, ...a);
    this.world.add(g);
    const frame = (x, z) => b.box(x - 0.05, 0, z - 0.05, x + 0.05, 2.42, z + 0.05, '#ffcc1a');
    const rug = toTexture(carpet(), { repeat: [1, 1] });
    const floor = (r, color) => {
      const W = r.x1 - r.x0, D = r.z1 - r.z0, x = (r.x0 + r.x1) / 2, z = (r.z0 + r.z1) / 2, map = rug.clone(); // teilt sich ein Bild auf der Grafikkarte
      map.repeat.set(W / 3.2, D / 3.2);
      this.add(new THREE.PlaneGeometry(W, D).rotateX(-Math.PI / 2), basic({ map, color }), x, 0.001, z, 0, r.group || g);
    };
    const lamp = (q, x, z) => q.box(x - 0.6, CEILING - 0.03, z - 0.3, x + 0.6, CEILING - 0.01, z + 0.3, '#ffffff');
    // Gang
    floor(p, '#e4e4ec');
    b.quad([p.x0, CEILING, p.z0], [p.x1, CEILING, p.z0], [p.x1, CEILING, p.z1], [p.x0, CEILING, p.z1], '#dfe1e6');
    wall(p.x1, p.z1, p.x0, p.z1);
    wall(p.x1, p.z0, p.x1, p.z1);
    wall(p.x0, p.open.z0, p.x0, p.z0); wall(p.x0, p.open.z1, p.x0, p.open.z0, true); wall(p.x0, p.z1, p.x0, p.open.z1);
    frame(p.x0, p.open.z0); frame(p.x0, p.open.z1);
    let x = p.x0;
    for (const { open: o } of wings) { wall(x, p.z0, o.x0, p.z0); wall(o.x0, p.z0, o.x1, p.z0, true); frame(o.x0, p.z0); frame(o.x1, p.z0); x = o.x1; }
    wall(x, p.z0, p.x1, p.z0);
    for (let l = p.x0 + 1.6; l < p.x1 - 0.6; l += 3) lamp(b, l, (p.z0 + p.z1) / 2);
    this.sign('WEITERE ABTEILUNGEN', 2.5, 0.32, '#1546b8', '#ffd21f', p.x0 - 0.02, 2.6, (p.open.z0 + p.open.z1) / 2, -Math.PI / 2, g);
    this.sign('ZURÜCK ZUM LADEN', 2.3, 0.32, '#1546b8', '#ffd21f', p.x0 + 0.02, 2.6, (p.open.z0 + p.open.z1) / 2, Math.PI / 2, g);
    for (const w of wings) {
      const { open: o } = w, cx = (o.x0 + o.x1) / 2, W = o.x1 - o.x0;
      if (w.closed) {
        for (let y = 0; y < 2.42; y += 0.11) b.quad([o.x0, y, p.z0 - 0.01], [o.x1, y, p.z0 - 0.01], [o.x1, y + 0.11, p.z0 - 0.01], [o.x0, y + 0.11, p.z0 - 0.01], '#a4abb8', [0.62, 0.62, 1, 1]);
        const s = this.sign('GESCHLOSSEN', 1.9, 0.46, '#c8202f', '#ffffff', cx, 1.5, p.z0 + 0.02, 0, g);
        this.act(s, { title: 'Geschlossen', sub: 'Für dein Plex-Konto nicht freigegeben' }, () => {}, 4);
        continue;
      }
      const { bg } = DEPT[w.dept];
      this.sign(w.title.toUpperCase(), Math.min(4.4, W), 0.36, bg, '#ffffff', cx, 2.6, p.z0 + 0.02, 0, g);
      this.sign(w.title.toUpperCase(), 1.7, 0.3, bg, '#ffffff', o.x0 - 0.02, 2.95, p.z0 + 0.95, -Math.PI / 2, g);
      this.sign(w.title.toUpperCase(), 1.7, 0.3, bg, '#ffffff', o.x0 + 0.02, 2.95, p.z0 + 0.95, Math.PI / 2, g);
      this.wing(w, floor, lamp);
    }
    this.add(b.build(), basic({ vertexColors: true }), 0, 0, 0, 0, g);
    // Plakate gegenueber den Eingaengen
    for (const w of wings) if (!w.closed) for (let x = w.open.x0 + 0.8; x < w.open.x1 - 0.5; x += 2.1) this.poster(w, 0.92, 1.38, x, 1.5, p.z1 - 0.02, Math.PI, g);
  }
  poster(w, W, H, x, y, z, ry, g) {
    const it = w.posters.splice(Math.floor(Math.random() * w.posters.length), 1)[0];
    if (!it) return;
    const m = this.add(new THREE.PlaneGeometry(W, H), basic({ color: '#444' }), x, y, z, ry, g);
    m.userData.poster = it;
    this.store.posters.push(m);
  }
  wing(w, floor, lamp) {
    const r = w.room, b = new Builder(), { bg } = DEPT[w.dept], g = (w.group = new THREE.Group());
    this.annexes.add(g);
    const wall = (...a) => this.store.wall(b, ...a, false, bg, '#ffffff');
    wall(r.x0, r.z0, r.x1, r.z0); wall(r.x0, r.z1, r.x0, r.z0); wall(r.x1, r.z0, r.x1, r.z1);
    wall(w.open.x0, r.z1, r.x0, r.z1); wall(r.x1, r.z1, w.open.x1, r.z1);
    this.store.wall(b, w.open.x1, r.z1, w.open.x0, r.z1, true, bg, '#ffffff');
    b.quad([r.x0, CEILING, r.z0], [r.x1, CEILING, r.z0], [r.x1, CEILING, r.z1], [r.x0, CEILING, r.z1], '#dfe1e6');
    for (const o of w.gondolas) {
      b.box(o.x - 0.42, 0, o.z, o.x + 0.42, 1.79, o.z + 0.035, bg);
      b.box(o.x - 0.42, 0, o.z - o.len - 0.035, o.x + 0.42, 1.79, o.z - o.len, bg);
      this.poster(w, 0.54, 0.81, o.x, 1.12, o.z + 0.04, 0, g);
    }
    for (const a of w.aisles) for (let z = r.z1 - 1; z > r.z0 + 0.6; z -= 2.4) lamp(b, a.x, z);
    this.add(b.build(), basic({ vertexColors: true }), 0, 0, 0, 0, g);
    floor({ ...r, group: g }, new THREE.Color(bg).lerp(new THREE.Color('#ffffff'), 0.72));
  }

  // ---------------- Meine Sammlung ----------------
  collection(a) {
    const g = (this.archive = new THREE.Group()), r = a.room, cx = (r.x0 + r.x1) / 2, nf = new Intl.NumberFormat('de');
    this.world.add(g);
    const b = this.shell(r, 3.2, { floor: '#5b4632', ceiling: '#d9d2c3', wall: '#27405f' });
    const color = (d) => (d === 'show' ? '#b3182d' : d === 'movie' ? '#0f3fa8' : DEPT[d].bg);
    for (const o of a.gondolas) {
      const c = color(o.dept);
      b.box(o.x - 0.42, 0, o.z, o.x + 0.42, 1.79, o.z + 0.035, c);
      b.box(o.x - 0.42, 0, o.z - o.len - 0.035, o.x + 0.42, 1.79, o.z - o.len, c);
    }
    for (const o of a.gondolas) this.sign(o.dept === 'show' ? 'SERIEN' : o.dept === 'movie' ? 'FILME' : DEPT[o.dept].name.toUpperCase(), 0.72, 0.26, color(o.dept), o.dept.startsWith('lib:') ? '#ffffff' : '#ffd21f', o.x, 1.5, o.z + 0.037, 0, g);
    // Deckenlampen
    for (let z = r.z1 - 2; z > r.z0 + 0.5; z -= 2.6) for (let x = cx % 1.0 + r.x0 + 1.4; x < r.x1 - 1; x += 2.9) b.box(x - 0.6, 3.15, z - 0.15, x + 0.6, 3.19, z + 0.15, '#fffaf0');
    this.add(b.build(), basic({ vertexColors: true }), 0, 0, 0, 0, g);
    // Bilanz gross an der Rueckwand
    const s = a.stats, pct = (n, all) => (all ? Math.round((n / all) * 100) : 0);
    const rows = Math.ceil(s.libs.length / 2), H = 768 + (rows ? rows * 84 + 10 : 0);
    const [c, x] = canvas(1536, H);
    x.fillStyle = '#12233a'; x.fillRect(0, 0, 1536, H);
    x.strokeStyle = '#ffd21f'; x.lineWidth = 10; x.strokeRect(16, 16, 1504, H - 32);
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#ffd21f';
    x.font = `800 italic 110px ${FONT}`; x.fillText('MEINE SAMMLUNG', 768, 110);
    const col = (px, n, label, sub, share) => {
      x.fillStyle = '#ffffff'; x.font = `800 italic 170px ${FONT}`; x.fillText(nf.format(n), px, 300);
      x.font = `600 58px ${FONT}`; x.fillText(label, px, 412);
      x.fillStyle = '#b9c9e2'; x.font = `600 42px ${FONT}`; x.fillText(sub, px, 478, 460);
      if (share == null) return;
      x.fillStyle = '#2d4668'; x.fillRect(px - 190, 520, 380, 22);
      x.fillStyle = '#ffd21f'; x.fillRect(px - 190, 520, 380 * Math.min(1, share / 100), 22);
    };
    col(290, s.movies, s.movies === 1 ? 'Film' : 'Filme', `${pct(s.movies, s.allMovies)} % von ${nf.format(s.allMovies)}`, pct(s.movies, s.allMovies));
    col(768, s.shows, s.shows === 1 ? 'Serie' : 'Serien', `${pct(s.shows, s.allShows)} % von ${nf.format(s.allShows)}`, pct(s.shows, s.allShows));
    col(1246, s.hours, 'Stunden', s.hours < 36 ? 'am Stück geschaut' : `rund ${nf.format(Math.round(s.hours / 24))} Tage am Stück`);
    x.fillStyle = '#ffffff'; x.font = `600 50px ${FONT}`;
    x.fillText(s.any ? `${nf.format(s.episodes)} Folgen gesehen${s.started ? `, ${nf.format(s.started)} ${s.started === 1 ? 'Serie' : 'Serien'} angefangen` : ''}` : 'Hier füllt sich dein Regal, sobald du etwas gesehen hast', 768, 640, 1440);
    // Weitere Bibliotheken: Name, gesehen von gesamt, Balken
    s.libs.forEach((l, i) => {
      const px = s.libs.length === 1 ? 438 : 90 + (i % 2) * 718, y = 728 + Math.floor(i / 2) * 84, W = 640, info = `${nf.format(l.seen)} von ${nf.format(l.all)}`;
      x.textAlign = 'right'; x.fillStyle = '#b9c9e2'; x.font = `600 42px ${FONT}`; x.fillText(info, px + W, y);
      const room = W - x.measureText(info).width - 30;
      x.textAlign = 'left'; x.fillStyle = '#ffffff'; fitText(x, l.title, room, 50); x.fillText(l.title, px, y);
      x.fillStyle = '#2d4668'; x.fillRect(px, y + 30, W, 12);
      x.fillStyle = '#ffd21f'; x.fillRect(px, y + 30, W * (l.all ? l.seen / l.all : 0), 12);
    });
    const t = toTexture(c), h = (2.6 * H) / 1536;
    this.add(new THREE.PlaneGeometry(2.6, h), basic({ map: t }), cx, 3.1 - h / 2, r.z0 + 0.03, 0, g);
    this.doorway({ ...a.exit, parent: g }, 'AUSGANG', { title: 'Ausgang', sub: 'zurück in den Laden' }, a.back);
  }

  // ---------------- Quizautomat ----------------
  arcade({ x, z }) {
    const b = new Builder();
    b.box(x - 0.4, 0, z - 0.3, x + 0.4, 0.95, z + 0.35, '#5a2ca0');
    b.box(x - 0.4, 0.95, z - 0.02, x + 0.4, 1.95, z + 0.35, '#5a2ca0');
    b.box(x - 0.42, 0.93, z - 0.36, x + 0.42, 1.0, z, '#1d1730');
    b.box(x - 0.42, 1.68, z - 0.16, x + 0.42, 1.95, z + 0.35, '#ff2d7a');
    ['#ffd21f', '#4fd17a', '#5aa8ff', '#ff5a4a'].forEach((c, i) => b.box(x - 0.27 + i * 0.15, 1.0, z - 0.24, x - 0.19 + i * 0.15, 1.03, z - 0.16, c));
    this.add(b.build(), new THREE.MeshLambertMaterial({ vertexColors: true }), 0, 0, 0);
    this.sign('FILMQUIZ', 0.8, 0.24, '#ff2d7a', '#ffffff', x, 1.815, z - 0.165, Math.PI);
    const [c, g] = canvas(256, 256);
    this.demo = { g, tex: toTexture(c), next: 0 };
    this.demo.tex.magFilter = THREE.NearestFilter;
    this.add(new THREE.PlaneGeometry(0.66, 0.62), basic({ map: this.demo.tex }), x, 1.34, z - 0.026, Math.PI);
    const hit = this.add(new THREE.BoxGeometry(0.86, 1.95, 0.7), basic({ visible: false }), x, 0.98, z);
    this.act(hit, { title: 'Filmquiz', sub: 'Klick: mitspielen' }, () => this.hooks.onQuiz());
  }

  // ---------------- Katze ----------------
  cat(plan) {
    const g = (this.kitty = new THREE.Group());
    const fur = new THREE.MeshLambertMaterial({ color: '#d98236' }), light = new THREE.MeshLambertMaterial({ color: '#f6e3cb' }), dark = basic({ color: '#16130f' });
    const ball = new THREE.SphereGeometry(0.1, 16, 12);
    const part = (m, x, y, z, s, p = g) => { const o = new THREE.Mesh(ball, m); o.position.set(x, y, z); o.scale.set(...s); p.add(o); return o; };
    this.catBody = new THREE.Group();
    g.add(this.catBody);
    // Drehpunkt an der Huefte, damit sich beim Sitzen nur die Brust hebt
    part(fur, 0, 0.02, -0.11, [0.78, 0.8, 1.65], this.catBody); part(light, 0, -0.005, -0.2, [0.6, 0.6, 0.8], this.catBody);
    part(fur, 0, 0.06, -0.23, [0.46, 0.62, 0.62], this.catBody); // Hals
    const h = (this.catHead = new THREE.Group());
    h.position.set(0, 0.31, -0.19); g.add(h);
    part(fur, 0, 0, 0, [0.78, 0.7, 0.72], h); part(light, 0, -0.025, -0.055, [0.36, 0.28, 0.3], h);
    for (const s of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.06, 4), fur); ear.position.set(s * 0.045, 0.075, 0); h.add(ear);
      part(dark, s * 0.032, 0.015, -0.066, [0.1, 0.14, 0.06], h);
    }
    part(new THREE.MeshLambertMaterial({ color: '#e58aa4' }), 0, -0.01, -0.085, [0.09, 0.07, 0.06], h);
    this.catLegs = [[-0.045, -0.11], [0.045, -0.11], [-0.045, 0.13], [0.045, 0.13]].map(([x, z]) => {
      const l = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.018, 0.17, 8).translate(0, -0.075, 0), fur); l.position.set(x, 0.16, z); g.add(l); return l;
    });
    this.catTail = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.02, 0.28, 8).translate(0, 0.14, 0), fur);
    this.catTail.position.set(0, 0.24, 0.17); g.add(this.catTail);
    this.world.add(g);
    // Rundweg aus festen Punkten; die Uhr bestimmt die Stelle, daher sehen alle dieselbe Katze
    const pts = [], z = 1.3, cx = (plan.room.x0 + plan.room.x1) / 2;
    pts.push([cx, 3.2, 9]);
    for (const a of plan.aisles) { pts.push([a.x, z, 2], [a.x, -plan.side * 0.55, 7], [a.x, z, 0]); }
    pts.push([plan.counter.x - 2.4, 2.8, 12]);
    this.path = [];
    let t = 0;
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length], d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      this.path.push({ t, wait: p[2], p, q, d });
      t += p[2] + d / 0.75;
    });
    this.loop = t;
    const hit = this.add(new THREE.SphereGeometry(0.24, 8, 6), basic({ visible: false }), 0, 0.2, 0, 0, g);
    this.act(hit, { title: 'Ladenkatze', sub: 'Klick: streicheln' }, () => { this.petAt = performance.now(); this.hooks.onPet(); this.hearts(g.position); });
  }
  moveCat(now) {
    const t = (Date.now() / 1000) % this.loop;
    let s = this.path[0];
    for (const p of this.path) if (p.t <= t) s = p;
    const e = t - s.t, walk = e > s.wait, g = this.kitty;
    const f = walk && s.d ? Math.min(1, ((e - s.wait) * 0.75) / s.d) : 0;
    g.position.set(s.p[0] + (s.q[0] - s.p[0]) * f, 0, s.p[1] + (s.q[1] - s.p[1]) * f);
    if (walk && s.d) this.catDir = Math.atan2(s.p[0] - s.q[0], s.p[1] - s.q[1]);
    let d = ((this.catDir || 0) - g.rotation.y) % 6.283;
    if (d > Math.PI) d -= 6.283; else if (d < -Math.PI) d += 6.283;
    g.rotation.y += d * 0.12;
    // Sitzen: Koerper aufrichten, Hinterbeine weg
    this.catSit = (this.catSit || 0) + ((walk ? 0 : 1) - (this.catSit || 0)) * 0.08;
    const k = this.catSit;
    this.catBody.rotation.x = k * 0.85; this.catBody.position.set(0, 0.18 - k * 0.075, 0.13 - k * 0.02);
    // Kopf sitzt am Hals, egal wie der Koerper steht
    this.catHead.position.set(0, 0.115 - k * 0.03, -0.27 - k * 0.03).applyEuler(this.catBody.rotation).add(this.catBody.position);
    this.catHead.rotation.set(0, k * Math.sin(now / 1900) * 0.6, now - (this.petAt || -1e4) < 2500 ? Math.sin(now / 160) * 0.18 : 0);
    this.catLegs.forEach((l, i) => { l.rotation.x = walk ? Math.sin(now / 95 + (i % 3 ? Math.PI : 0)) * 0.5 : 0; l.position.z = i < 2 ? -0.11 + k * 0.05 : 0.13; if (i > 1) l.scale.y = 1 - k * 0.6; else { l.position.y = 0.16 + k * 0.055; l.scale.y = 1 + k * 0.34; } });
    this.catTail.position.set(0, 0.24 - k * 0.17, 0.17 + k * 0.03);
    this.catTail.rotation.set(0.5 + k * 0.9 + Math.sin(now / 600) * 0.15, 0, Math.sin(now / 430) * 0.4);
  }
  hearts(at) {
    const [c, g] = canvas(64, 64);
    g.fillStyle = '#ff4d6d'; g.beginPath(); g.moveTo(32, 56); g.bezierCurveTo(-8, 28, 12, 0, 32, 18); g.bezierCurveTo(52, 0, 72, 28, 32, 56); g.fill();
    const tex = toTexture(c);
    this.floaters ||= [];
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
      s.scale.setScalar(0.09); s.position.set(at.x + (Math.random() - 0.5) * 0.3, 0.45, at.z + (Math.random() - 0.5) * 0.3);
      this.world.add(s);
      this.floaters.push({ s, until: performance.now() + 1100 + i * 220, v: 0.4 + i * 0.07 });
    }
  }

  // ---------------- Popcorn ----------------
  popcorn() {
    this.pops = Array.from({ length: 260 }, () => ({ on: 0 }));
    this.popMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.02, 0), new THREE.MeshLambertMaterial({ color: '#fff0c2', flatShading: true }), 260);
    this.popMesh.frustumCulled = false;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < 260; i++) this.popMesh.setMatrixAt(i, zero);
    this.world.add(this.popMesh);
    this.popNext = 0;
  }
  throwPop({ x, y, z, yaw, pitch }) {
    const fx = -Math.sin(yaw) * Math.cos(pitch), fy = Math.sin(pitch), fz = -Math.cos(yaw) * Math.cos(pitch), now = performance.now();
    for (let i = 0; i < 16; i++) {
      const p = this.pops[this.popNext], r = () => (Math.random() - 0.5) * 1.3, v = 4.6 + Math.random() * 1.6;
      this.popNext = (this.popNext + 1) % this.pops.length;
      Object.assign(p, { on: now + 15000, x: x + fx * 0.35, y: y - 0.12, z: z + fz * 0.35, vx: fx * v + r(), vy: fy * v + 1.4 + r(), vz: fz * v + r(), a: Math.random() * 6, rest: false });
    }
  }
  movePop(now, dt) {
    const m = new THREE.Matrix4(), e = new THREE.Euler();
    let any = false;
    this.pops.forEach((p, i) => {
      if (!p.on) return;
      if (now > p.on) { p.on = 0; this.popMesh.setMatrixAt(i, m.makeScale(0, 0, 0)); any = true; return; }
      if (p.rest) return;
      any = true;
      p.vy -= 9.8 * dt;
      const nx = p.x + p.vx * dt, nz = p.z + p.vz * dt;
      if (this.solid(nx, p.y, nz)) { p.vx *= -0.3; p.vz *= -0.3; } else { p.x = nx; p.z = nz; }
      p.y += p.vy * dt;
      if (p.y < 0.02) { p.y = 0.02; p.vy *= -0.32; p.vx *= 0.5; p.vz *= 0.5; if (Math.abs(p.vy) < 0.35) p.rest = true; }
      p.a += dt * 9;
      this.popMesh.setMatrixAt(i, m.makeRotationFromEuler(e.set(p.a, p.a * 0.7, 0)).setPosition(p.x, p.y, p.z));
    });
    if (any) this.popMesh.instanceMatrix.needsUpdate = true;
  }
  solid(x, y, z) {
    if (y < 1.75 && this.plan.colliders.some(([a, b, c, d, top]) => (!top || y < top) && x > a && x < b && z > c && z < d)) return true;
    return !this.plan.zones.some((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1);
  }

  // ---------------- Goldenes Ticket ----------------
  ticket(info) {
    if (this.gold && (this.gold.userData.day !== info.day || info.mine)) {
      this.world.remove(this.gold);
      this.store.targets = this.store.targets.filter((t) => t !== this.gold);
      this.gold = null;
    }
    if (info.mine || this.gold) return;
    const r = seeded((info.day * 7919) % 2147483646 + 1);
    for (let i = 0; i < 6; i++) r();
    const { gondolas, counter, room, kino, lager } = this.plan;
    const spots = [
      () => { const g = gondolas[Math.floor(r() * gondolas.length)]; return [g.x, 1.8, -0.4 - r() * (g.len - 0.8), 1]; },
      () => { const g = gondolas[Math.floor(r() * gondolas.length)]; return [g.x, 1.8, -0.4 - r() * (g.len - 0.8), 1]; },
      () => [counter.x + 1.3, 0.02, counter.z + 1.1, 1],
      () => [room.x0 + 0.7, 0.02, room.z1 - 0.4, 1],
      () => { const s = kino.seats[Math.floor(r() * kino.seats.length)]; return [s.x, 0.46, s.z - 0.03, 1]; },
      () => [lager.room.x0 + 0.4, 0.93, lager.room.z1 - 0.92, 1],
    ];
    const [x, y, z] = spots[Math.floor(r() * spots.length)]();
    const [c, g] = canvas(256, 128);
    const gr = g.createLinearGradient(0, 0, 256, 128);
    gr.addColorStop(0, '#ffe88a'); gr.addColorStop(0.5, '#d99a12'); gr.addColorStop(1, '#ffe88a');
    g.fillStyle = gr; g.fillRect(0, 0, 256, 128);
    g.strokeStyle = '#8a5a00'; g.lineWidth = 6; g.strokeRect(10, 10, 236, 108);
    g.fillStyle = '#5a3a00'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `800 italic 40px ${FONT}`; g.fillText('GOLDENES', 128, 46); g.fillText('TICKET', 128, 88);
    this.gold = this.add(new THREE.PlaneGeometry(0.26, 0.13), basic({ map: toTexture(c), side: THREE.DoubleSide }), x, y + 0.1, z);
    Object.assign(this.gold.userData, { day: info.day, y: y + 0.1 });
    this.act(this.gold, { title: 'Goldenes Ticket', sub: 'Klick: einstecken' }, () => this.hooks.onTicket(info.day), 3.2);
  }

  // ---------------- Laufend ----------------
  zone(p) {
    const inside = (r) => p.x > r.x0 - 0.5 && p.x < r.x1 + 0.5 && p.z > r.z0 - 0.5 && p.z < r.z1 + 0.5;
    this.kino.visible = this.inKino = inside(this.plan.kino.room);
    this.lager.visible = this.inLager = inside(this.plan.lager.room);
    this.archive.visible = this.inArchive = inside(this.plan.archive.room);
    if (!this.annexes) return;
    this.annexes.visible = !this.inKino && !this.inLager && !this.inArchive;
    // Nacheinander einraeumen, die Abteilung vor einem zuerst
    const now = performance.now(), todo = this.store.covers && this.plan.wings.filter((w) => !w.closed && !w.built);
    if (!todo?.length) return;
    const here = todo.find((w) => inside(w.room));
    if (here || now > (this.nextWing ??= now + 1500)) this.store.openWing(here || todo[0], true);
  }
  update(now, dt) {
    const c = this.store.controls;
    this.zone(this.store.camera.position);
    if (now > this.coolUntil && c.enabled) {
      for (const d of this.doors) {
        const out = (c.x - d.x) * Math.sin(d.ry) + (c.z - d.z) * Math.cos(d.ry), side = Math.abs((c.x - d.x) * Math.cos(d.ry)) + Math.abs((c.z - d.z) * Math.sin(d.ry));
        // Nur wer wirklich auf die Tuer zulaeuft
        if (out < 0.5 && out > -0.3 && side < 0.6 && c.vx * Math.sin(d.ry) + c.vz * Math.cos(d.ry) < 0.4) { this.go(d.to); break; }
      }
    }
    const tv = this.store.tv;
    const kino = this.store.kino;
    kino.update(now, this.inKino, this.store.tvMuted);
    const want = kino.film ? (kino.playing && kino.waiting() <= 0 ? kino.video : null) : tv?.playing && tv.video ? tv.video : null;
    if (this.inKino && kino.film && !want) this.curtainText(now);
    else if (this.cardText) { this.cardText = null; this.shown = undefined; }
    if (this.inKino && want !== this.shown) {
      this.shown = want;
      if (want && this.film?.image !== want) { this.film?.dispose(); this.film = new THREE.VideoTexture(want); this.film.colorSpace = THREE.SRGBColorSpace; }
      this.screen.material.map = want ? this.film : this.cardText ? this.card.tex : this.idle;
      this.screen.material.needsUpdate = true;
    }
    if (want && this.inKino && want.videoWidth) {
      // Breitbild bekommt Balken statt verzerrt zu werden
      const a = want.videoWidth / want.videoHeight / (6.6 / 3.72);
      this.screen.scale.set(Math.min(1, a), Math.min(1, 1 / a), 1);
    } else this.screen.scale.set(1, 1, 1);
    this.moveCat(now);
    this.movePop(now, dt);
    if (this.gold) { this.gold.rotation.y = now / 900; this.gold.position.y = this.gold.userData.y + Math.sin(now / 500) * 0.02; }
    this.floaters = this.floaters?.filter((f) => {
      f.s.position.y += f.v * dt;
      if (now < f.until) return true;
      this.world.remove(f.s); f.s.material.dispose();
      return false;
    });
    if (now > this.demo.next) {
      this.demo.next = now + 700;
      const { g, tex } = this.demo;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { g.fillStyle = `hsl(${(x * 40 + y * 25 + now / 30) % 360},60%,${28 + Math.random() * 34}%)`; g.fillRect(x * 32, y * 32, 32, 32); }
      g.fillStyle = 'rgba(10,8,24,.72)'; g.fillRect(0, 92, 256, 72);
      g.fillStyle = '#ffd21f'; g.textAlign = 'center'; g.textBaseline = 'middle'; fitText(g, 'WELCHER FILM?', 236, 50); g.fillText('WELCHER FILM?', 128, 130);
      tex.needsUpdate = true;
    }
  }
}
