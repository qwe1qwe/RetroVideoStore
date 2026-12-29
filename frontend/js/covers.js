// Cover-Verwaltung: Nur die Regale in der Naehe bekommen echte Bilder. Jedes Regal hat
// einen eigenen Atlas, weit entfernte werden wieder freigegeben. So bleibt auch eine
// riesige Bibliothek bei konstantem Speicherbedarf.
import * as THREE from 'three';
import { COLS, ROWS, PER_BAY, COVER_W, COVER_H, COVER_T, slot } from './layout.js';
import { FONT, canvas, genericCovers, toTexture, wrap } from './textures.js';

const CW = 144, CH = 216;
const avg = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });

export function hashColor(item, s = 45, l = 42) {
  let h = 0;
  for (const ch of item.title || '') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360},${s}%,${l}%)`;
}
export function coverUrl(item, w, h) {
  if (!item.thumb) return null;
  return `/api/image?path=${encodeURIComponent(item.thumb)}&w=${w}&h=${h}${item.discover ? '&src=discover' : ''}`;
}
// Ersatz-Cover fuer Titel ohne Bild (oder bis es geladen ist)
export function drawFallback(g, item, x, y, w, h) {
  const grd = g.createLinearGradient(x, y, x, y + h);
  grd.addColorStop(0, hashColor(item, 48, 38));
  grd.addColorStop(1, hashColor(item, 55, 17));
  g.fillStyle = grd;
  g.fillRect(x, y, w, h);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `600 ${Math.round(w * 0.135)}px ${FONT}`;
  const lines = wrap(g, item.title || '', w * 0.84, 5);
  lines.forEach((t, i) => g.fillText(t, x + w / 2, y + h * 0.45 + (i - (lines.length - 1) / 2) * w * 0.16, w * 0.9));
}
export function sticker(g, x, y, r, bg, fg, text) {
  g.fillStyle = bg;
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fill();
  g.strokeStyle = 'rgba(0,0,0,.35)';
  g.lineWidth = 1;
  g.stroke();
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `600 ${r * 1.5}px ${FONT}, sans-serif`;
  g.fillText(text, x, y + 1);
}

export class Covers {
  constructor(scene, { onWatchlist, maxBays, maxAniso }) {
    this.scene = scene;
    this.onWatchlist = onWatchlist;
    this.maxBays = maxBays;
    this.aniso = maxAniso;
    this.generic = toTexture(genericCovers(COLS, ROWS), { aniso: maxAniso });
    this.farMat = new THREE.MeshBasicMaterial({ map: this.generic, vertexColors: true });
    this.bays = [];
    this.active = 0;
    this.queue = [];
    this.nextScan = 0;
  }
  setBays(bays) {
    this.bays = bays;
    const total = bays.reduce((n, b) => n + b.items.length, 0);
    const box = new THREE.BoxGeometry(COVER_W, COVER_H, COVER_T);
    // Vorderseite weglassen, die zeichnet das Cover
    this.cases = new THREE.InstancedMesh(box, new THREE.MeshLambertMaterial({ color: 0x23242c }), total + 400);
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
      const u0 = cx / COLS, u1 = (cx + 1) / COLS, v1 = 1 - cy / ROWS, v0 = 1 - (cy + 1) / ROWS;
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
  load(bay) {
    const [c, g] = canvas(COLS * CW, ROWS * CH);
    bay.ctx = g;
    bay.tex = toTexture(c, { aniso: this.aniso });
    bay.images = [];
    bay.abort = new AbortController();
    bay.items.forEach((it, i) => {
      this.drawCell(bay, i);
      if (it.thumb) this.queue.push({ bay, i });
    });
    bay.mesh.material = new THREE.MeshBasicMaterial({ map: bay.tex, vertexColors: true });
    this.tint(bay);
  }
  release(bay) {
    if (!bay.tex) return;
    bay.abort.abort();
    bay.images.forEach((b) => b?.close?.());
    bay.images = null;
    bay.tex.dispose();
    bay.ctx.canvas.width = 0; // Speicher sofort freigeben (wichtig auf iOS)
    bay.tex = bay.ctx = null;
    bay.dirty = false;
    if (bay.mesh) { bay.mesh.material.dispose(); bay.mesh.material = this.farMat; this.tint(bay); }
  }
  drawCell(bay, i) {
    const g = bay.ctx, it = bay.items[i];
    const x = (i % COLS) * CW, y = Math.floor(i / COLS) * CH;
    const img = bay.images[i];
    g.save();
    g.beginPath();
    g.rect(x, y, CW, CH);
    g.clip();
    if (img) g.drawImage(img, x, y, CW, CH);
    else drawFallback(g, it, x, y, CW, CH);
    if (it.watched) {
      g.globalCompositeOperation = 'saturation';
      g.fillStyle = 'rgba(128,128,128,.75)';
      g.fillRect(x, y, CW, CH);
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = 'rgba(20,24,34,.28)';
      g.fillRect(x, y, CW, CH);
      sticker(g, x + CW - 19, y + 19, 14, '#1d9a55', '#fff', '✓');
    }
    if (this.onWatchlist(it)) sticker(g, x + 19, y + 19, 14, '#ffd21f', '#0b2a75', '★');
    g.restore();
    bay.dirty = true;
  }
  refresh(guid) {
    for (const b of this.bays) if (b.tex) b.items.forEach((it, i) => { if (it.plexGuid === guid) this.drawCell(b, i); });
  }
  async fetchOne({ bay, i }) {
    const it = bay.items[i], signal = bay.abort.signal;
    this.active++;
    try {
      const res = await fetch(coverUrl(it, CW * 2, CH * 2), { signal });
      if (!res.ok) return;
      const bmp = await createImageBitmap(await res.blob(), { resizeWidth: CW, resizeHeight: CH, resizeQuality: 'high' });
      if (signal.aborted) { bmp.close(); return; }
      bay.images[i] = bmp;
      if (!it.avg) {
        avg.drawImage(bmp, 0, 0, 1, 1);
        const d = avg.getImageData(0, 0, 1, 1).data;
        it.avg = `rgb(${d[0]},${d[1]},${d[2]})`;
      }
      this.drawCell(bay, i);
    } catch (_) {
      /* abgebrochen oder nicht ladbar: Ersatz-Cover bleibt stehen */
    } finally {
      this.active--;
    }
  }
  update(now, cam, yaw) {
    if (now > this.nextScan) {
      this.nextScan = now + 250;
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      for (const b of this.bays) {
        const dx = b.x - cam.x, dz = b.z - cam.z, d = Math.hypot(dx, dz);
        const facing = -(dx * Math.sin(b.rot) + dz * Math.cos(b.rot)) > 0;
        const ahead = d < 0.1 ? 1 : (dx * fx + dz * fz) / d;
        b.score = d * (ahead > 0.2 ? 1 : 1.5) + (facing ? 0 : 9);
      }
      const near = this.bays.filter((b) => b.mesh).sort((a, b) => a.score - b.score);
      near.slice(this.maxBays + 6).forEach((b) => this.release(b)); // etwas Reserve gegen Flattern
      let fresh = 0;
      for (const b of near.slice(0, this.maxBays)) {
        if (b.tex) continue;
        if (++fresh > 4) break; // hoechstens vier neue Atlanten je Durchlauf
        this.load(b);
      }
      this.queue = this.queue.filter((q) => q.bay.tex && !q.bay.images[q.i]);
      this.queue.sort((a, b) => a.bay.score - b.bay.score);
      let uploads = 0;
      for (const b of near) {
        if (b.dirty && b.tex && uploads < 5) { b.tex.needsUpdate = true; b.dirty = false; uploads++; }
      }
    }
    while (this.active < 10 && this.queue.length) this.fetchOne(this.queue.shift());
  }
}
