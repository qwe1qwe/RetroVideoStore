// Laedt, verkleinert und beschriftet Cover abseits der Seite, damit das Bild nicht stockt.
import { CW, CH, drawCell } from './cover-paint.js';

const fonts = Promise.resolve()
  .then(() => {
    const f = new FontFace('Barlow Condensed', 'url(/vendor/barlow-condensed-latin-600-normal.woff2)', { weight: '600' });
    self.fonts.add(f);
    return f.load();
  })
  .catch(() => {});
const running = new Map();
const cell = new OffscreenCanvas(CW, CH).getContext('2d');
const avg = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });

self.onmessage = async ({ data: m }) => {
  if (m.t === 'abort') { running.get(m.id)?.abort(); return; }
  await fonts;
  if (m.t === 'base') {
    const g = new OffscreenCanvas(m.cols * CW, m.rows * CH).getContext('2d');
    m.items.forEach((it, i) => drawCell(g, it, null, (i % m.cols) * CW, Math.floor(i / m.cols) * CH));
    const bmp = g.canvas.transferToImageBitmap();
    self.postMessage({ id: m.id, bmp }, [bmp]);
    return;
  }
  const ctrl = new AbortController();
  running.set(m.id, ctrl);
  try {
    const res = await fetch(m.url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(res.status);
    const img = await createImageBitmap(await res.blob(), { resizeWidth: CW, resizeHeight: CH, resizeQuality: 'medium' });
    avg.drawImage(img, 0, 0, 1, 1);
    const [r, g, b] = avg.getImageData(0, 0, 1, 1).data;
    cell.clearRect(0, 0, CW, CH);
    drawCell(cell, m.item, img, 0, 0);
    img.close();
    const bmp = cell.canvas.transferToImageBitmap();
    self.postMessage({ id: m.id, bmp, avg: `rgb(${r},${g},${b})` }, [bmp]);
  } catch (_) {
    self.postMessage({ id: m.id }); // nicht ladbar oder abgebrochen: Ersatz-Cover bleibt
  } finally {
    running.delete(m.id);
  }
};
