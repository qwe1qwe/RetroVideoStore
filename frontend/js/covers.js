// Cover-Verwaltung: Nur die Regale in der Naehe bekommen echte Bilder. Jedes Regal hat
// einen eigenen Atlas, weit entfernte werden wieder freigegeben. So bleibt auch eine
// riesige Bibliothek bei konstantem Speicherbedarf.
import * as THREE from 'three';
import { COLS, ROWS, PER_BAY, COVER_W, COVER_H, COVER_T, slot } from './layout.js';
import { genericCovers, toTexture } from './textures.js';
import { CW, CH, hashColor, coverUrl, drawFallback, sticker } from './cover-paint.js';

export { hashColor, coverUrl, drawFallback, sticker };

// Alle Bilder entstehen im Worker, hier wird nur noch hochgeladen
const jobs = new Map();
let worker = null, nextId = 0;
function ask(msg, done) {
  if (!worker) {
    worker = new Worker('/js/cover-worker.js', { type: 'module' });
    worker.onmessage = ({ data }) => { const f = jobs.get(data.id); jobs.delete(data.id); f?.(data); };
  }
  const id = ++nextId;
  jobs.set(id, done);
  worker.postMessage({ ...msg, id });
  return id;
}
function bitmapTexture(bmp, aniso) {
  const t = new THREE.Texture(bmp);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false; // ImageBitmaps lassen sich nicht beim Hochladen spiegeln
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

export class Covers {
  constructor(scene, renderer, { onWatchlist, maxBays, maxAniso }) {
    this.scene = scene;
    this.renderer = renderer;
    this.onWatchlist = onWatchlist;
    this.maxBays = maxBays;
    this.aniso = maxAniso;
    this.generic = toTexture(genericCovers(COLS, ROWS), { aniso: maxAniso });
    this.generic.flipY = false;
    this.farMat = new THREE.MeshBasicMaterial({ map: this.generic, vertexColors: true });
    this.bays = [];
    this.active = 0;
    this.queue = [];
    this.ready = []; // fertige Bilder, warten auf das Hochladen
    this.nextScan = 0;
  }
  // Weitere Abteilungen kommen nach und nach dazu, Platz fuer ihre Huellen ist aber schon da
  addBays(bays) {
    this.bays = [...this.bays, ...bays];
    for (const b of bays) this.buildBay(b);
  }
  setBays(bays, all = bays) {
    this.bays = bays;
    // Sonderregale koennen sich spaeter noch fuellen (Merkliste)
    const total = all.reduce((n, b) => n + (b.feature ? PER_BAY : b.items.length), 0);
    const box = new THREE.BoxGeometry(COVER_W, COVER_H, COVER_T);
    // Vorderseite weglassen, die zeichnet das Cover
    this.cases = new THREE.InstancedMesh(box, new THREE.MeshLambertMaterial({ color: 0x23242c }), total + 50);
    this.cases.frustumCulled = false;
    this.cases.count = 0;
    this.scene.add(this.cases);
    for (const b of bays) this.buildBay(b);
  }
  buildBay(bay) {
    // Erst das alte Regal abbauen: bay.items kann schon eine andere Laenge haben
    if (bay.mesh) {
      this.scene.remove(bay.mesh);
      bay.mesh.geometry.dispose();
      if (bay.mesh.material !== this.farMat) bay.mesh.material.dispose();
      bay.mesh = null;
    }
    this.release(bay);
    const n = bay.items.length;
    if (bay.caseBase == null || bay.caseRoom < n) {
      bay.caseBase = this.cases.count;
      bay.caseRoom = bay.feature ? PER_BAY : n;
      this.cases.count += bay.caseRoom;
    }
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = n; i < bay.caseRoom; i++) this.cases.setMatrixAt(bay.caseBase + i, zero);
    this.cases.instanceMatrix.needsUpdate = true;
    if (!n) return;
    const pos = new Float32Array(n * 12), uv = new Float32Array(n * 8), col = new Float32Array(n * 12);
    const idx = [];
    bay.matrices = [];
    bay.shades = [];
    const base = new THREE.Matrix4().makeRotationY(bay.rot).setPosition(bay.x, 0, bay.z);
    const e = new THREE.Euler(), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const s = slot(bay, i);
      const m = new THREE.Matrix4().makeRotationFromEuler(e.set(s.tilt, s.yaw, 0)).setPosition(s.x, s.y, s.z).premultiply(base);
      bay.matrices.push(m);
      this.cases.setMatrixAt(bay.caseBase + i, m);
      const cx = i % COLS, cy = Math.floor(i / COLS);
      const u0 = cx / COLS, u1 = (cx + 1) / COLS, v1 = cy / ROWS, v0 = (cy + 1) / ROWS;
      uv.set([u0, v0, u1, v0, u1, v1, u0, v1], i * 8);
      this.writeQuad(pos, i, m, v);
      // Schatten vom Brett darueber, untere Reihen etwas dunkler
      const low = 1 - s.row * 0.045;
      bay.shades.push([low, low, low * 0.72, low * 0.72]);
      idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeBoundingSphere();
    bay.mesh = new THREE.Mesh(g, this.farMat);
    bay.mesh.userData.bay = bay;
    this.scene.add(bay.mesh);
    this.tint(bay);
  }
  writeQuad(pos, i, m, v = new THREE.Vector3()) {
    const w = COVER_W / 2, h = COVER_H / 2, t = COVER_T / 2 + 0.001;
    [[-w, -h], [w, -h], [w, h], [-w, h]].forEach(([x, y], k) => {
      v.set(x, y, t).applyMatrix4(m);
      pos.set([v.x, v.y, v.z], i * 12 + k * 3);
    });
  }
  tint(bay) {
    if (!bay.mesh) return;
    const a = bay.mesh.geometry.attributes.color;
    const c = new THREE.Color();
    bay.items.forEach((it, i) => {
      if (bay.tex) c.setRGB(1, 1, 1);
      else c.set(it.avg || hashColor(it, 38, 46));
      bay.shades[i].forEach((s, k) => a.setXYZ(i * 4 + k, c.r * s, c.g * s, c.b * s));
    });
    a.needsUpdate = true;
  }
  // Eine Huelle aus dem Regal nehmen bzw. zurueckstellen
  setTaken(bay, i, taken) {
    if (!bay.mesh || !bay.matrices[i]) return;
    const m = taken ? new THREE.Matrix4().makeScale(0, 0, 0) : bay.matrices[i];
    this.cases.setMatrixAt(bay.caseBase + i, m);
    this.cases.instanceMatrix.needsUpdate = true;
    const a = bay.mesh.geometry.attributes.position;
    this.writeQuad(a.array, i, m);
    a.needsUpdate = true;
  }
  // In der eigenen Sammlung ist alles gesehen, da stoert der Grauschleier
  info(it, bay) { return { title: it.title, watched: it.watched && !bay.seen, star: this.onWatchlist(it) }; }
  load(bay) {
    const run = (bay.run = {});
    bay.loading = true;
    bay.jobs = new Set();
    ask({ t: 'base', cols: COLS, rows: ROWS, items: bay.items.map((i) => this.info(i, bay)) }, ({ bmp }) => {
      if (bay.run !== run) { bmp?.close(); return; }
      this.ready.push({ bay, run, base: bmp });
    });
  }
  request(bay, i) {
    const it = bay.items[i], url = coverUrl(it, CW * 2, CH * 2), run = bay.run;
    if (!url) return;
    this.active++;
    const id = ask({ t: 'cell', url, item: this.info(it, bay) }, ({ bmp, avg }) => {
      this.active--;
      bay.jobs?.delete(id);
      if (!bmp) return;
      if (bay.run !== run) { bmp.close(); return; }
      it.avg = avg;
      this.ready.push({ bay, run, i, bmp });
    });
    bay.jobs.add(id);
  }
  release(bay) {
    if (!bay.run) return;
    bay.run = null;
    bay.loading = false;
    bay.jobs.forEach((id) => worker.postMessage({ t: 'abort', id }));
    bay.jobs = null;
    if (!bay.tex) return;
    bay.tex.dispose();
    bay.tex.image.close?.();
    bay.tex = null;
    if (bay.mesh) { bay.mesh.material.dispose(); bay.mesh.material = this.farMat; this.tint(bay); }
  }
  refresh(guid) {
    for (const b of this.bays) if (b.tex) b.items.forEach((it, i) => { if (it.plexGuid === guid) this.request(b, i); });
  }
  // Pro Bild nur wenige Millisekunden hochladen; der Rest kommt in den naechsten Bildern
  upload() {
    const start = performance.now(), at = new THREE.Vector2();
    let last = null;
    for (let n = 0; n < 5 && this.ready.length; n++) {
      const r = this.ready.shift();
      if (r.bay.run !== r.run) { (r.base || r.bmp).close(); n--; continue; }
      if (r.base) {
        const { bay } = r;
        bay.tex = bitmapTexture(r.base, this.aniso);
        this.renderer.initTexture(bay.tex);
        bay.mesh.material = new THREE.MeshBasicMaterial({ map: bay.tex, vertexColors: true });
        this.tint(bay);
        bay.items.forEach((it, i) => { if (it.thumb) this.queue.push({ bay, run: r.run, i }); });
        break; // ganzer Atlas: genug fuer dieses Bild
      }
      const src = bitmapTexture(r.bmp, 1), tex = r.bay.tex;
      // Verkleinerte Stufen erst beim letzten Cover desselben Regals neu berechnen
      const more = n < 4 && this.ready[0]?.bay === r.bay && !this.ready[0].base && performance.now() - start < 2;
      tex.generateMipmaps = !more;
      this.renderer.copyTextureToTexture(src, tex, null, at.set((r.i % COLS) * CW, Math.floor(r.i / COLS) * CH));
      tex.generateMipmaps = true;
      src.dispose();
      r.bmp.close();
      last = tex;
      if (!more && performance.now() - start > 2) break;
    }
    return last;
  }
  update(now, cam, yaw) {
    this.upload();
    if (now > this.nextScan) {
      this.nextScan = now + 250;
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      for (const b of this.bays) {
        const dx = b.x - cam.x, dz = b.z - cam.z, d = Math.hypot(dx, dz);
        const facing = -(dx * Math.sin(b.rot) + dz * Math.cos(b.rot)) > 0;
        // Welche Regale geladen sind, haengt nur vom Standort ab: Umdrehen laedt nichts neu.
        b.score = d + (facing ? 0 : 9);
        // Die Blickrichtung bestimmt nur, was zuerst kommt.
        b.prio = b.score + (d > 1 && (dx * fx + dz * fz) / d < 0.3 ? 6 : 0);
      }
      const near = this.bays.filter((b) => b.mesh).sort((a, b) => a.score - b.score);
      near.slice(this.maxBays + 8).forEach((b) => this.release(b)); // etwas Reserve gegen Flattern
      const open = near.slice(0, this.maxBays).filter((b) => !b.run).sort((a, b) => a.prio - b.prio);
      open.slice(0, 5).forEach((b) => this.load(b));
      this.queue = this.queue.filter((q) => q.bay.run === q.run);
      this.queue.sort((a, b) => a.bay.prio - b.bay.prio);
    }
    while (this.active < 6 && this.ready.length < 24 && this.queue.length) {
      const q = this.queue.shift();
      if (q.bay.run === q.run) this.request(q.bay, q.i);
    }
  }
}
