// Zeichnen der Cover. Laeuft im Worker und auf der Seite, daher ohne three.js.
export const FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';
export const CW = 144;
export const CH = 216;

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
export function drawCell(g, item, img, x, y) {
  if (img) g.drawImage(img, x, y, CW, CH);
  else drawFallback(g, item, x, y, CW, CH);
  if (item.watched) {
    g.globalCompositeOperation = 'saturation';
    g.fillStyle = 'rgba(128,128,128,.75)';
    g.fillRect(x, y, CW, CH);
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = 'rgba(20,24,34,.28)';
    g.fillRect(x, y, CW, CH);
    sticker(g, x + CW - 19, y + 19, 14, '#1d9a55', '#fff', '✓');
  }
  if (item.star) sticker(g, x + 19, y + 19, 14, '#ffd21f', '#0b2a75', '★');
}
