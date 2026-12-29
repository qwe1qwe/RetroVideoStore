// Alle Oberflaechen und Schilder werden gezeichnet, es gibt keine Bilddateien.
import * as THREE from 'three';

export const FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';

export function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}
export function toTexture(c, { repeat, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(...repeat);
  }
  return t;
}
function rng(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}
export function fitText(g, text, maxW, size, weight = '800 italic') {
  do {
    g.font = `${weight} ${size}px ${FONT}`;
    size -= 2;
  } while (g.measureText(text).width > maxW && size > 10);
}
export function wrap(g, text, maxW, maxLines) {
  const lines = [];
  let line = '';
  for (const word of String(text).split(/\s+/)) {
    const next = line ? line + ' ' + word : word;
    if (g.measureText(next).width > maxW && line) {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) break;
    } else line = next;
  }
  if (lines.length < maxLines) lines.push(line);
  else lines[maxLines - 1] = lines[maxLines - 1].replace(/.{0,2}$/, ' …');
  return lines;
}

// Teppich mit dem typischen Konfetti-Muster
export function carpet() {
  const [c, g] = canvas(1024, 1024);
  const r = rng(7);
  g.fillStyle = '#1b2f74';
  g.fillRect(0, 0, 1024, 1024);
  const cols = ['#e8b81c', '#c7324a', '#2f8fc4', '#7a4bb0', '#3aa07c'];
  for (let i = 0; i < 230; i++) {
    const x = r() * 1024, y = r() * 1024, s = 9 + r() * 15, k = Math.floor(r() * 4), a = r() * 6.28;
    g.strokeStyle = g.fillStyle = cols[Math.floor(r() * cols.length)];
    g.globalAlpha = 0.62;
    g.lineWidth = 5;
    for (const ox of [-1024, 0, 1024]) for (const oy of [-1024, 0, 1024]) {
      if (x + ox < -40 || x + ox > 1064 || y + oy < -40 || y + oy > 1064) continue;
      g.save();
      g.translate(x + ox, y + oy);
      g.rotate(a);
      g.beginPath();
      if (k === 0) { g.moveTo(-s, 0); g.quadraticCurveTo(-s / 2, -s, 0, 0); g.quadraticCurveTo(s / 2, s, s, 0); g.stroke(); }
      else if (k === 1) { g.moveTo(0, -s * 0.7); g.lineTo(s * 0.7, s * 0.5); g.lineTo(-s * 0.7, s * 0.5); g.fill(); }
      else if (k === 2) { g.arc(0, 0, s * 0.42, 0, 7); g.fill(); }
      else { g.fillRect(-s, -3, s * 2, 6); }
      g.restore();
    }
  }
  g.globalAlpha = 1;
  // Florstruktur
  const img = g.getImageData(0, 0, 1024, 1024);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * 34;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  return c;
}

export function vinyl() {
  const [c, g] = canvas(512, 512);
  const r = rng(3);
  for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
    g.fillStyle = (x + y) % 2 ? '#e9e6dc' : '#d9d8d2';
    g.fillRect(x * 256, y * 256, 256, 256);
  }
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = r() > 0.5 ? 'rgba(90,100,120,.16)' : 'rgba(255,255,255,.5)';
    g.fillRect(r() * 512, r() * 512, 1 + r() * 3, 1 + r() * 3);
  }
  g.strokeStyle = 'rgba(70,75,90,.35)';
  g.lineWidth = 2;
  g.strokeRect(0, 0, 256, 256); g.strokeRect(256, 256, 256, 256); g.strokeRect(0, 0, 512, 512);
  return c;
}

export function ceilingTile() {
  const [c, g] = canvas(256, 256);
  const r = rng(11);
  g.fillStyle = '#eceae2';
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = 'rgba(90,85,75,.22)';
  for (let i = 0; i < 900; i++) g.fillRect(r() * 256, r() * 256, 1 + r() * 2, 1 + r() * 2);
  g.strokeStyle = '#c4c2ba';
  g.lineWidth = 8;
  g.strokeRect(0, 0, 256, 256);
  return c;
}

// Platzhalter-Cover fuer Regale, die noch weit weg sind. Grau, Farbe kommt je Titel dazu.
export function genericCovers(cols, rows) {
  const w = 72, h = 108;
  const [c, g] = canvas(cols * w, rows * h);
  const r = rng(23);
  for (let i = 0; i < cols * rows; i++) {
    const x = (i % cols) * w, y = Math.floor(i / cols) * h;
    const grd = g.createLinearGradient(x, y, x, y + h);
    grd.addColorStop(0, '#ffffff');
    grd.addColorStop(1, r() > 0.5 ? '#8a8a8a' : '#c0c0c0');
    g.fillStyle = grd;
    g.fillRect(x, y, w, h);
    g.fillStyle = `rgba(20,20,20,${0.25 + r() * 0.3})`;
    g.beginPath();
    g.ellipse(x + w * (0.35 + r() * 0.3), y + h * 0.5, w * 0.2, h * 0.26, 0, 0, 7);
    g.fill();
    g.fillStyle = r() > 0.5 ? '#ffffff' : '#222222';
    const ty = y + h * (r() > 0.5 ? 0.78 : 0.1);
    g.fillRect(x + 9, ty, w - 18 - r() * 16, 6);
    g.fillRect(x + 9, ty + 9, w * 0.4, 4);
  }
  return c;
}

export function signCanvas(w, h, bg, fg, draw) {
  const [c, g] = canvas(w, h);
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  draw(g, w, h);
  return c;
}

export function logo(g, x, y, size, a = '#ffffff', b = '#ffd21f') {
  g.save();
  g.font = `800 italic ${size}px ${FONT}`;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  const w1 = g.measureText('RETRO').width, w2 = g.measureText('VIDEO').width, gap = size * 0.16;
  let px = x - (w1 + w2 + gap) / 2;
  g.fillStyle = a;
  g.fillText('RETRO', px, y);
  px += w1 + gap;
  g.fillStyle = b;
  g.fillText('VIDEO', px, y);
  g.restore();
}

// Strasse am Abend hinter der Schaufensterscheibe
export function street() {
  const [c, g] = canvas(2048, 512);
  const r = rng(5);
  const sky = g.createLinearGradient(0, 0, 0, 360);
  sky.addColorStop(0, '#1d2350'); sky.addColorStop(0.6, '#6a4a7c'); sky.addColorStop(1, '#e58a5a');
  g.fillStyle = sky;
  g.fillRect(0, 0, 2048, 512);
  for (let x = 0; x < 2048;) {
    const w = 90 + r() * 170, h = 110 + r() * 170;
    g.fillStyle = `hsl(${235 + r() * 25},28%,${11 + r() * 7}%)`;
    g.fillRect(x, 380 - h, w, h);
    for (let wy = 395 - h; wy < 350; wy += 26) for (let wx = x + 12; wx < x + w - 16; wx += 24) {
      if (r() > 0.62) { g.fillStyle = r() > 0.3 ? '#ffd98a' : '#9fc4ff'; g.fillRect(wx, wy, 11, 14); }
    }
    x += w + 4;
  }
  g.fillStyle = '#191a26';
  g.fillRect(0, 380, 2048, 132);
  for (let i = 0; i < 9; i++) {
    const x = 120 + i * 230;
    const gl = g.createRadialGradient(x, 210, 0, x, 210, 70);
    gl.addColorStop(0, 'rgba(255,225,160,.95)'); gl.addColorStop(1, 'rgba(255,200,120,0)');
    g.fillStyle = gl; g.fillRect(x - 70, 140, 140, 140);
    g.fillStyle = '#0c0d15'; g.fillRect(x - 3, 215, 6, 180);
  }
  return c;
}
