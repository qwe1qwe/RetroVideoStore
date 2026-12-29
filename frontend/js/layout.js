// Plant den Laden: verteilt jeden Titel auf ein Regal und legt Gondeln, Waende
// und Hindernisse fest. Reine Geometrie, keine Abhaengigkeit zu three.js.

export const COLS = 5;
export const ROWS = 5;
export const PER_BAY = COLS * ROWS;
export const BAY_W = 1;
export const BAY_D = 0.42; // Tiefe unten; nach oben werden die Bretter schmaler
export const shelfD = (row) => BAY_D - (ROWS - 1 - row) * 0.045;
export const BAY_H = 1.62; // Oberkante Regal, darueber das Kopfschild
export const CEILING = 3.3;
const AISLE = 2.3;
const LOBBY = 7;

export const DEPT = {
  movie: { name: 'Filme', bg: '#0f3fa8', fg: '#ffd21f' },
  show: { name: 'Serien', bg: '#b3182d', fg: '#ffffff' },
  watchlist: { name: 'Merkliste', bg: '#ffd21f', fg: '#0b2a75' },
  fresh: { name: 'Neu eingetroffen', bg: '#e8481c', fg: '#ffffff' },
  theme: { name: 'Thema der Woche', bg: '#6b2fa0', fg: '#ffffff' },
  lager: { name: 'Sammlerecke', bg: '#3b2f1e', fg: '#ffd21f' },
  best: { name: 'Bestbewertet', bg: '#0b7a5b', fg: '#ffffff' },
};

const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
const sortKey = (it) => it.titleSort || it.title || '';

function initial(it) {
  const c = sortKey(it).trim().normalize('NFD').charAt(0).toUpperCase();
  return /[A-Z]/.test(c) ? c : '#';
}

function chunk(list, title, dept) {
  const bays = [];
  for (let i = 0; i < list.length; i += PER_BAY) {
    bays.push({ items: list.slice(i, i + PER_BAY), title, dept });
  }
  return bays;
}

// Jeder Titel steht genau einmal: beim ersten Genre, das genug Titel fuer ein Regal hat.
function groupByGenre(items, rest = 'Weitere') {
  const count = new Map();
  for (const it of items) for (const g of it.genres || []) count.set(g, (count.get(g) || 0) + 1);
  const groups = new Map();
  const small = Math.min(8, items.length / 10);
  for (const it of items) {
    const g = (it.genres || []).find((x) => count.get(x) >= small) || rest;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(it);
  }
  return [...groups.entries()]
    .sort((a, b) => (a[0] === rest) - (b[0] === rest) || collator.compare(a[0], b[0]))
    .map(([title, list]) => ({ title, list: list.sort((a, b) => collator.compare(sortKey(a), sortKey(b))) }));
}

// Thema der Woche: haengt nur von Kalenderwoche und Bibliothek ab, also fuer alle gleich
const decade = (a) => (i) => i.year >= a && i.year < a + 10;
const minutes = (i) => (i.type === 'movie' && i.duration ? i.duration / 60000 : null);
const THEMES = [
  ['Unter 90 Minuten', (i) => minutes(i) > 40 && minutes(i) < 90],
  ['Die 80er', decade(1980)], ['Die 90er', decade(1990)], ['Die 2000er', decade(2000)],
  ['Klassiker vor 1970', (i) => i.year && i.year < 1970],
  ['Ein Wort genügt', (i) => i.type === 'movie' && /^[^\s\d]{3,}$/.test(i.title || '')],
  ['Über 2½ Stunden', (i) => minutes(i) > 150],
  ['Zahl im Titel', (i) => /\d/.test(i.title || '')],
  ['Kritikerlieblinge', (i) => i.rating >= 8.3],
  ['Vor 25 Jahren', (i, y) => i.year === y - 25],
  ['Fortsetzungen', (i) => i.type === 'movie' && /\b([2-9]|II|III|IV|V|VI)\b/.test(i.title || '')],
  ['Trash oder Kult?', (i) => i.rating > 0 && i.rating < 5.5],
];
export function weekTheme(items, now = Date.now()) {
  const week = Math.floor((now / 864e5 + 3) / 7), year = new Date(now).getFullYear();
  const fit = THEMES.map(([title, test]) => ({ title, list: items.filter((i) => test(i, year)) })).filter((t) => t.list.length >= 8);
  if (!fit.length) return null;
  const t = fit[week % fit.length];
  let seed = (week * 48271) % 2147483646 + 1;
  const list = t.list.map((i) => [(seed = (seed * 16807) % 2147483647), i]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  return { title: t.title, list: list.slice(0, PER_BAY * 3) };
}

// Sammlerecke: jedes Regal hat ein Kriterium, die Auswahl wechselt taeglich und ist fuer
// alle im Laden gleich. Personen, Laender und Studios nur, wenn es genug Filme gibt.
export function collectorShelves(items, max, now = Date.now()) {
  const year = new Date(now).getFullYear(), movies = items.filter((i) => i.type === 'movie');
  let seed = (Math.floor(now / 864e5) * 48271) % 2147483646 + 1;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 5; i++) rnd();
  const group = (get) => {
    const m = new Map();
    for (const it of movies) for (const k of new Set([].concat(get(it) ?? []))) if (k) (m.get(k) || m.set(k, []).get(k)).push(it);
    return m;
  };
  // Zufaellige aus den groessten Gruppen; bei kleinen Sammlungen reichen weniger Titel
  const from = (get, title, { top = 20, min = 10, count = 1 } = {}) => {
    const all = [...group(get)].sort((a, b) => b[1].length - a[1].length || collator.compare(String(a[0]), String(b[0])));
    let pool = all.filter((g) => g[1].length >= min);
    if (pool.length < count) pool = all.filter((g) => g[1].length >= 5);
    pool = pool.slice(0, top);
    const out = [];
    while (out.length < count && pool.length) { const [k, list] = pool.splice(Math.floor(rnd() * pool.length), 1)[0]; out.push({ title: title(k), list }); }
    return out;
  };
  const only = (title, test) => { const list = movies.filter(test); return list.length >= 5 ? [{ title, list }] : []; };
  const age = (k) => { const m = /^(?:de\/|FSK\s*)(\d+)/i.exec(k); return m ? 'FSK ' + m[1] : 'Freigabe ' + k; };
  const old = [1950, 1960, 1970, 1980].filter((y) => movies.filter((i) => i.year && i.year < y).length >= 10);
  const limit = old[Math.floor(rnd() * old.length)];
  const fresh = only(`Aus ${year}`, (i) => i.year === year);
  const kinds = [
    from((i) => i.year && Math.floor(i.year / 10) * 10, (d) => (d < 2000 ? `Die ${d % 100}er` : `Die ${d}er`)),
    limit ? only(`Älter als ${limit}`, (i) => i.year && i.year < limit) : [],
    fresh.length ? fresh : only(`Aus ${year - 1}`, (i) => i.year === year - 1),
    from((i) => i.year, (y) => `Jahrgang ${y}`, { top: 40 }),
    from((i) => i.age, age, { count: 2 }),
    only('Schlecht bewertet', (i) => i.rating > 0 && i.rating < 5),
    from((i) => i.directors, (n) => `Regie: ${n}`, { count: 2, min: 7 }),
    from((i) => i.cast, (n) => `Mit ${n}`, { count: 3, min: 8, top: 30 }),
    from((i) => i.countries, (n) => `Land: ${n}`, { count: 1, top: 12 }),
    from((i) => i.studio, (n) => `Studio: ${n}`, { count: 1 }),
  ].flat();
  // Fehlt ein Kriterium (etwa ohne Freigaben), fuellen weitere Jahrgaenge und Darsteller auf
  if (kinds.length < max) {
    const have = new Set(kinds.map((k) => k.title));
    const more = [...from((i) => i.cast, (n) => `Mit ${n}`, { count: 8, min: 8, top: 40 }), ...from((i) => i.countries, (n) => `Land: ${n}`, { count: 3 }), ...from((i) => i.year, (y) => `Jahrgang ${y}`, { count: 8, top: 40 })];
    for (const k of more) if (kinds.length < max && !have.has(k.title)) { have.add(k.title); kinds.push(k); }
  }
  return kinds.slice(0, max).map(({ title, list }) => ({
    title, list: list.map((i) => [rnd(), i]).sort((a, b) => a[0] - b[0]).slice(0, PER_BAY).map((x) => x[1]).sort((a, b) => (a.year || 0) - (b.year || 0)),
  }));
}

// Meine Sammlung: alles Gesehene, nach Jahr der letzten Wiedergabe, Neuestes zuerst.
// Der Raum ist so gross wie die eigene Sammlung und daher bei jedem anders.
function planArchive(items, mid, front, others) {
  const seen = items.filter((i) => i.watched), bays = [], gondolas = [], colliders = [];
  const started = items.filter((i) => i.type === 'show' && !i.watched && i.seenLeaves > 0);
  const recent = (a, b) => (b.viewedAt || 0) - (a.viewedAt || 0) || collator.compare(sortKey(a), sortKey(b));
  // Weitere Bibliotheken stehen in eigenen Reihen hinter Filmen und Serien
  const extra = new Map(others.map((l) => ['lib:' + l.key, l]));
  const deptOf = (i) => (extra.has('lib:' + i.lib) ? 'lib:' + i.lib : i.type);
  const begun = (dept) => chunk(started.filter((i) => deptOf(i) === dept).sort(recent), 'Angefangen', dept);
  const shelves = (dept, label) => {
    const years = new Map();
    for (const i of seen.filter((s) => deptOf(s) === dept).sort(recent)) {
      const y = i.viewedAt ? new Date(i.viewedAt * 1000).getFullYear() : 'früher';
      if (!years.has(y)) years.set(y, []);
      years.get(y).push(i);
    }
    return [...years].flatMap(([y, list]) => chunk(list, `${label} ${y}`, dept));
  };
  const depts = [shelves('movie', 'Filme'), [...begun('show'), ...shelves('show', 'Serien')], ...[...extra].map(([d, l]) => [...begun(d), ...shelves(d, l.title)])].filter((d) => d.length);
  const n = depts.reduce((s, d) => s + d.length, 0), step = AISLE + BAY_D * 2;
  const side = Math.max(3, Math.min(14, Math.round(Math.sqrt((n * step) / 2)))), z0 = front - 4.2;
  let x = 0;
  for (const queue of depts) {
    if (x) x += 0.9;
    while (queue.length) {
      const len = Math.min(side, Math.ceil(queue.length / 2));
      const { dept } = queue[0];
      gondolas.push({ x, len, dept });
      // Geht die Zahl nicht auf, steht am Ende ein leeres Regal statt einer Luecke
      const put = (z, rot) => { bays.push({ items: [], title: '', dept, ...queue.shift(), range: '', x, z: z0 + z, rot, feature: true, annex: true, seen: true }); };
      for (let i = 0; i < len; i++) put(-(i + 0.5), Math.PI / 2);
      for (let i = 0; i < len; i++) put(-(len - i - 0.5), -Math.PI / 2);
      x += step;
    }
  }
  // Auf die Raummitte schieben
  const last = gondolas.length ? gondolas[gondolas.length - 1].x : 0, shift = mid - last / 2;
  for (const o of [...bays, ...gondolas]) o.x += shift;
  const half = Math.max(5, last / 2 + step);
  for (const g of gondolas) { g.z = z0; colliders.push([g.x - BAY_D, g.x + BAY_D, z0 - g.len - 0.03, z0 + 0.03]); }
  const movies = items.filter((i) => i.type === 'movie'), shows = items.filter((i) => i.type === 'show');
  const hours = movies.reduce((s, i) => s + (i.watched ? i.duration || 0 : 0), 0) + shows.reduce((s, i) => s + (i.seenLeaves || 0) * (i.duration || 0), 0);
  const done = (list) => list.filter((i) => i.watched).length;
  const mainMovies = movies.filter((i) => deptOf(i) === 'movie'), mainShows = shows.filter((i) => deptOf(i) === 'show');
  return {
    bays, gondolas, colliders,
    room: { x0: mid - half, x1: mid + half, z0: z0 - (gondolas.length ? side : 1) - 2.6, z1: front },
    stats: { movies: done(mainMovies), allMovies: mainMovies.length, shows: done(mainShows), allShows: mainShows.length, any: seen.length + started.length,
      libs: [...extra.values()].map((l) => { const list = items.filter((i) => i.lib === l.key); return { title: l.title, seen: done(list), all: list.length }; }),
      started: started.length, episodes: shows.reduce((s, i) => s + (i.seenLeaves || 0), 0), hours: Math.round(hours / 36e5) },
  };
}

// Weitere Bibliotheken: offene Abteilungen nebeneinander an einem Gang, der rechts hinten
// aus dem Laden fuehrt. Platz und Breite gibt der Server vor, fuer alle gleich.
const WING_COLORS = ['#0d7a6b', '#7a3b9c', '#b8541a', '#2f6d2f', '#9c2f5f', '#37568c', '#8a6a12', '#4b4b57'];
const STEP = AISLE + BAY_D * 2;
function planWing(area, n, lib, items, left, front) {
  const width = (area.rows + 1) * STEP + 0.1, cx = left + width / 2;
  const open = { x0: left + 0.5, x1: left + width - 0.5 };
  // Gesperrt: hinter dem Rollgitter ist Platz, aber man sieht nichts davon
  if (!lib || !items.length) return { closed: true, open, room: { x0: left, x1: left + width, z0: front - 55, z1: front }, bays: [], gondolas: [], aisles: [], colliders: [], groups: [] };
  const dept = 'lib:' + lib.key;
  DEPT[dept] = { name: lib.title, bg: WING_COLORS[n % WING_COLORS.length], fg: '#ffffff' };
  const noGenres = !items.some((i) => i.genres?.length); // etwa Heimvideos
  const groups = groupByGenre(items, noGenres ? lib.title : undefined);
  const queue = groups.flatMap((g) => chunk(g.list, g.title, dept).map((b) => {
    const from = initial(b.items[0]), to = initial(b.items[b.items.length - 1]);
    return { ...b, range: from === to ? from : `${from} – ${to}` };
  }));
  const step = STEP, z0 = front - 2, bays = [], gondolas = [], colliders = [], aisles = [];
  const side = Math.max(3, Math.ceil(queue.length / 2 / area.rows));
  let x = 0;
  while (queue.length) {
    const len = Math.min(side, Math.ceil(queue.length / 2));
    gondolas.push({ x, len, z: z0, dept });
    const put = (z, rot) => bays.push({ items: [], title: '', range: '', dept, ...queue.shift(), x, z: z0 + z, rot, annex: true, wing: lib.key });
    for (let i = 0; i < len; i++) put(-(len - i - 0.5), -Math.PI / 2);
    for (let i = 0; i < len; i++) put(-(i + 0.5), Math.PI / 2);
    x += step;
  }
  const shift = cx - (x - step) / 2;
  for (const o of [...bays, ...gondolas]) o.x += shift;
  for (let i = 0; i <= gondolas.length; i++) {
    const l = gondolas[i - 1], r = gondolas[i], names = new Set();
    for (const b of bays) if (b.title && ((l && b.x === l.x && b.rot > 0) || (r && b.x === r.x && b.rot < 0))) names.add(b.title);
    if (names.size) aisles.push({ x: l ? l.x + step / 2 : r.x - step / 2, z: z0 + 0.5, names: [...names], dept });
  }
  for (const g of gondolas) colliders.push([g.x - BAY_D, g.x + BAY_D, z0 - g.len - 0.03, z0 + 0.03]);
  const room = { x0: left, x1: left + width, z0: z0 - (gondolas[0]?.len || 1) - 3, z1: front };
  // Neuzugaenge an der Rueckwand, sobald es sich lohnt
  if (items.length > 60) {
    const fresh = items.slice().sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    for (let i = 0; i < 3; i++) bays.push({ items: fresh.slice(i * PER_BAY, (i + 1) * PER_BAY), title: 'Neu eingetroffen', dept: 'fresh', range: '', x: cx - 1 + i, z: room.z0, rot: 0, feature: true, annex: true, wing: lib.key });
    colliders.push([cx - 1.5, cx + 1.5, room.z0, room.z0 + BAY_D]);
  }
  return {
    key: lib.key, title: lib.title, type: lib.type, total: items.length, dept, groups, bays, gondolas, aisles, colliders, room, posters: items.filter((i) => i.thumb),
    open, spawn: { x: cx, z: front + 1.6, yaw: 0 },
  };
}

export function planStore(all, watchlist, libs = [], areas = []) {
  // Hauptraum: nur "Filme" und "Serien"
  const others = new Set(libs.filter((l) => !l.main).map((l) => l.key));
  const items = others.size ? all.filter((i) => !others.has(i.lib)) : all;
  const depts = ['movie', 'show']
    .map((dept) => {
      const list = items.filter((i) => i.type === dept);
      const groups = groupByGenre(list);
      const bays = groups.flatMap((g) => {
        const b = chunk(g.list, g.title, dept);
        for (const bay of b) {
          const from = initial(bay.items[0]);
          const to = initial(bay.items[bay.items.length - 1]);
          bay.range = from === to ? from : `${from} – ${to}`;
        }
        return b;
      });
      return { dept, bays, groups, total: list.length };
    })
    .filter((d) => d.bays.length);

  const nBays = depts.reduce((n, d) => n + d.bays.length, 0);
  const wlFrames = Math.max(3, Math.ceil((watchlist.length + 1) / PER_BAY));
  // Der Grundriss haengt nur von der Bibliothek ab, nicht von der eigenen Merkliste:
  // sonst stuenden Mitspieler in unterschiedlich grossen Laeden.
  // Seitenlaenge so waehlen, dass der Raum ungefaehr quadratisch wird
  let side = Math.round(Math.sqrt((nBays * (AISLE + BAY_D * 2)) / 2));
  side = Math.max(5, Math.min(18, side));

  const bays = [];
  const gondolas = [];
  const aisles = [];
  let x = 0;
  depts.forEach((d, di) => {
    if (di) x += 1.4; // breiterer Hauptgang zwischen den Abteilungen
    const queue = d.bays.slice();
    while (queue.length) {
      const len = Math.min(side, Math.ceil(queue.length / 2));
      const g = { x, len, dept: d.dept };
      gondolas.push(g);
      // Westseite von hinten nach vorn, Ostseite von vorn nach hinten: so laeuft das
      // Alphabet in jedem Gang von links nach rechts weiter.
      for (let i = 0; i < len; i++) place(queue.shift(), x, -(len - i - 0.5), -Math.PI / 2, d.dept);
      for (let i = 0; i < len; i++) place(queue.shift(), x, -(i + 0.5), Math.PI / 2, d.dept);
      x += AISLE + BAY_D * 2;
    }
  });
  function place(bay, bx, bz, rot, dept) {
    bays.push({ items: [], title: '', range: '', dept, ...(bay || {}), x: bx, z: bz, rot });
  }

  // Raum
  const lastX = gondolas.length ? gondolas[gondolas.length - 1].x : 0;
  const depth = Math.max(side, 5);
  let x0 = -(AISLE + BAY_D * 2 + 0.1);
  let x1 = lastX + AISLE + BAY_D + 0.1;
  const minW = 15;
  if (x1 - x0 < minW) {
    const pad = (minW - (x1 - x0)) / 2;
    x0 -= pad;
    x1 += pad;
  }
  const room = { x0, x1, z0: -(depth + 3), z1: LOBBY };

  // Gang zu den weiteren Abteilungen, rechts hinten durch die Wand
  const wings = [];
  let passage = null;
  if (areas.length) {
    let left = x1 + 0.8;
    areas.forEach((a, n) => {
      const w = planWing(a, n, a.key && libs.find((l) => l.key === a.key), a.key ? all.filter((i) => i.lib === a.key) : [], left, room.z0);
      wings.push(w);
      left = w.room.x1 + 0.3;
    });
    passage = { x0: x1, x1: left + 0.5, z0: room.z0, z1: room.z0 + 3.4, open: { z0: room.z0 + 0.4, z1: room.z0 + 3 } };
  }
  const paths = passage ? [passage, { x0: x1 - 1, x1: x1 + 1, ...passage.open }, ...wings.filter((w) => !w.closed).flatMap((w) => [w.room, { ...w.open, z0: room.z0 - 1, z1: room.z0 + 1 }])] : [];

  // Rueckwand: Neuheiten und Bestbewertete
  const wallN = Math.max(2, Math.min(4, Math.floor((x1 - x0 - 5) / 2)));
  const top = (cmp, n) => items.slice().sort(cmp).slice(0, n);
  const mid = (x0 + x1) / 2;
  const wall = (list, title, dept, startX) => {
    for (let i = 0; i < wallN; i++) {
      bays.push({ items: list.slice(i * PER_BAY, (i + 1) * PER_BAY), title, dept, range: '', x: startX + i + 0.5, z: room.z0, rot: 0, feature: true });
    }
  };
  if (items.length) {
    wall(top((a, b) => (b.addedAt || 0) - (a.addedAt || 0), wallN * PER_BAY), 'Neu eingetroffen', 'fresh', mid - wallN - 0.6);
    wall(top((a, b) => (b.rating || 0) - (a.rating || 0), wallN * PER_BAY), 'Bestbewertet', 'best', mid + 0.6);
  }

  // Westwand: Merkliste. Ein paar Regale Reserve, damit Neues Platz hat.
  const wlMax = Math.floor(3 - room.z0 - 1);
  const wlBays = [];
  for (let i = 0; i < Math.min(wlFrames, wlMax + (passage ? Math.max(0, Math.floor(-8 - room.z0)) : wlMax - 7)); i++) {
    // Linke Wand von vorn nach hinten, lange Listen gehen rechts weiter
    const right = i >= wlMax;
    const b = { items: [], title: 'Meine Merkliste', dept: 'watchlist', range: '', x: right ? x1 : x0, z: right ? (passage ? room.z0 + 4 : 3 - wlMax) + (i - wlMax) + 0.5 : 3 - i - 0.5, rot: right ? -Math.PI / 2 : Math.PI / 2, feature: true };
    bays.push(b);
    wlBays.push(b);
  }
  fillWatchlist(wlBays, watchlist);

  // Themenregal an der rechten Wand hinter dem Wunschbrett
  const theme = weekTheme(items);
  if (theme) for (let i = 0; i < 3; i++) {
    bays.push({ items: theme.list.slice(i * PER_BAY, (i + 1) * PER_BAY), title: theme.title, dept: 'theme', range: '', x: x1, z: -3.3 + i + 0.5, rot: -Math.PI / 2, feature: true });
  }
  // Kino und Hinterzimmer liegen weit hinter dem Laden, Tueren fuehren per Blende dorthin
  const kr = { x0: mid - 4.8, x1: mid + 4.8, z0: room.z0 - 27, z1: room.z0 - 14 };
  const rows = [0, 1, 2, 3, 4].map((i) => kr.z0 + 5 + i * 1.35);
  const kino = {
    room: kr, rows, seats: rows.flatMap((z) => [-3.0, -2.36, -1.72, -1.08, 1.08, 1.72, 2.36, 3.0].map((x) => ({ x: mid + x, z }))),
    door: { x: x0 + 1.4, z: room.z0, ry: 0 }, spawn: { x: mid, z: kr.z1 - 1.3, yaw: 0 },
    exit: { x: mid, z: kr.z1, ry: Math.PI }, back: { x: x0 + 1.4, z: room.z0 + 1.5, yaw: Math.PI },
  };
  const lr = { x0: mid - 4, x1: mid + 4, z0: room.z0 - 45, z1: room.z0 - 37.4 };
  const lager = {
    room: lr, door: { x: x1 - 1.4, z: room.z0, ry: 0 }, spawn: { x: mid, z: lr.z1 - 1.3, yaw: 0 },
    exit: { x: mid, z: lr.z1, ry: Math.PI }, back: { x: x1 - 1.4, z: room.z0 + 1.5, yaw: Math.PI },
  };
  // Sammlerecke: vier Regale links, sechs hinten, vier rechts
  const places = [
    ...[3, 2, 1, 0].map((i) => ({ x: lr.x0, z: lr.z0 + 1.4 + i, rot: Math.PI / 2 })),
    ...[0, 1, 2, 3, 4, 5].map((i) => ({ x: mid - 2.5 + i, z: lr.z0, rot: 0 })),
    ...[0, 1, 2, 3].map((i) => ({ x: lr.x1, z: lr.z0 + 1.4 + i, rot: -Math.PI / 2 })),
  ];
  collectorShelves(items, places.length).forEach((c, i) => {
    bays.push({ items: c.list, title: c.title, dept: 'lager', range: '', ...places[i], feature: true, annex: true });
  });
  const archive = planArchive(all, mid, room.z0 - 60, libs.filter((l) => !l.main && DEPT['lib:' + l.key])), ar = archive.room;
  bays.push(...archive.bays);
  Object.assign(archive, {
    door: { x: x0, z: 4.55, ry: Math.PI / 2 }, spawn: { x: mid, z: ar.z1 - 1.3, yaw: 0 },
    exit: { x: mid, z: ar.z1, ry: Math.PI }, back: { x: x0 + 1.5, z: 4.55, yaw: -Math.PI / 2 },
  });
  const arcade = { x: x0 + 5.3, z: LOBBY - 0.75 };

  // Gaenge mit Genre-Schildern
  for (let i = 0; i <= gondolas.length; i++) {
    const l = gondolas[i - 1];
    const r = gondolas[i];
    const names = new Map();
    const add = (g, rot) => {
      if (!g) return;
      for (const b of bays) if (!b.feature && b.x === g.x && b.rot === rot && b.title) names.set(b.title, b.dept);
    };
    add(l, Math.PI / 2);
    add(r, -Math.PI / 2);
    if (!names.size) continue;
    const ax = l && r ? (l.x + r.x) / 2 : l ? l.x + (AISLE + BAY_D * 2) / 2 : r.x - (AISLE + BAY_D * 2) / 2;
    aisles.push({ x: ax, names: [...names.keys()], dept: (r && l && r.dept !== l.dept ? l : r || l).dept });
  }

  // Kasse rechts vorn, Hindernisse fuer die Kollision
  const counter = { x: x1 - 3.2, z: LOBBY - 3, w: 3.6, d: 0.8 };
  const colliders = gondolas.map((g) => [g.x - BAY_D, g.x + BAY_D, -g.len - 0.03, 0.03]);
  colliders.push([counter.x - counter.w / 2, counter.x + counter.w / 2, counter.z - counter.d / 2, counter.z + counter.d / 2, 1.0]); // letzter Wert: Hoehe, man kann draufspringen
  colliders.push([x0 + 3.0, x0 + 3.9, LOBBY - 2.9, LOBBY - 2.0, 0.76]); // Grabbelkiste
  for (const b of wlBays) colliders.push(b.x === x0 ? [x0, x0 + BAY_D, b.z - 0.5, b.z + 0.5] : [x1 - BAY_D, x1, b.z - 0.5, b.z + 0.5]);
  if (items.length) colliders.push([mid - wallN - 0.6, mid + wallN + 0.6, room.z0, room.z0 + BAY_D]);

  if (theme) colliders.push([x1 - BAY_D, x1, -3.3, -0.3]);
  colliders.push([mid - 3, mid + 3, lr.z0, lr.z0 + BAY_D], [lr.x0, lr.x0 + BAY_D, lr.z0 + 0.9, lr.z0 + 4.9], [lr.x1 - BAY_D, lr.x1, lr.z0 + 0.9, lr.z0 + 4.9]);
  colliders.push([arcade.x - 0.42, arcade.x + 0.42, arcade.z - 0.36, arcade.z + 0.36]);
  colliders.push([lr.x0, lr.x0 + 0.85, lr.z1 - 1.95, lr.z1 - 0.6], [lr.x1 - 0.85, lr.x1, lr.z1 - 1.8, lr.z1 - 0.5]);
  for (const z of rows) for (const s of [-1, 1]) colliders.push([mid + (s < 0 ? -3.32 : 0.76), mid + (s < 0 ? -0.76 : 3.32), z - 0.24, z + 0.27, 0.98]);
  colliders.push(...archive.colliders, ...wings.flatMap((w) => w.colliders));
  colliders.push([kr.x0 + 1, kr.x1 - 1, kr.z0, kr.z0 + 1.1, 0.35]);
  const spawnAisle = aisles.length ? aisles.reduce((a, b) => (Math.abs(b.x - mid) < Math.abs(a.x - mid) ? b : a)).x : mid;
  return {
    items, wings, passage,
    theme, kino, lager, archive, arcade, zones: [room, kr, lr, ar, ...paths],
    bays, allBays: [...bays, ...wings.flatMap((w) => w.bays)], wlBays, gondolas, aisles, room, counter, colliders, depts, side,
    spawn: { x: spawnAisle, z: LOBBY - 1.6, yaw: 0 },
    totals: { movie: items.filter((i) => i.type === 'movie').length, show: items.filter((i) => i.type === 'show').length },
  };
}

export function fillWatchlist(wlBays, watchlist) {
  wlBays.forEach((b, i) => { b.items = watchlist.slice(i * PER_BAY, (i + 1) * PER_BAY); });
}

// Lokale Position einer Huelle im Regal (Ursprung: Regalrueckwand unten Mitte).
export const COVER_W = 0.165;
export const COVER_H = 0.2475;
export const COVER_T = 0.026;
export const shelfY = (row) => 0.15 + (ROWS - 1 - row) * 0.29;
export function slot(bay, i) {
  // Halb leere Regale ab Augenhoehe fuellen statt ganz oben
  const shift = bay.items.length <= COLS * (ROWS - 1) ? 1 : 0;
  const row = Math.floor(i / COLS) + shift;
  const col = i % COLS;
  const r = Math.sin((bay.x * 12.9 + bay.z * 78.2 + i * 37.7)) * 43758.5;
  const j = r - Math.floor(r) - 0.5; // kleine Unordnung, stabil je Platz
  return { x: (col - (COLS - 1) / 2) * 0.188 + j * 0.008, y: shelfY(row) + 0.012 + COVER_H / 2, z: shelfD(row) - 0.075 - row * 0.012 + j * 0.012, yaw: j * 0.09, tilt: -0.1 - row * 0.075, row };
}
