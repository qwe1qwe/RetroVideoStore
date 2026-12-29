// Baut den Laden auf und zeichnet ihn.
import * as THREE from 'three';
import { Builder } from './geometry.js';
import { Covers, coverUrl, drawFallback, hashColor, sticker } from './covers.js';
import { Controls } from './controls.js';
import { planStore, fillWatchlist, slot, shelfY, shelfD, DEPT, ROWS, COLS, BAY_D, BAY_H, CEILING, COVER_W, COVER_H, COVER_T } from './layout.js';
import { Person } from './people.js';
import { Season } from './season.js';
import { Extras } from './extras.js';
import { hms } from './kino.js';
import * as T from './textures.js';

const EYE = 1.66;
const REACH = 2.6;
const basic = (o) => new THREE.MeshBasicMaterial(o);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Store {
  constructor(dom, hooks) {
    this.dom = dom;
    this.hooks = hooks;
    this.renderer = new THREE.WebGLRenderer({ canvas: dom, antialias: true, powerPreference: 'high-performance' });
    this.renderer.autoClear = false;
    this.scale = Math.min(devicePixelRatio || 1, 2);
    this.camera = new THREE.PerspectiveCamera(68, 1, 0.05, 150);
    this.camera.rotation.order = 'YXZ';
    this.controls = new Controls(dom, { onPick: (p) => this.pick(p), onLockChange: hooks.onLockChange });
    this.ray = new THREE.Raycaster();
    this.ray.far = REACH;
    this.world = null;
    this.hover = null;
    this.hintKey = 'U';
    try { this.tvMuted = localStorage.getItem('tv') === 'stumm'; } catch (_) { this.tvMuted = false; }
    this.held = null;
    this.tour = false;
    this.slow = 0;
    // Zweite Ebene fuer die Huelle in der Hand, liegt immer ueber dem Laden
    this.hand = new THREE.Scene();
    this.dim = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, uniforms: { a: { value: 0 } },
      vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: 'uniform float a;void main(){gl_FragColor=vec4(.01,.015,.05,a);}',
    }));
    this.dim.frustumCulled = false;
    this.dim.renderOrder = -1;
    this.shade = new THREE.Scene();
    this.shade.add(this.dim);
    this.case = this.makeCase();
    // Steht fuer den leeren Platz der herausgezogenen Huelle, sonst verliert der Blick sie sofort
    this.gap = new THREE.Mesh(new THREE.PlaneGeometry(COVER_W, COVER_H), basic({}));
    addEventListener('resize', () => this.resize());
    this.resize();
    this.last = performance.now();
    this.renderer.setAnimationLoop((t) => this.frame(t));
  }
  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setPixelRatio(this.scale);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = w < h ? 78 : 66;
    this.camera.updateProjectionMatrix();
  }

  // ---------------- Aufbau ----------------
  build(all, watchlist, onWatchlist, serverName, libs, areas) {
    this.serverName = (serverName || '').trim().toLocaleUpperCase('de');
    this.dispose();
    const plan = planStore(all, watchlist, libs, areas), { items } = plan; // items: nur der Hauptraum
    this.plan = plan;
    this.items = items;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#dfe3ea');
    this.world = scene;
    scene.add(new THREE.HemisphereLight(0xffffff, 0xb9c0d6, 2.5));
    const sun = new THREE.DirectionalLight(0xfff4e0, 0.9);
    sun.position.set(0.3, 1, 0.55);
    scene.add(sun);
    this.aniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.posters = [];
    this.targets = []; // Anklickbares ausser Huellen und Plakaten
    this.people = new Map();
    this.markers = [];
    this.buildRoom(plan);
    this.buildShelves(plan);
    this.buildSigns(plan);
    this.buildFront(plan);
    this.buildPosters(plan, items);
    this.fillBin(plan, items);
    const small = matchMedia('(pointer: coarse)').matches;
    this.covers = new Covers(scene, this.renderer, { onWatchlist, maxBays: small ? 18 : 44, maxAniso: this.aniso });
    this.covers.setBays(plan.bays, plan.allBays);
    this.controls.colliders = plan.colliders;
    this.controls.zones = plan.zones;
    this.controls.seat = null;
    this.buildClerk(plan);
    this.buildBoard(plan);
    this.extras = new Extras(this, plan, this.hooks);
    this.season = new Season(scene, plan, this.street);
    this.season.onBang = () => this.sound?.bang(this.controls.z - plan.room.z1);
    this.moveTo(plan.spawn);
  }
  dispose() {
    if (!this.world) return;
    this.setHover(null);
    this.covers.bays.forEach((b) => this.covers.release(b));
    this.stopTv();
    for (const a of this.people.values()) a.dispose();
    this.world.traverse((o) => {
      o.geometry?.dispose();
      for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.dispose(); }
    });
    this.world = null;
  }
  add(geo, mat, x = 0, y = 0, z = 0, ry = 0) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    this.world.add(m);
    return m;
  }
  plane(w, h, tex, x, y, z, ry = 0, extra = {}) {
    return this.add(new THREE.PlaneGeometry(w, h), basic({ map: tex, ...extra }), x, y, z, ry);
  }
  tex(c, o) { return T.toTexture(c, { aniso: this.aniso, ...o }); }

  // Wand: creme, blauer Sockel, gelb-blaue Streifen, oben etwas dunkler. over: nur der Sturz ueber einer Oeffnung
  wall(b, ax, az, bx, bz, over, band = '#1546b8', line = '#ffcc1a') {
    const strip = (y0, y1, col, s0 = 1, s1 = 1) => b.quad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], col, [s0, s0, s1, s1]);
    if (!over) { strip(0, 0.14, '#142a63'); strip(0.14, 0.9, '#d8d5ca', 0.8, 1); strip(0.9, 2.3, '#f0ecdf'); }
    strip(2.3, 2.42, line); strip(2.42, 2.78, band); strip(2.78, 2.84, line); strip(2.84, CEILING, '#f0ecdf', 1, 0.82);
  }
  buildRoom({ room, gondolas, wlBays, bays, counter, aisles, passage }) {
    const { x0, x1, z0, z1 } = room, W = x1 - x0, D = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const lobby = 2.4; // ab hier Vinylboden statt Teppich
    const floor = (za, zb, c, size) => {
      const g = new THREE.PlaneGeometry(W, zb - za).rotateX(-Math.PI / 2);
      this.add(g, new THREE.MeshLambertMaterial({ map: this.tex(c, { repeat: [W / size, (zb - za) / size] }) }), cx, 0, (za + zb) / 2);
    };
    floor(z0, lobby, T.carpet(), 3.2);
    floor(lobby, z1, T.vinyl(), 1.2);
    this.add(new THREE.BoxGeometry(W, 0.012, 0.05), basic({ color: '#a08a4a' }), cx, 0.004, lobby);

    // Kontaktschatten und Lichtinseln fuer den ganzen Boden in einer Textur
    const px = Math.min(2048 / Math.max(W, D), 64);
    const [sc, g] = T.canvas(Math.ceil(W * px), Math.ceil(D * px));
    g.fillStyle = 'rgba(8,10,34,.20)';
    g.fillRect(0, 0, sc.width, sc.height);
    g.globalCompositeOperation = 'destination-out';
    this.lamps = this.lampSpots(room, aisles);
    for (const [lx, lz] of this.lamps) {
      const X = (lx - x0) * px, Y = (lz - z0) * px, R = 1.7 * px;
      const l = g.createRadialGradient(X, Y, 0, X, Y, R);
      l.addColorStop(0, 'rgba(0,0,0,.8)'); l.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = l;
      g.fillRect(X - R, Y - R, R * 2, R * 2);
    }
    g.globalCompositeOperation = 'source-over';
    g.shadowColor = 'rgba(4,6,26,.95)';
    g.shadowBlur = 0.42 * px;
    g.fillStyle = 'rgba(4,6,26,.8)';
    const blob = (a, b, c, d) => { for (let i = 0; i < 2; i++) g.fillRect((a - x0) * px, (c - z0) * px, (b - a) * px, (d - c) * px); };
    gondolas.forEach((o) => blob(o.x - BAY_D, o.x + BAY_D, -o.len, 0));
    blob(counter.x - counter.w / 2, counter.x + counter.w / 2, counter.z - counter.d / 2, counter.z + counter.d / 2);
    blob(x0 + 3, x0 + 3.9, z1 - 2.9, z1 - 2);
    for (const w of wlBays) blob(w.x === x0 ? x0 : x1 - BAY_D, w.x === x0 ? x0 + BAY_D : x1, w.z - 0.5, w.z + 0.5);
    blob(x0, x1, z0 - 0.3, z0 + 0.02); blob(x0, x1, z1 - 0.02, z1 + 0.3);
    blob(x0 - 0.3, x0 + 0.02, z0, z1); blob(x1 - 0.02, x1 + 0.3, passage ? passage.open.z1 : z0, z1);
    const feat = bays.filter((b) => b.feature && b.rot === 0 && !b.annex);
    const tb = bays.filter((b) => b.dept === 'theme');
    if (tb.length) blob(x1 - BAY_D, x1, -3.3, -0.3);
    if (feat.length) blob(feat[0].x - 0.5, feat[feat.length - 1].x + 0.5, z0, z0 + BAY_D);
    this.add(new THREE.PlaneGeometry(W, D).rotateX(-Math.PI / 2), basic({ map: this.tex(sc), transparent: true, depthWrite: false }), cx, 0.012, cz);

    // Decke mit Leuchtfeldern
    this.add(new THREE.PlaneGeometry(W, D).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#f2f3f5', map: this.tex(T.ceilingTile(), { repeat: [W / 0.6, D / 0.6] }) }), cx, CEILING, cz);
    const [lc, lg] = T.canvas(128, 256);
    lg.fillStyle = '#f7fbff'; lg.fillRect(0, 0, 128, 256);
    for (const x of [30, 64, 98]) {
      const t = lg.createLinearGradient(x - 14, 0, x + 14, 0);
      t.addColorStop(0, 'rgba(190,212,240,.75)'); t.addColorStop(0.5, '#ffffff'); t.addColorStop(1, 'rgba(190,212,240,.75)');
      lg.fillStyle = t; lg.fillRect(x - 14, 0, 28, 256);
    }
    lg.strokeStyle = '#aab2c0'; lg.lineWidth = 7; lg.strokeRect(0, 0, 128, 256);
    const lamp = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.6, 1.2).rotateX(Math.PI / 2), basic({ map: this.tex(lc) }), this.lamps.length);
    this.lamps.forEach(([lx, lz], i) => lamp.setMatrixAt(i, new THREE.Matrix4().setPosition(lx, CEILING - 0.012, lz)));
    lamp.frustumCulled = false;
    this.world.add(lamp);

    const b = new Builder();
    this.wall(b, x0, z0, x1, z0); // hinten
    this.wall(b, x0, z1, x0, z0); // links
    if (passage) { // rechts, hinten offen zu den weiteren Abteilungen
      const { open: o } = passage;
      this.wall(b, x1, z0, x1, o.z0); this.wall(b, x1, o.z0, x1, o.z1, true); this.wall(b, x1, o.z1, x1, z1);
    } else this.wall(b, x1, z0, x1, z1);
    this.add(b.build(), basic({ vertexColors: true }));
  }
  lampSpots(room, aisles) {
    const spots = [];
    const xs = aisles.map((a) => a.x);
    for (let z = room.z0 + 1.2; z < 1.5; z += 2.4) for (const x of xs) spots.push([x, z]);
    for (let z = 3.4; z < room.z1 - 0.6; z += 2.4) for (let x = room.x0 + 1.8; x < room.x1 - 1; x += 2.94) spots.push([x, z]);
    return spots;
  }

  buildShelves({ bays, gondolas }, parent = this.world) {
    const lips = { movie: '#1546b8', show: '#b3182d', watchlist: '#ffcc1a', fresh: '#e8481c', best: '#0b7a5b', theme: '#6b2fa0', lager: '#5a4a32' };
    for (const b of bays) lips[b.dept] ||= DEPT[b.dept].bg;
    for (const dept of Object.keys(lips)) {
      const list = bays.filter((b) => b.dept === dept);
      if (!list.length) continue;
      const b = new Builder();
      const white = '#eef0f3';
      b.box(-0.5, 0, 0, 0.5, 0.13, BAY_D - 0.03, '#2a2f3d', { skip: 'bu' });
      for (let r = 0; r < ROWS; r++) {
        const D = shelfD(r), y = shelfY(r), next = r ? shelfY(r - 1) : BAY_H;
        b.quad([-0.5, y, 0.012], [0.5, y, 0.012], [0.5, next, 0.012], [-0.5, next, 0.012], '#c9ced8', [0.85, 0.85, 0.5, 0.5]);
        b.box(-0.5, y - 0.02, 0.012, 0.5, y, D - 0.012, white, { top: [1, 1, 0.5, 0.5], skip: 'bfu' });
        b.box(-0.5, y - 0.032, D - 0.012, 0.5, y + 0.012, D, lips[dept], { skip: 'b' });
      }
      for (const x of [-0.5, 0.488]) b.box(x, 0, 0, x + 0.012, BAY_H, 0.17, white, { skip: 'bu' });
      b.box(-0.5, BAY_H, 0, 0.5, BAY_H + 0.17, 0.05, DEPT[dept].bg, { skip: 'f' });
      const m = new THREE.InstancedMesh(b.build(), new THREE.MeshLambertMaterial({ vertexColors: true }), list.length);
      list.forEach((bay, i) => m.setMatrixAt(i, new THREE.Matrix4().makeRotationY(bay.rot).setPosition(bay.x, 0, bay.z)));
      m.frustumCulled = false;
      parent.add(m);
    }
    if (parent !== this.world) return;
    // Stirnseiten der Gondeln
    const e = new Builder();
    for (const g of gondolas) {
      const c = DEPT[g.dept].bg;
      e.box(g.x - BAY_D, 0, 0, g.x + BAY_D, BAY_H + 0.17, 0.035, c, { front: [0.7, 0.7, 1, 1] });
      e.box(g.x - BAY_D, 0, -g.len - 0.035, g.x + BAY_D, BAY_H + 0.17, -g.len, c);
    }
    if (gondolas.length) this.add(e.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
  }

  buildSigns({ bays, aisles, room, depts, totals }) {
    this.buildHeads(bays);
    this.buildAisleSigns(aisles);
    const cx = (room.x0 + room.x1) / 2;
    const word = (text, bg, fg) => this.tex(T.signCanvas(1024, 128, bg, fg, (g, w, h) => { T.fitText(g, text, w - 40, 104); g.fillText(text, w / 2, h / 2 + 6); }));
    const nf = new Intl.NumberFormat('de');
    if (totals.movie + totals.show) {
      const stock = [totals.movie && `${nf.format(totals.movie)} Filme`, totals.show && `${nf.format(totals.show)} Serien`].filter(Boolean).join('  ·  ');
      // Darunter die weiteren Bibliotheken, bei vielen in zwei Zeilen
      const more = this.plan.wings.filter((w) => !w.closed).map((w) => `${nf.format(w.total)} ${w.title}`.toUpperCase());
      const half = more.length > 3 ? Math.ceil(more.length / 2) : more.length;
      const rows = [more.slice(0, half), more.slice(half)].filter((r) => r.length).map((r) => r.join('  ·  '));
      const H = 0.7 + rows.length * 0.36;
      const sign = T.signCanvas(2048, Math.round((2048 * H) / 5.6), '#1546b8', '#ffd21f', (g, w) => {
        T.fitText(g, stock.toUpperCase(), w - 80, 208); g.fillText(stock.toUpperCase(), w / 2, 140);
        g.fillStyle = '#ffffff';
        rows.forEach((r, i) => { T.fitText(g, r, w - 120, 112); g.fillText(r, w / 2, 304 + i * 130); });
      });
      this.plane(5.6, H, this.tex(sign), cx, Math.min(2.62, 3.24 - H / 2), room.z0 + 0.03);
    }
    this.plane(2.9, 0.36, word('MEINE MERKLISTE', '#1546b8', '#ffd21f'), room.x0 + 0.02, 2.6, 1.5, Math.PI / 2);
    // Abteilungsnamen an der Decke, wenn es beide gibt
    if (depts.length > 1) for (const d of depts) {
      const gs = this.plan.gondolas.filter((g) => g.dept === d.dept);
      const x = (gs[0].x + gs[gs.length - 1].x) / 2;
      const t = word(DEPT[d.dept].name.toUpperCase(), DEPT[d.dept].bg, DEPT[d.dept].fg);
      this.plane(3.2, 0.4, t, x, 3.02, 1.5);
      this.plane(3.2, 0.4, t, x, 3.02, 1.48, Math.PI);
    }
  }

  buildHeads(bays, parent = this.world) {
    // Kopfschilder: 128 je Textur, damit auch hunderte Regale billig bleiben
    const list = bays.filter((b) => b.title);
    for (let p = 0; p < list.length; p += 64) {
      const [c, g] = T.canvas(2048, 1408);
      const geo = new Builder();
      list.slice(p, p + 64).forEach((b, i) => {
        const X = (i % 4) * 512, Y = Math.floor(i / 4) * 88, d = DEPT[b.dept];
        g.fillStyle = d.bg; g.fillRect(X, Y, 512, 88);
        g.fillStyle = d.fg; g.textBaseline = 'middle';
        const rangeW = b.range ? 120 : 0;
        g.textAlign = 'left';
        T.fitText(g, b.title.toUpperCase(), 512 - 44 - rangeW, 62);
        g.fillText(b.title.toUpperCase(), X + 20, Y + 47);
        if (b.range) { g.textAlign = 'right'; g.font = `600 40px ${T.FONT}`; g.fillText(b.range, X + 492, Y + 47); }
        const s = Math.sin(b.rot), k = Math.cos(b.rot);
        const at = (x, y, z) => [b.x + x * k + z * s, y, b.z - x * s + z * k];
        geo.quad(at(-0.5, BAY_H, 0.051), at(0.5, BAY_H, 0.051), at(0.5, BAY_H + 0.17, 0.051), at(-0.5, BAY_H + 0.17, 0.051), '#fff', undefined,
          [X / 2048, 1 - (Y + 87) / 1408, (X + 512) / 2048, 1 - (Y + 1) / 1408]);
      });
      parent.add(new THREE.Mesh(geo.build(), basic({ map: this.tex(c) })));
    }
  }
  buildAisleSigns(aisles, parent = this.world) {
    // Haengende Gangschilder, von vorn und hinten lesbar
    const wire = new Builder();
    aisles.forEach((a, i) => {
      const d = DEPT[a.dept], names = a.names.slice(0, 5);
      const c = T.signCanvas(640, 400, d.bg, d.fg, (g, w, h) => {
        g.fillStyle = d.fg; g.fillRect(14, 14, 118, h - 28);
        g.fillStyle = d.bg; g.font = `800 italic 120px ${T.FONT}`; g.fillText(String(i + 1), 70, h / 2 + 6);
        g.fillStyle = d.fg; g.textAlign = 'left';
        const step = Math.min(84, (h - 40) / names.length);
        names.forEach((n, k) => {
          T.fitText(g, n, w - 190, Math.min(68, step * 0.86));
          g.fillText(n, 160, h / 2 + (k - (names.length - 1) / 2) * step + 4);
        });
      });
      const t = this.tex(c), z = a.z || 0;
      const put = (dz, ry) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(1.44, 0.9), basic({ map: t })); m.position.set(a.x, 2.52, z + dz); m.rotation.y = ry; parent.add(m); };
      put(-0.35, 0);
      put(-0.37, Math.PI);
      for (const s of [-0.6, 0.6]) wire.box(a.x + s - 0.004, 2.97, z - 0.364, a.x + s + 0.004, CEILING, z - 0.356, '#666');
    });
    parent.add(new THREE.Mesh(wire.build(), basic({ vertexColors: true })));
  }
  // Abteilung einraeumen: der Reihe nach kurz nach dem Betreten des Ladens
  // step: nur ein kleines Stueck je Bild, damit nichts ruckelt
  openWing(w, step) {
    if (!w || w.closed || w.built) return;
    w.steps ||= [
      () => this.buildShelves(w, w.group),
      ...Array.from({ length: Math.ceil(w.bays.length / 64) }, (_, i) => () => this.buildHeads(w.bays.slice(i * 64, i * 64 + 64), w.group)),
      () => this.buildAisleSigns(w.aisles, w.group),
      ...Array.from({ length: Math.ceil(w.bays.length / 10) }, (_, i) => () => this.covers.addBays(w.bays.slice(i * 10, i * 10 + 10))),
    ];
    do w.steps.shift()(); while (!step && w.steps.length);
    w.group.traverse((o) => { if (o.material?.map) this.renderer.initTexture(o.material.map); }); // schon jetzt auf die Grafikkarte
    w.built = !w.steps.length;
  }
  buildFront({ room, counter }) {
    const { x0, x1, z1 } = room, W = x1 - x0, cx = (x0 + x1) / 2;
    const b = new Builder();
    const door = 1.1; // halbe Tuerbreite
    // Wand unter und ueber den Fenstern
    const seg = (a, c, y0, y1, col) => b.quad([c, y0, z1], [a, y0, z1], [a, y1, z1], [c, y1, z1], col);
    for (const [a, c] of [[x0, cx - door], [cx + door, x1]]) { seg(a, c, 0, 0.5, '#1546b8'); seg(a, c, 0.5, 0.56, '#ffcc1a'); }
    seg(x0, x1, 2.5, CEILING, '#1546b8');
    for (let x = x0; x <= x1 + 0.01; x += W / Math.round(W / 2.2)) if (Math.abs(x - cx) > door) b.box(x - 0.04, 0.5, z1 - 0.06, x + 0.04, 2.5, z1, '#c9ced8');
    for (const x of [cx - door, cx, cx + door]) b.box(x - 0.035, 0, z1 - 0.07, x + 0.035, 2.5, z1, '#aeb5c2');
    for (const x of [cx - 0.14, cx + 0.1]) b.box(x, 0.9, z1 - 0.13, x + 0.04, 1.4, z1 - 0.07, '#ffcc1a');

    // Kasse
    const { x, z, w, d } = counter, l = x - w / 2, r = x + w / 2, f = z - d / 2, k = z + d / 2;
    b.box(l, 0, f, r, 0.95, k, '#1546b8');
    b.box(l - 0.01, 0.62, f - 0.01, r + 0.01, 0.74, k + 0.01, '#ffcc1a');
    b.box(l - 0.05, 0.95, f - 0.06, r + 0.05, 1.0, k + 0.05, '#eceff3');
    b.box(l + 0.3, 1.0, f + 0.15, l + 0.8, 1.12, k - 0.15, '#cfc9b8'); // Registrierkasse
    b.box(l + 0.36, 1.12, f + 0.3, l + 0.74, 1.34, k - 0.22, '#b9b3a2');
    b.box(l + 0.42, 1.2, f + 0.29, l + 0.68, 1.3, f + 0.3, '#123b22');
    const candy = ['#d8232f', '#f2a900', '#1c9c5b', '#7a3fb5', '#ec5fa0', '#2a8fd8'];
    for (let i = 0; i < 16; i++) b.box(l + 1.3 + (i % 8) * 0.13, 1.0 + Math.floor(i / 8) * 0.06, f + 0.05 + Math.floor(i / 8) * 0.1, l + 1.41 + (i % 8) * 0.13, 1.09 + Math.floor(i / 8) * 0.09, f + 0.13 + Math.floor(i / 8) * 0.1, candy[(i * 5) % 6]);
    // Grabbelkiste
    b.box(x0 + 3, 0, z1 - 2.9, x0 + 3.9, 0.7, z1 - 2, '#e8481c');
    b.box(x0 + 3.05, 0.7, z1 - 2.85, x0 + 3.85, 0.702, z1 - 2.05, '#5e1a08');
    this.add(b.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));

    // Draussen
    this.street = this.add(new THREE.PlaneGeometry(Math.max(W * 1.6, 40), 10), basic({}), cx, 2.2, z1 + 5, Math.PI);
    this.add(new THREE.PlaneGeometry(W, 2), basic({ color: '#bcd4ff', transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide }), cx, 1.5, z1 - 0.01, Math.PI);

    const s = (w2, h2, bg, fg, draw) => this.tex(T.signCanvas(w2, h2, bg, fg, draw));
    this.plane(3.4, 0.62, s(1024, 186, '#0b2a75', '#fff', (g, a, c) => {
      if (!this.serverName) { T.logo(g, a / 2, c / 2 + 8, 150); return; }
      g.fillStyle = '#ffd21f';
      T.fitText(g, this.serverName, a - 60, 150);
      g.fillText(this.serverName, a / 2, c / 2 + 8, a - 60);
    }), cx, 2.9, z1 - 0.02, Math.PI);
    this.plane(1.36, 0.3, s(640, 140, '#ffd21f', '#0b2a75', (g, a, c) => { T.fitText(g, 'KASSE', a, 130); g.fillText('KASSE', a / 2, c / 2 + 8); }), x, 3.05, z);
    this.plane(1.36, 0.3, s(640, 140, '#ffd21f', '#0b2a75', (g, a, c) => { T.fitText(g, 'KASSE', a, 130); g.fillText('KASSE', a / 2, c / 2 + 8); }), x, 3.05, z - 0.01, Math.PI);
    this.plane(2.2, 0.42, s(740, 140, '#1546b8', '#fff', (g, a, c) => {
      if (!this.serverName) { T.logo(g, a / 2, c / 2 + 6, 112); return; }
      g.fillStyle = '#ffd21f';
      T.fitText(g, this.serverName, a - 40, 112);
      g.fillText(this.serverName, a / 2, c / 2 + 6, a - 40);
    }), x + 0.4, 0.33, f - 0.012, Math.PI);
    this.plane(0.82, 0.4, s(400, 196, '#e8481c', '#fff', (g, a) => {
      g.font = `800 italic 78px ${T.FONT}`; g.fillText('GRABBEL-', a / 2, 62); g.fillText('KISTE', a / 2, 136);
    }), x0 + 3.45, 0.36, z1 - 2.912, Math.PI);

    // Roehrenfernseher ueber der Kasse
    const tv = new Builder();
    tv.box(-0.42, -0.34, -0.5, 0.42, 0.34, 0, '#23252c');
    tv.box(-0.02, 0.34, -0.3, 0.02, 0.7, -0.26, '#555');
    const tvX = counter.x + 1.55, tvZ = z1 - 1.2;
    const [tc, tg] = T.canvas(384, 288);
    this.stopTv();
    this.tv = { ctx: tg, tex: this.tex(tc), next: 0, art: null, none: new Set(), pos: new THREE.Vector3(tvX, 2.58, tvZ) };
    const group = new THREE.Group();
    group.add(new THREE.Mesh(tv.build(), new THREE.MeshLambertMaterial({ vertexColors: true })));
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.54), basic({ map: this.tv.tex }));
    scr.position.set(0, 0.02, 0.002);
    group.add(scr);
    const store = this;
    scr.userData.act = {
      get item() { return store.tvLabel(); },
      run: () => this.nextTrailer(),
    };
    this.targets.push(scr);
    group.position.set(tvX, 2.58, tvZ);
    group.rotation.set(0.18, Math.PI, 0, 'YXZ');
    this.world.add(group);
  }

  buildPosters({ room, gondolas, wlBays, bays }, items) {
    const pool = items.filter((i) => i.thumb);
    const pickOne = () => pool.length ? pool.splice(Math.floor(Math.random() * pool.length), 1)[0] : null;
    const frame = new Builder();
    const put = (w, h, x, y, z, ry) => {
      const it = pickOne();
      if (!it) return;
      const s = Math.sin(ry), k = Math.cos(ry), b = 0.035;
      const at = (a, c, e) => [x + a * k + e * s, c + y, z - a * s + e * k];
      frame.quad(at(-w / 2 - b, -h / 2 - b, 0.01), at(w / 2 + b, -h / 2 - b, 0.01), at(w / 2 + b, h / 2 + b, 0.01), at(-w / 2 - b, h / 2 + b, 0.01), '#15161c');
      const m = this.add(new THREE.PlaneGeometry(w, h), basic({ color: hashColor(it, 30, 40) }), x + s * 0.016, y, z + k * 0.016, ry);
      m.userData.poster = it;
      this.posters.push(m);
    };
    // Stirnseiten zum Eingang
    for (const g of gondolas) put(0.54, 0.81, g.x, 1.12, 0.036, 0);
    // Seitenwaende
    for (let z = 4.4; z > room.z0 + 1; z -= 2.3) {
      const free = (x) => !bays.some((b) => b.feature && b.x === x && Math.abs(b.z - z) < 1.05);
      if (free(room.x1) && z < -0.2 && !(this.plan.passage && z < this.plan.passage.open.z1 + 0.7)) put(0.92, 1.38, room.x1, 1.5, z, -Math.PI / 2);
      if (free(room.x0) && z < 3.2) put(0.92, 1.38, room.x0, 1.5, z, Math.PI / 2);
    }
    // Rueckwand neben den Neuheiten
    const feat = bays.filter((b) => b.feature && b.rot === 0 && !b.annex).map((b) => b.x);
    const a = Math.min(...feat) - 1.3, c = Math.max(...feat) + 1.3;
    for (let x = a; x > room.x0 + 2.8; x -= 1.6) put(0.92, 1.38, x, 1.5, room.z0, 0);
    for (let x = c; x < room.x1 - 2.8; x += 1.6) put(0.92, 1.38, x, 1.5, room.z0, 0);
    this.add(frame.build(), basic({ vertexColors: true }));
  }
  // Grabbelkiste: jeden Tag andere Filme, fuer alle im Laden dieselben
  fillBin({ room }, items) {
    let seed = Math.floor(Date.now() / 864e5) % 2147483646 + 1;
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 5; i++) r();
    const pool = items.filter((i) => i.type === 'movie' && i.ratingKey);
    const cases = new Builder(), x0 = room.x0 + 3.05, z0 = room.z1 - 2.85;
    for (let i = 0; i < 18 && pool.length; i++) {
      const it = pool.splice(Math.floor(r() * pool.length), 1)[0];
      const low = i < 12; // unten ein Raster, oben drauf ein paar verstreute
      const x = low ? x0 + 0.11 + (i % 4) * 0.193 : x0 + 0.15 + r() * 0.5;
      const z = low ? z0 + 0.14 + Math.floor(i / 4) * 0.26 : z0 + 0.16 + r() * 0.48;
      // Titel zeigen zur Ladenmitte
      const turn = Math.PI + (r() - 0.5) * (low ? 0.3 : 1.5), y = 0.703 + (low ? (i % 3) * 0.004 : 0.034 + (i - 12) * 0.027);
      const s = Math.sin(turn), k = Math.cos(turn);
      const at = (px, py, pz) => [x + px * k + pz * s, py, z - px * s + pz * k];
      const big = 1.14, w = (COVER_W / 2) * big, h = (COVER_H / 2) * big, t = COVER_T; // dicht an dicht, sonst zielt man in Luecken
      const side = (ax, az, bx, bz) => cases.quad(at(ax, y, az), at(bx, y, bz), at(bx, y + t, bz), at(ax, y + t, az), '#23242c');
      side(-w, h, w, h); side(w, h, w, -h); side(w, -h, -w, -h); side(-w, -h, -w, h);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w * 2, h * 2), basic({ color: hashColor(it, 35, 40) }));
      m.position.set(x, y + t + 0.0005, z);
      m.rotation.set(-Math.PI / 2, turn, 0, 'YXZ');
      m.userData.poster = it;
      this.world.add(m);
      this.posters.push(m);
    }
    this.add(cases.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
    // Zielt man in einen Spalt, zaehlt die naechste Huelle
    this.bin = this.add(new THREE.PlaneGeometry(0.86, 0.86).rotateX(-Math.PI / 2), basic({ visible: false }), room.x0 + 3.45, 0.704, room.z1 - 2.45);
    this.bin.userData.covers = this.posters.filter((m) => m.rotation.order === 'YXZ');
  }
  loadPosters() {
    const c = this.camera.position;
    let busy = this.posters.filter((m) => m.userData.state === 'load').length;
    const open = this.posters.filter((m) => !m.userData.state && m.position.distanceTo(c) < 22).sort((a, b) => a.position.distanceTo(c) - b.position.distanceTo(c));
    for (const m of open) {
      if (busy++ >= 2) break;
      m.userData.state = 'load';
      fetch(coverUrl(m.userData.poster, 400, 600)).then((r) => (r.ok ? r.blob() : Promise.reject())).then((b) => createImageBitmap(b, { imageOrientation: 'flipY' })).then((bmp) => {
        const t = new THREE.Texture(bmp);
        t.flipY = false;
        t.needsUpdate = true;
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = this.aniso;
        m.material.map = t;
        m.material.color.set('#fff');
        m.material.needsUpdate = true;
        m.userData.state = 'done';
      }).catch(() => { m.userData.state = 'fail'; });
    }
  }
  // ---------------- Wunschbrett ----------------
  buildBoard({ room }) {
    const [c, g] = T.canvas(1536, 1000);
    this.board = { g, c, tex: this.tex(c), images: new Map() };
    const x = room.x1 - 0.03, z = 1.9;
    const f = new Builder();
    f.box(room.x1 - 0.045, 0.78, z - 1.4, room.x1, 2.5, z + 1.4, '#7a5230');
    this.add(f.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
    const m = this.plane(2.66, 1.62, this.board.tex, x - 0.02, 1.64, z, -Math.PI / 2);
    m.userData.act = { item: { title: 'Gesucht', sub: 'Klick: Wünsche ansehen und eintragen' }, run: () => this.hooks.onBoard() };
    this.targets.push(m);
    this.boardSpot = { x: room.x1 - 1.95, z, yaw: -Math.PI / 2 };
    this.setWishes(this.wishes || []);
  }
  setWishes(list) {
    this.wishes = list;
    const b = this.board;
    if (!b) return;
    this.drawBoard();
    for (const w of list.slice(0, 12)) {
      if (!w.thumb || b.images.has(w.thumb)) continue;
      b.images.set(w.thumb, null);
      const img = new Image();
      img.onload = () => { b.images.set(w.thumb, img); if (this.board === b) this.drawBoard(); };
      img.src = coverUrl({ thumb: w.thumb, discover: true }, 200, 300);
    }
  }
  drawBoard() {
    const { g, tex, images } = this.board, list = this.wishes;
    g.fillStyle = '#1c1e22'; g.fillRect(0, 0, 1536, 1000);
    for (let i = 0; i < 40; i++) { g.fillStyle = 'rgba(255,255,255,.018)'; g.beginPath(); g.ellipse((i * 397) % 1536, (i * 211) % 1000, 220, 26, -0.3, 0, 7); g.fill(); }
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#ffd21f';
    g.font = `800 italic 150px ${T.FONT}`; g.fillText('GESUCHT', 768, 100);
    if (!list.length) {
      g.fillStyle = '#d5d8de'; g.font = `600 58px ${T.FONT}`;
      g.fillText('Welcher Film fehlt dir im Laden?', 768, 480); g.fillText('Klick aufs Brett und wünsch ihn dir.', 768, 560);
    }
    const shown = list.slice(0, 12), more = list.length - shown.length;
    shown.forEach((w, i) => {
      const x = 134 + (i % 6) * 253.6, y = 372 + Math.floor(i / 6) * 392, r = Math.sin(i * 7.3 + w.title.length) * 0.045;
      g.save(); g.translate(x, y); g.rotate(r);
      g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(-102, -170, 214, 354);
      g.fillStyle = ['#f6f1df', '#fff3b0', '#dff0f7', '#f9dfe0'][(w.title.length + i) % 4]; g.fillRect(-107, -177, 214, 354);
      const img = images.get(w.thumb);
      if (img) g.drawImage(img, -76, -152, 152, 228); else drawFallback(g, w, -76, -152, 152, 228);
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#161a28';
      g.font = `600 27px ${T.FONT}`;
      const lines = T.wrap(g, w.title, 196, 2);
      lines.forEach((l, k) => g.fillText(l, 0, 97 + k * 27, 200));
      g.fillStyle = '#596079'; g.font = `600 22px ${T.FONT}`;
      g.fillText(w.by[0] + (w.by.length > 1 ? ` +${w.by.length - 1}` : ''), 0, 160, 196);
      g.fillStyle = '#d8232f'; g.beginPath(); g.arc(0, -164, 11, 0, 7); g.fill();
      g.restore();
    });
    if (more > 0) { g.fillStyle = '#ffd21f'; g.textAlign = 'right'; g.font = `600 40px ${T.FONT}`; g.fillText(`+ ${more} weitere`, 1500, 104); }
    tex.needsUpdate = true;
  }

  // ---------------- Trailer ----------------
  stopTv() {
    const v = this.tv?.video;
    if (!v) return;
    v.pause(); v.removeAttribute('src'); v.load();
    this.tv.video = null;
  }
  // Neues Objekt nur bei Aenderung, sonst baut sich die Beschriftung staendig neu auf
  filmLabel() {
    const f = this.kino.film, key = f.id + f.paused + Math.floor(this.kino.clock());
    if (this.filmText?.key !== key) this.filmText = { key, film: true, title: f.title, sub: [f.sub, `${hms(this.kino.clock())} von ${hms(f.d)}`, f.paused ? 'Pause' : 'Klick: Steuerung'].filter(Boolean).join('  ·  ') };
    return this.filmText;
  }
  tvLabel(kino) {
    const name = this.tv.playing ? this.tv.trailer : '', key = name + '|' + this.tvMuted + '|' + this.hintKey + '|' + !!kino;
    if (this.tvText?.key !== key) {
      const sound = this.tvMuted ? 'Ton an' : 'stummschalten';
      this.tvText = { key, tv: true, title: name || (kino ? 'Leinwand' : 'Fernseher'), sub: `${name ? 'Trailer  ·  ' : ''}${this.hintKey ? `Klick: ${kino ? 'Film aussuchen' : 'nächster'}  ·  ${this.hintKey}: ${sound}` : this.tvMuted ? 'stumm' : 'Ton an'}` };
    }
    return this.tvText;
  }
  muteTv() {
    this.tvMuted = !this.tvMuted;
    try { localStorage.setItem('tv', this.tvMuted ? 'stumm' : 'an'); } catch (_) { /* egal */ }
  }
  nextTrailer() {
    this.tvForce = true;
    this.haltTv();
    this.tv.search = 0;
    this.tv.misses = 0;
  }
  haltTv() {
    this.tv.video?.pause();
    this.tv.playing = false;
    this.tv.key = null;
  }
  // Der Server sagt, was im Laden laeuft und seit wann; ohne Verbindung gilt die eigene Wahl
  setTrailer({ k, at }) {
    const tv = this.tv;
    if (!tv) return;
    this.tvForce = false;
    tv.shared = k ? { k, zero: performance.now() - at * 1000, tries: 0 } : null;
    if (tv.key !== k) this.haltTv();
    // Kleine Zufallspause, damit nicht alle gleichzeitig den naechsten suchen
    tv.search = k ? 0 : performance.now() + 500 + Math.random() * 2000;
  }
  tvClock() { return (performance.now() - this.tv.shared.zero) / 1000; }
  async findTrailer(now) {
    const tv = this.tv;
    if (tv.busy || tv.playing || now < (tv.search || 0) || !this.sound?.ctx) return;
    if (tv.shared && !this.tvForce) return this.playTrailer(tv);
    const pool = this.items.filter((i) => i.type === 'movie' && i.ratingKey && !tv.none.has(i.ratingKey) && i.ratingKey !== tv.shared?.k);
    if (!pool.length) { tv.search = Infinity; return; }
    tv.busy = true;
    const it = pool[Math.floor(Math.random() * pool.length)];
    try {
      const ok = await fetch(`/api/trailer/${it.ratingKey}?check=1`).then((r) => r.ok && r.json()).then((j) => j?.trailer);
      if (this.tv !== tv) return;
      if (!ok) throw new Error('kein Trailer');
      tv.misses = 0;
      if (tv.shared && !this.tvForce) return; // jemand anderes war schneller
      tv.search = performance.now() + 4000; // Antwort des Servers abwarten
      if (!this.hooks.onTv({ t: 'tv', k: it.ratingKey, next: !!this.tvForce })) this.setTrailer({ k: it.ratingKey, at: 0 });
    } catch (_) {
      tv.none.add(it.ratingKey);
      // Bibliothek ohne Trailer: nicht dauernd nachfragen
      tv.misses = (tv.misses || 0) + 1;
      tv.search = performance.now() + (tv.misses < 15 ? 700 : 60000);
    } finally {
      tv.busy = false;
    }
  }
  async playTrailer(tv) {
    const cur = tv.shared, stale = () => this.tv !== tv || tv.shared !== cur || this.tvForce;
    if (!tv.video) {
      tv.video = document.createElement('video');
      tv.video.playsInline = true;
      tv.volume = this.sound.attachVideo(tv.video);
    }
    const v = tv.video;
    tv.busy = true;
    try {
      v.src = '/api/trailer/' + cur.k;
      tv.key = cur.k;
      await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = rej; });
      if (stale()) return;
      if (Number.isFinite(v.duration)) {
        this.hooks.onTv({ t: 'tvlen', k: cur.k, d: v.duration });
        if (this.tvClock() > v.duration - 0.5) { this.trailerOver(tv, cur); return; }
      }
      // Dort einsteigen, wo er bei den anderen gerade ist
      if (this.tvClock() > 1.5) v.currentTime = this.tvClock();
      await v.play();
      if (stale()) { v.pause(); return; }
      v.onended = () => this.trailerOver(tv, cur);
      v.onerror = () => { if (tv.shared === cur) this.trailerFailed(tv, cur); };
      tv.trailer = this.items.find((i) => i.ratingKey === cur.k)?.title || '';
      tv.playing = true;
      tv.paused = false;
      tv.nextSync = performance.now() + 8000;
    } catch (_) {
      if (!stale()) this.trailerFailed(tv, cur);
    } finally {
      tv.busy = false;
    }
  }
  trailerFailed(tv, cur) {
    tv.playing = false;
    tv.search = performance.now() + 3000;
    if (++cur.tries < 3) return;
    tv.none.add(cur.k);
    tv.search = Infinity; // bis der Server den naechsten meldet
    if (!this.hooks.onTv({ t: 'tvbad', k: cur.k })) this.setTrailer({ k: null, at: 0 });
  }
  // Zu Ende: der Server gibt den Fernseher frei, ohne Verbindung machen wir es selbst
  trailerOver(tv, cur) {
    if (tv.shared !== cur) return;
    tv.playing = false;
    tv.search = performance.now() + 6000;
    if (!this.hooks.onTv(null)) this.setTrailer({ k: null, at: 0 });
  }
  updateTv(now) {
    const tv = this.tv;
    const kino = this.extras.inKino;
    const far = kino ? 1 : this.camera.position.distanceTo(tv.pos);
    if (!this.tour && far < 13 && !(kino && this.kino.film)) this.findTrailer(now);
    if (tv.playing) {
      const near = Math.max(0, 1 - far / 11);
      const film = kino && this.kino.film; // im Kino laeuft ein Film: Trailer schweigt
      if (film && !tv.paused) { tv.video.pause(); tv.paused = true; }
      tv.volume?.(this.tvMuted || film ? 0 : near * near * 0.75, kino);
      // Ausser Hoerweite anhalten spart Bandbreite
      // Laufen die Uhren auseinander (Puffern, Pause), wieder angleichen
      if (tv.shared && !tv.paused && now > (tv.nextSync || 0)) {
        tv.nextSync = now + 8000;
        const t = this.tvClock();
        if (Math.abs(tv.video.currentTime - t) > 2.5 && !(t > tv.video.duration - 1)) tv.video.currentTime = t;
      }
      if (far > 14 && !tv.paused) { tv.video.pause(); tv.paused = true; }
      else if (far < 12 && tv.paused && !film) { tv.nextSync = 0; tv.video.play().catch(() => {}); tv.paused = false; }
      if (now < tv.next || tv.paused) return;
      tv.next = now + 40;
      const g = tv.ctx, v = tv.video;
      if (v.readyState < 2) return;
      g.fillStyle = '#000'; g.fillRect(0, 0, 384, 288);
      const h = Math.min(288, (384 * v.videoHeight) / (v.videoWidth || 1) || 216);
      g.drawImage(v, 0, (288 - h) / 2, 384, h);
      if (tv.trailer) {
        g.fillStyle = 'rgba(11,42,117,.85)'; g.fillRect(0, 240, 384, 34);
        g.fillStyle = '#fff'; g.textAlign = 'left'; g.textBaseline = 'middle';
        T.fitText(g, tv.trailer, 356, 26, '600'); g.fillText(tv.trailer, 14, 258);
      }
      if (this.tvMuted) {
        g.fillStyle = '#4fe07a'; g.textAlign = 'right'; g.textBaseline = 'middle';
        g.font = `600 30px ${T.FONT}`; g.fillText('STUMM', 366, 34);
      }
      this.crt(g, now);
      tv.tex.needsUpdate = true;
      return;
    }
    if (now > (tv.nextArt || 0)) {
      tv.nextArt = now + 7000;
      const list = this.items.filter((i) => i.art && !i.discover);
      const it = list[Math.floor(Math.random() * list.length)];
      if (it) {
        const img = new Image();
        img.onload = () => { tv.art = img; tv.title = it.title; };
        img.src = `/api/image?path=${encodeURIComponent(it.art)}&w=384&h=216`;
      }
    }
    if (now < tv.next) return;
    tv.next = now + 90;
    const g = tv.ctx;
    g.fillStyle = '#0b1e58';
    g.fillRect(0, 0, 384, 288);
    if (tv.art) {
      g.drawImage(tv.art, 0, 0, 384, 288);
      g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, 236, 384, 40);
      g.fillStyle = '#fff'; g.textAlign = 'left'; g.textBaseline = 'middle';
      T.fitText(g, tv.title, 356, 30, '600'); g.fillText(tv.title, 14, 257);
    } else if (this.serverName) {
      g.fillStyle = '#ffd21f'; g.textAlign = 'center'; g.textBaseline = 'middle';
      T.fitText(g, this.serverName, 340, 80); g.fillText(this.serverName, 192, 146, 340);
    } else T.logo(g, 192, 144, 76);
    this.crt(g, now);
    tv.tex.needsUpdate = true;
  }
  crt(g, now) {
    g.fillStyle = 'rgba(0,0,0,.2)';
    for (let y = 0; y < 288; y += 4) g.fillRect(0, y, 384, 2);
    if (calm) return;
    g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(0, (now / 9) % 340 - 40, 384, 34);
    for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(255,255,255,${Math.random() * 0.22})`; g.fillRect(Math.random() * 384, Math.random() * 288, 1 + Math.random() * 5, 1); }
  }

  // ---------------- Verkaeufer ----------------
  buildClerk({ counter }) {
    const p = (this.clerk = new Person('Verkäufer', { uniform: true }));
    p.group.position.set(counter.x - 0.1, 0, counter.z + 0.72);
    this.world.add(p.group);
    this.plan.colliders.push([counter.x - 0.5, counter.x + 0.3, counter.z + 0.4, counter.z + 1.1]);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.0, 0.4), new THREE.MeshBasicMaterial({ visible: false }));
    body.position.set(0, 1.3, 0);
    p.group.add(body);
    body.userData.act = { item: { title: 'Verkäufer', sub: 'Klick: Film-Tipp geben lassen' }, run: () => this.handTip() };
    this.targets.push(body);
    this.tips = this.makeTips();
  }
  // Tipps aus dem, was zuletzt gesehen wurde: gleiche Genres, ungesehen, gut bewertet
  makeTips() {
    const seen = this.items.filter((i) => i.viewedAt).sort((a, b) => b.viewedAt - a.viewedAt).slice(0, 25);
    const open = this.items.filter((i) => !i.watched && i.ratingKey);
    const tips = [];
    for (const s of seen) {
      const best = open
        .map((i) => ({ i, n: (i.genres || []).filter((g) => (s.genres || []).includes(g)).length * 2 + (i.type === s.type ? 1 : 0) + (i.rating || 5) / 3 }))
        .filter((o) => (o.i.genres || []).some((g) => (s.genres || []).includes(g)) && !tips.some((t) => t.item === o.i))
        .sort((a, b) => b.n - a.n)[0];
      if (best) tips.push({ item: best.i, text: `Du hast zuletzt „${s.title}“ gesehen? Dann nimm „${best.i.title}“ mit.` });
      if (tips.length >= 12) break;
    }
    if (!tips.length) for (const i of open.slice().sort((a, b) => (b.rating || 0) - (a.rating || 0)).slice(0, 12)) tips.push({ item: i, text: `Mein Tipp für heute Abend: „${i.title}“.` });
    return tips;
  }
  handTip() {
    if (!this.tips.length) { this.clerk.say('Du hast ja schon alles gesehen!'); return; }
    // Der gerade ausgesprochene Tipp kommt ueber den Tresen
    const tip = this.tipNow || this.tips[0];
    this.tipNow = null;
    this.tips.push(this.tips.splice(this.tips.indexOf(tip), 1)[0]);
    this.clerk.say(tip.text, 8);
    this.take(tip.item, null);
  }
  punchClerk() {
    const c = this.controls, g = this.clerk.group.position, dx = g.x - c.x, dz = g.z - c.z, d = Math.hypot(dx, dz);
    if (d > 2.3 || (-Math.sin(c.yaw) * dx - Math.cos(c.yaw) * dz) / d < 0.6) return;
    this.clerkHits = (this.clerkHits || 0) + 1;
    this.clerk.hit(this.clerkHits % 5 === 0);
    this.sound?.hit();
    if (this.clerkHits % 5) this.clerk.say(['Aua! Ich ruf gleich den Chef!', 'He! Hier wird nicht geboxt!', 'Das gibt Hausverbot!', 'Noch einmal und du zahlst Leihgebühr!'][(this.clerkHits - 1) % 4], 3);
  }
  updateClerk(now, dt) {
    const p = this.clerk, c = this.controls, g = p.group;
    const dx = c.x - g.position.x, dz = c.z - g.position.z, d = Math.hypot(dx, dz);
    const near = !this.tour && d < 7;
    const want = near ? Math.max(-1.1, Math.min(1.1, Math.atan2(-dx, -dz))) : Math.sin(now / 2600) * 0.5;
    p.headYaw += (want - p.headYaw) * Math.min(1, dt * 5);
    if (!near) this.greeted = d > 9 ? false : this.greeted;
    else if (d < 4 && !this.greeted && this.tips.length) {
      this.greeted = true;
      this.tipNow = this.tips[0];
      p.waveUntil = now + 1500;
      p.say(this.tipNow.text, 10);
    }
    p.update(dt, now);
  }

  // ---------------- Mitspieler ----------------
  peer(p, item) {
    if (!this.world || !p.pos) return;
    let a = this.people.get(p.id);
    if (!a) {
      a = new Person(p.name);
      this.people.set(p.id, a);
      this.world.add(a.group);
    }
    a.target(p.pos);
    a.hold(item);
  }
  peerGone(p) { this.people.get(p.id)?.dispose(); this.people.delete(p.id); }
  // Wer steht in Reichweite vor der Faust?
  punchTarget() {
    const c = this.controls, fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw);
    let best = null, dist = 1.9;
    for (const [id, a] of this.people) {
      if (a.to?.v) continue; // in der eigenen Sammlung, nicht greifbar
      const dx = a.group.position.x - c.x, dz = a.group.position.z - c.z, d = Math.hypot(dx, dz);
      if (d < dist && (d < 0.4 || (dx * fx + dz * fz) / d > 0.55)) { best = id; dist = d; }
    }
    return best;
  }
  // Eigene Faeuste im Bild
  swing() {
    if (!this.fists) {
      this.fists = [-1, 1].map((s) => {
        const g = new THREE.Group();
        const glove = new THREE.MeshLambertMaterial({ color: '#c8202c' });
        const f = new THREE.Mesh(new THREE.SphereGeometry(0.075, 18, 14).scale(1, 0.9, 1.15), glove);
        const thumb = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 10), glove);
        thumb.position.set(-s * 0.055, 0.03, -0.01);
        const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.1, 16).rotateX(Math.PI / 2), new THREE.MeshLambertMaterial({ color: '#f1f1f1' }));
        cuff.position.z = 0.12;
        g.add(f, thumb, cuff);
        g.userData.side = s;
        return g;
      });
      this.fistScene = new THREE.Scene();
      this.fistScene.add(new THREE.HemisphereLight(0xffffff, 0x8890b0, 2.6), ...this.fists);
      this.fistCam = new THREE.PerspectiveCamera(60, 1, 0.01, 5);
    }
    this.fistSide = 1 - (this.fistSide || 0);
    this.fistAt = performance.now();
  }
  drawFists(now) {
    const t = now - (this.fistAt || -1e4);
    if (t > 900 || !this.fists || this.held) return;
    const up = Math.min(1, (900 - t) / 250);
    this.fists.forEach((f, i) => {
      const s = f.userData.side, out = i === this.fistSide && t < 260 ? Math.sin((t / 260) * Math.PI) : 0;
      f.position.set(s * (0.2 - out * 0.17), -0.22 - (1 - up) * 0.2 + out * 0.15, -0.5 - out * 0.4);
    });
    this.fistCam.aspect = this.camera.aspect;
    this.fistCam.updateProjectionMatrix();
    this.renderer.clearDepth();
    this.renderer.render(this.fistScene, this.fistCam);
  }
  // Selbst getroffen: Bild wackelt, bei K.o. kippt die Sicht
  struck(ko) { this.shakeAt = performance.now(); if (ko) this.setHover(null); }
  peerWave(p) { const a = this.people.get(p.id); if (a) a.waveUntil = performance.now() + 2600; }
  peerPoint(p, item) {
    const a = this.people.get(p.id);
    if (a) { a.pointUntil = performance.now() + 3500; a.pointPitch = p.pos?.p || 0; a.say(item.title, 6); }
    this.mark(item);
  }
  // Huepfender Pfeil ueber einer Huelle
  mark(item) {
    const f = this.find(item);
    if (!f) return;
    if (f.bay.wing) this.openWing(this.plan.wings.find((w) => w.key === f.bay.wing));
    const m = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.17, 16).rotateX(Math.PI), basic({ color: '#ffd21f', depthTest: false, transparent: true }));
    m.renderOrder = 5;
    m.position.setFromMatrixPosition(f.bay.matrices[f.i]);
    m.position.x += Math.sin(f.bay.rot) * 0.16; m.position.z += Math.cos(f.bay.rot) * 0.16;
    this.world.add(m);
    this.markers.push({ m, y: m.position.y + 0.26, until: performance.now() + 20000 });
  }
  updatePeople(now, dt) {
    for (const a of this.people.values()) {
      a.update(dt, now);
      // Wer im selben Punkt steht, versperrt sonst mit dem Kopf von innen die Sicht
      a.group.visible = !a.to?.v && Math.hypot(a.group.position.x - this.camera.position.x, a.group.position.z - this.camera.position.z) > 0.32;
    }
    this.markers = this.markers.filter((k) => {
      k.m.position.y = k.y + Math.abs(Math.sin(now / 260)) * 0.09;
      if (now < k.until) return true;
      this.world.remove(k.m); k.m.geometry.dispose(); k.m.material.dispose();
      return false;
    });
  }

  // ---------------- Huelle in der Hand ----------------
  makeCase() {
    const g = new THREE.Group();
    const shell = new THREE.Mesh(new THREE.BoxGeometry(COVER_W, COVER_H, COVER_T), new THREE.MeshBasicMaterial({ color: '#1d1e25' }));
    const face = (w, h) => new THREE.Mesh(new THREE.PlaneGeometry(w, h), basic({ color: '#fff' }));
    const front = face(COVER_W, COVER_H), back = face(COVER_W, COVER_H), spine = face(COVER_T, COVER_H), spine2 = face(COVER_T, COVER_H);
    front.position.z = COVER_T / 2 + 0.0006;
    back.position.z = -COVER_T / 2 - 0.0006; back.rotation.y = Math.PI;
    spine.position.x = -COVER_W / 2 - 0.0006; spine.rotation.y = -Math.PI / 2;
    spine2.position.x = COVER_W / 2 + 0.0006; spine2.rotation.y = Math.PI / 2;
    g.add(shell, front, back, spine, spine2);
    g.userData = { front, back, spine, spine2 };
    g.visible = false;
    return g;
  }
  setFace(mesh, tex) {
    const old = mesh.material.map;
    if (old && old !== tex) old.dispose();
    mesh.material.map = tex;
    mesh.material.needsUpdate = true;
  }
  dressCase(item) {
    // Eine Leinwand fuer alle: beim Umsehen wechselt die Huelle staendig
    const { front } = this.case.userData;
    if (!this.frontCanvas) {
      this.frontCanvas = T.canvas(400, 600);
      this.frontTex = this.tex(this.frontCanvas[0]);
      this.frontTex.generateMipmaps = false;
      this.frontTex.minFilter = THREE.LinearFilter;
      this.setFace(front, this.frontTex);
    }
    const g = this.frontCanvas[1];
    let cover = null;
    const paint = () => {
      if (cover) g.drawImage(cover, 0, 0, 400, 600);
      else drawFallback(g, item, 0, 0, 400, 600);
      if (item.watched) sticker(g, 347, 53, 39, '#1d9a55', '#fff', '✓');
      if (this.covers.onWatchlist(item)) sticker(g, 53, 53, 39, '#ffd21f', '#0b2a75', '★');
      this.frontTex.needsUpdate = true;
    };
    paint();
    this.repaintCase = paint;
    const token = (this.caseToken = {});
    const show = (w, h) => {
      const url = coverUrl(item, w, h);
      if (!url) return;
      const img = new Image();
      img.src = url;
      img.decode().then(() => {
        if (this.caseToken !== token || (cover && cover.width > img.width)) return;
        cover = img;
        paint();
      }).catch(() => {});
    };
    show(288, 432); // liegt schon im Browser-Cache
    this.sharpen = () => show(400, 600);
    const { spine, spine2 } = this.case.userData;
    for (const s of [spine, spine2]) { this.setFace(s, null); s.material.color.set(item.avg || hashColor(item, 45, 24)); }
  }
  // Ruecken, Rueckseite und scharfes Cover erst, wenn die Huelle wirklich genommen wird
  dressFully(item) {
    this.sharpen();
    const { spine, spine2, back } = this.case.userData;
    for (const s of [spine, spine2]) s.material.color.set('#fff');
    const [sc, sg] = T.canvas(64, 600);
    sg.fillStyle = item.avg || hashColor(item, 45, 24); sg.fillRect(0, 0, 64, 600);
    sg.fillStyle = 'rgba(0,0,0,.45)'; sg.fillRect(0, 0, 64, 600);
    sg.translate(32, 300); sg.rotate(Math.PI / 2);
    sg.fillStyle = '#fff'; sg.textAlign = 'center'; sg.textBaseline = 'middle';
    T.fitText(sg, item.title || '', 540, 38, '600'); sg.fillText(item.title || '', 0, 2);
    const st = this.tex(sc);
    this.setFace(spine, st);
    this.setFace(spine2, st);
    this.drawBack(item);
    back.userData.item = item;
  }
  drawBack(item) {
    const [c, g] = T.canvas(400, 600);
    const paint = (img) => {
      g.fillStyle = '#f3efe2'; g.fillRect(0, 0, 400, 600);
      g.fillStyle = item.avg || hashColor(item, 45, 28); g.fillRect(0, 0, 400, 190);
      if (img) g.drawImage(img, 0, 0, 400, 190);
      g.fillStyle = '#16181f'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      g.font = `800 italic 34px ${T.FONT}`;
      let y = 230;
      for (const l of T.wrap(g, item.title || '', 356, 2)) { g.fillText(l, 22, y); y += 35; }
      g.font = `600 19px ${T.FONT}`; g.fillStyle = '#5a5f70';
      const meta = [item.year, item.duration && Math.round(item.duration / 60000) + ' Min.', (item.genres || []).slice(0, 3).join(', ')].filter(Boolean).join('  ·  ');
      g.fillText(meta, 22, y, 356); y += 30;
      g.font = `600 19px ${T.FONT}`; g.fillStyle = '#23262f';
      const max = Math.max(1, Math.floor((518 - y) / 23));
      for (const l of T.wrap(g, item.summary || '', 356, max)) { g.fillText(l, 22, y); y += 23; }
      for (let i = 0, x = 262; x < 376; i++) { const w = 1 + ((i * 7) % 4); g.fillRect(x, 534, w, 46); x += w + 2; }
      g.fillStyle = '#d8232f'; g.beginPath(); g.roundRect(22, 536, 190, 42, 6); g.fill();
      g.fillStyle = '#fff'; g.font = `800 italic 21px ${T.FONT}`; g.textAlign = 'center'; g.fillText('BITTE ZURÜCKSPULEN', 117, 564, 176);
    };
    paint(null);
    const tex = this.tex(c);
    this.setFace(this.case.userData.back, tex);
    if (item.art) {
      const img = new Image();
      img.onload = () => { if (this.case.userData.back.material.map === tex) { paint(img); tex.needsUpdate = true; } };
      img.src = `/api/image?path=${encodeURIComponent(item.art)}&w=400&h=190${item.discover ? '&src=discover' : ''}`;
    }
  }

  // ---------------- Greifen ----------------
  cast(p) {
    const v = p ? new THREE.Vector2((p.x / innerWidth) * 2 - 1, 1 - (p.y / innerHeight) * 2) : new THREE.Vector2();
    this.ray.setFromCamera(v, this.camera);
    const c = this.camera.position;
    const near = this.covers.bays.filter((b) => b.mesh && Math.hypot(b.x - c.x, b.z - c.z) < REACH + 1).map((b) => b.mesh);
    if (this.hover) { this.gap.matrixWorld.copy(this.hover.home); near.push(this.gap); }
    this.ray.far = 16; // Verkaeufer und Fernseher gehen auch ueber den Tresen
    const hit = this.ray.intersectObjects([...near, ...this.posters, ...this.targets, this.bin], false)[0];
    if (!hit) return null;
    if (hit.object.userData.act && hit.distance > (hit.object.userData.act.far || 5.5)) return null;
    if (hit.object.userData.act) return { act: hit.object.userData.act, item: hit.object.userData.act.item };
    if (hit.distance > REACH) return null;
    if (hit.object === this.bin) {
      const gap = (m) => m.position.distanceTo(hit.point), near = this.bin.userData.covers.sort((a, b) => gap(a) - gap(b))[0];
      return near ? { item: near.userData.poster, poster: near } : null;
    }
    if (hit.object === this.gap) return this.hover;
    if (hit.object.userData.poster) return { item: hit.object.userData.poster, poster: hit.object };
    const bay = hit.object.userData.bay, i = Math.floor(hit.faceIndex / 2);
    return { bay, i, item: bay.items[i] };
  }
  // Nur herausziehen, was kurz im Blick bleibt, sonst arbeitet jeder Schwenk alle Regale ab
  aimAt(h, now, dt) {
    const c = this.controls;
    const turn = (Math.abs(c.yaw - (this.lastYaw ?? c.yaw)) + Math.abs(c.pitch - (this.lastPitch ?? c.pitch))) / Math.max(dt, 0.001);
    this.lastYaw = c.yaw; this.lastPitch = c.pitch;
    const id = h?.bay ? h.bay.matrices[h.i] : null;
    if (id && id === this.hover?.home) return;
    if (id !== this.aimId) { this.aimId = id; this.aimSince = now; }
    if (!id || turn > 2.5 || now - this.aimSince < 70) this.setHover(null);
    else this.setHover(h);
  }
  setHover(h) {
    if (!h?.bay) h = null;
    if (this.hover?.bay === h?.bay && this.hover?.i === h?.i) return;
    if (this.hover) this.covers.setTaken(this.hover.bay, this.hover.i, false);
    this.hover = h;
    this.case.visible = !!h;
    this.hooks.onHover(h?.item || null);
    if (!h) return;
    this.dressCase(h.item);
    this.covers.setTaken(h.bay, h.i, true);
    h.home = h.bay.matrices[h.i];
    this.case.position.setFromMatrixPosition(h.home);
    this.case.quaternion.setFromRotationMatrix(h.home);
    this.world.add(this.case);
  }
  pick(p) {
    if (this.held || !this.plan) return;
    const h = p || !this.hover ? this.cast(p) : this.hover;
    if (h?.act) h.act.run();
    else if (h?.item) this.take(h.item, h);
  }
  take(item, from) {
    if (from?.bay) this.setHover(from);
    else {
      this.setHover(null);
      this.dressCase(item);
      this.case.visible = true;
      if (from?.poster) { this.case.position.copy(from.poster.position); this.case.quaternion.copy(from.poster.quaternion); }
      else this.case.position.copy(this.camera.position).add(new THREE.Vector3(0, -0.6, 0));
    }
    this.dressFully(item);
    this.held = { item, spin: 0, tiltX: 0, target: 0, loose: !from?.bay };
    this.hand.add(this.case);
    this.controls.enabled = false;
    this.controls.unlock();
    this.hooks.onTake(item);
  }
  putBack() {
    if (!this.held) return;
    const loose = this.held.loose;
    this.held = null;
    if (loose || !this.hover) { this.case.visible = false; this.caseToken = null; }
    else this.world.add(this.case);
  }
  flip() { if (this.held) this.held.target = Math.round(this.held.target / Math.PI) * Math.PI + Math.PI; }
  rotateHeld(dx, dy) {
    if (!this.held) return;
    this.held.target += dx * 0.009;
    this.held.tiltX = Math.max(-0.7, Math.min(0.7, this.held.tiltX + dy * 0.006));
  }

  // ---------------- Bewegung ----------------
  moveTo({ x, z, yaw, pitch = 0 }) {
    Object.assign(this.controls, { x, z, yaw, pitch, vx: 0, vz: 0, vy: 0, lift: 0, eye: EYE, duck: false, seat: null });
  }
  // Vor ein Regal stellen, Blick auf eine bestimmte Huelle
  spotFor(bay, i = null) {
    const s = i == null ? { x: 0, y: 1.05, z: 0.2 } : slot(bay, i);
    const p = new THREE.Vector3(s.x, s.y, s.z).applyAxisAngle(new THREE.Vector3(0, 1, 0), bay.rot).add(new THREE.Vector3(bay.x, 0, bay.z));
    const dist = i == null ? 1.35 : 1.0;
    const x = p.x + Math.sin(bay.rot) * dist, z = p.z + Math.cos(bay.rot) * dist;
    return { x, z, yaw: bay.rot, pitch: Math.atan2(p.y - EYE, dist) };
  }
  find(item) {
    for (const b of this.plan.allBays) {
      if (b.feature && !item.discover) continue;
      const i = b.items.indexOf(item);
      if (i >= 0) return { bay: b, i };
    }
    for (const b of this.plan.allBays) { const i = b.items.indexOf(item); if (i >= 0) return { bay: b, i }; }
    return null;
  }
  updateWatchlist(list, guid) {
    if (this.hover?.bay.dept === 'watchlist') {
      // Huelle steckt gerade in der Hand: beim Zuruecklegen gibt es den Platz evtl. nicht mehr
      this.covers.setTaken(this.hover.bay, this.hover.i, false);
      this.hover = null;
      if (this.held) this.held.loose = true;
    }
    fillWatchlist(this.plan.wlBays, list);
    this.plan.wlBays.forEach((b) => this.covers.buildBay(b));
    this.covers.refresh(guid);
    if (this.case.visible) this.repaintCase();
  }

  frame(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    const raw = now - this.last;
    this.last = now;
    if (!this.world || document.hidden) return;
    const c = this.controls;
    if (this.tour) {
      // Kamerafahrt hinter dem Login
      const t = calm ? 0.6 : now / 1000;
      this.camera.position.set(this.plan.spawn.x + Math.sin(t * 0.11) * 0.7, 1.85, 4.2 + Math.cos(t * 0.09) * 1.2);
      this.camera.rotation.set(-0.05, Math.sin(t * 0.07) * 0.28, 0);
    } else {
      c.update(dt);
      const bob = calm ? 0 : Math.sin(c.walked * 4.6) * 0.014;
      this.camera.position.set(c.x, c.eye + c.lift + bob, c.z);
      const shake = calm ? 0 : Math.max(0, 1 - (now - (this.shakeAt || -1e4)) / 380);
      const roll = c.floored ? Math.min(1, (3.2 - c.floored) * 4, c.floored * 2) : 0;
      this.camera.rotation.set(c.pitch + Math.sin(now / 19) * shake * 0.05 + roll * 0.5, c.yaw + Math.sin(now / 23) * shake * 0.04, Math.sin(now / 27) * shake * 0.06 + roll * 0.9);
    }
    // Grossansicht: Kamera direkt vor der Leinwand
    const big = this.zoom && this.extras.inKino;
    if (big) {
      const v = this.extras.view, d = this.camera.position.z = v.z;
      this.camera.position.set(v.x, v.y, d);
      this.camera.rotation.set(0, 0, 0);
      const dist = d - this.extras.screen.position.z, a = this.camera.aspect;
      this.camera.fov = 2 * Math.atan(Math.max(v.h, v.w / a) / 2 / dist) * 57.2958;
      this.camera.updateProjectionMatrix();
    } else if (this.zoomed) this.resize();
    if (this.zoomed !== big) { this.zoomed = big; this.hooks.onZoom(!!big); }
    this.camera.updateMatrixWorld();
    if (!this.held && !this.tour) {
      if (c.enabled && !big && !c.floored && (c.locked || c.noLock || c.pad)) {
        const h = this.cast(null);
        this.aimPoster = h && !h.bay ? h.item : null;
        this.aimAt(h, now, dt);
        if (!this.hover) this.hooks.onHover(this.aimPoster);
      } else {
        this.setHover(null);
        this.hooks.onHover(null);
      }
    }
    this.animateCase(dt);
    this.covers.update(now, this.camera.position, this.camera.rotation.y);
    this.loadPosters();
    this.updateTv(now);
    this.updateClerk(now, dt);
    this.updatePeople(now, dt);
    this.season.update(now, dt, calm);
    this.extras.update(now, dt);
    this.hooks.onFrame?.(c);

    this.renderer.clear();
    this.renderer.render(this.world, this.camera);
    if (this.held || this.dim.material.uniforms.a.value > 0.01) {
      this.renderer.render(this.shade, this.camera);
      this.renderer.clearDepth();
      this.renderer.render(this.hand, this.camera);
    }
    this.drawFists(now);
    // Bei schwacher Grafik Aufloesung senken statt ruckeln
    this.slow = this.slow * 0.97 + (raw > 27 && raw < 400 ? 0.03 : 0);
    if (this.slow > 0.75 && this.scale > 0.75) { this.scale = Math.max(0.75, this.scale * 0.8); this.slow = 0; this.resize(); }
  }
  animateCase(dt) {
    const a = this.dim.material.uniforms.a;
    const k = 1 - Math.exp(-dt * 9);
    a.value += ((this.held ? 0.62 : 0) - a.value) * k;
    if (!this.case.visible) return;
    const pos = new THREE.Vector3(), q = new THREE.Quaternion();
    if (this.held) {
      const h = this.held;
      h.spin += (h.target - h.spin) * k;
      const wide = innerWidth > 760;
      const dist = wide ? 0.42 : 0.62;
      const halfH = Math.tan((this.camera.fov * Math.PI) / 360) * dist;
      pos.set(wide ? -halfH * this.camera.aspect * 0.4 : 0, wide ? 0 : halfH * 0.44, -dist).applyMatrix4(this.camera.matrixWorld);
      const wob = calm ? 0 : Math.sin(this.last / 900) * 0.07;
      q.setFromEuler(new THREE.Euler(h.tiltX, h.spin + (wide ? 0.24 : 0) + wob, 0)).premultiply(this.camera.quaternion);
    } else if (this.hover) {
      pos.setFromMatrixPosition(this.hover.home);
      const n = new THREE.Vector3(Math.sin(this.hover.bay.rot), 0.12, Math.cos(this.hover.bay.rot));
      pos.addScaledVector(n, 0.12);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.hover.bay.rot);
    } else return;
    this.case.position.lerp(pos, k);
    this.case.quaternion.slerp(q, k);
  }
}
