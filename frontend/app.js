'use strict';

// ---------------- State ----------------
const S = {
  view: 'movies',
  movieKey: null,
  showKey: null,
  sections: [],
  watchlist: new Set(),
  wlCount: 0,
  current: null, // aktuell im Modal
  searching: false, // Suchergebnis statt Raum sichtbar
};
let renderId = 0; // laufende Szene; veraltete Antworten werden verworfen

const PER_SHELF = 8; // Cover pro Regalbrett (Minimum, breiter wenn die Hoehe nicht reicht)
const BATCH = 24; // Nachladegroesse pro Aisle

// ---------------- API ----------------
async function api(path, opts) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts });
  if (!res.ok) {
    const err = new Error('API ' + res.status);
    err.status = res.status;
    try { err.body = await res.json(); } catch (_) {}
    throw err;
  }
  return res.json();
}
function imgUrl(path, w, h, src) {
  if (!path) return null;
  let u = `/api/image?path=${encodeURIComponent(path)}&w=${w}&h=${h}`;
  if (src) u += `&src=${src}`;
  return u;
}
const $ = (s) => document.querySelector(s);
const el = (tag, cls, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
};
let toastT;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.add('hidden'), 2600);
}

// ---------------- Lazy-Bilder ----------------
const imgObserver = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (e.isIntersecting) {
        const node = e.target;
        const url = node.dataset.img;
        if (url) {
          const probe = new Image();
          probe.onload = () => { node.style.backgroundImage = `url("${url}")`; node.classList.add('loaded'); };
          probe.src = url;
        }
        imgObserver.unobserve(node);
      }
    }
  },
  { root: null, rootMargin: '200px' }
);

// ---------------- Aisle Lazy-Load ----------------
const aisleObserver = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (e.isIntersecting) {
        const node = e.target;
        aisleObserver.unobserve(node);
        if (node._load) node._load();
      }
    }
  },
  { root: $('#store'), rootMargin: '400px' }
);

// ---------------- Cover ----------------
function coverEl(item, opts = {}) {
  const c = el('div', 'cover');
  if (item.watched) c.classList.add('watched');
  if (item.plexGuid) c.dataset.guid = item.plexGuid;
  const thumbSrc = item.discover ? 'discover' : null;
  const url = imgUrl(item.thumb, 160, 240, thumbSrc);
  if (url) { c.dataset.img = url; imgObserver.observe(c); }
  // Fallback-Titel, bis Bild geladen ist / falls kein Thumb
  c.appendChild(el('div', 'fallback', escapeHtml(item.title || '')));
  if (item.watched) c.appendChild(el('span', 'check', '✓'));
  if (onWatchlist(item)) c.appendChild(el('span', 'wl-dot', '★'));
  if (item.year) c.appendChild(el('span', 'yr', item.year));
  if (opts.rank) c.appendChild(el('span', 'rank', opts.rank));
  c.addEventListener('click', () => openModal(item));
  return c;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}
function onWatchlist(item) {
  return item.plexGuid ? S.watchlist.has(item.plexGuid) : false;
}

// Stern auf allen sichtbaren Covern eines Titels nachziehen.
function refreshStars(guid) {
  const on = S.watchlist.has(guid);
  document.querySelectorAll(`.cover[data-guid="${CSS.escape(guid)}"]`).forEach((c) => {
    const dot = c.querySelector('.wl-dot');
    if (on && !dot) c.appendChild(el('span', 'wl-dot', '★'));
    else if (!on && dot) dot.remove();
  });
}

// Wie viele Regalbretter passen uebereinander? Der Store scrollt nur horizontal,
// zu hohe Regale wuerden oben aus dem Bild ragen.
function maxShelves(big) {
  const store = $('#store');
  const coverH = parseFloat(getComputedStyle(store).getPropertyValue(big ? '--cover-h-big' : '--cover-h'));
  const free = store.clientHeight - 230; // Decke, Gang-Schild, Fusszeile, Boden
  return Math.max(1, Math.min(4, Math.floor(free / (coverH + 26))));
}

// Verteilt Cover auf Regalbretter.
function shelfUnit(items, opts = {}) {
  const unit = el('div', 'shelf-unit');
  unit._relayout = () => fillShelves(unit, items, opts);
  unit._relayout();
  return unit;
}
function fillShelves(unit, items, opts) {
  const rows = maxShelves(opts.big);
  if (unit._rows === rows) return;
  unit._rows = rows;
  unit.innerHTML = '';
  const perShelf = Math.max(opts.perShelf || PER_SHELF, Math.ceil(items.length / rows));
  for (let i = 0; i < items.length; i += perShelf) {
    const shelf = el('div', 'shelf');
    items.slice(i, i + perShelf).forEach((it, idx) => shelf.appendChild(coverEl(it, opts.ranked ? { rank: '#' + (i + idx + 1) } : {})));
    unit.appendChild(shelf);
    unit.appendChild(el('div', 'shelf-pad'));
  }
}

// ---------------- Aisle ----------------
function makeAisle(title, signClass) {
  const aisle = el('div', 'aisle');
  aisle.appendChild(el('div', 'aisle-sign ' + (signClass || ''), escapeHtml(title)));
  const body = el('div', 'aisle-body');
  aisle.appendChild(body);
  return { aisle, body };
}

function genreAisle(sectionKey, genre, signClass) {
  const { aisle, body } = makeAisle(genre.title, signClass);
  body.appendChild(el('div', 'aisle-count', '…'));
  let offset = 0;
  let total = 0;
  let loading = false;
  const units = el('div', 'aisle-units'); // jede Ladung kommt rechts als neues Regal dazu

  async function loadMore() {
    if (loading) return;
    loading = true;
    try {
      const data = await api(`/api/sections/${sectionKey}/items?genre=${encodeURIComponent(genre.key)}&start=${offset}&size=${BATCH}`);
      total = data.total;
      offset += data.items.length;
      if (data.items.length) units.appendChild(shelfUnit(data.items));
      renderFoot(`${offset} von ${total}`, data.items.length && offset < total ? '+ weitere laden' : null);
    } catch (e) {
      renderFoot('Fehler beim Laden', 'Erneut versuchen');
    } finally {
      loading = false;
    }
  }
  function renderFoot(text, action) {
    const foot = el('div', 'aisle-foot');
    foot.appendChild(el('div', 'aisle-count', text));
    if (action) {
      const more = el('button', 'aisle-more', action);
      more.addEventListener('click', loadMore);
      foot.appendChild(more);
    }
    body.replaceChildren(units, foot);
  }

  aisle._load = loadMore;
  aisleObserver.observe(aisle);
  return aisle;
}

// ---------------- Poster-Saeule ----------------
function posterPillar(item) {
  const pil = el('div', 'poster-pillar');
  const p = el('div', 'poster');
  const url = imgUrl(item.thumb, 200, 300, item.discover ? 'discover' : null);
  if (url) {
    const im = el('div', 'poster-img-wrap');
    const box = el('div', 'cover');
    box.style.width = '100%';
    box.dataset.img = url;
    imgObserver.observe(box);
    box.appendChild(el('div', 'fallback', escapeHtml(item.title || '')));
    p.appendChild(box);
  } else {
    p.appendChild(el('div', 'pfallback', escapeHtml(item.title || '')));
  }
  p.appendChild(el('div', 'poster-tag', '★ ' + escapeHtml(item.title || '')));
  p.addEventListener('click', () => openModal(item));
  pil.appendChild(p);
  return pil;
}

// ---------------- Szenen ----------------
async function renderSection(sectionKey, kind) {
  const id = ++renderId;
  const aisles = $('#aisles');
  aisles.innerHTML = '';
  showLoading(true);
  try {
    // Bestseller-Endcap (nach Bewertung)
    const best = await api(`/api/sections/${sectionKey}/items?sort=audienceRating:desc&size=10`);
    if (id !== renderId) return;
    showLoading(false);

    const endcap = el('div', 'aisle endcap');
    endcap.appendChild(el('div', 'aisle-sign pink', kind === 'show' ? '★ Bestseller Serien' : '★ Bestseller'));
    const ebody = el('div', 'aisle-body');
    ebody.appendChild(shelfUnit(best.items.slice(0, 10), { ranked: true, big: true, perShelf: 5 }));
    endcap.appendChild(ebody);
    aisles.appendChild(endcap);

    // ein paar Zufallsposter an die Wand
    const randomStart = Math.floor(Math.random() * Math.max(1, best.total - 20));
    const rnd = await api(`/api/sections/${sectionKey}/items?start=${randomStart}&size=20`).catch(() => ({ items: [] }));
    const posters = shuffle(rnd.items).slice(0, 3);

    // Genre-Aisles
    const genres = await api(`/api/sections/${sectionKey}/genres`).catch(() => []);
    if (id !== renderId) return;
    const signClasses = ['', 'pink', 'yellow'];
    if (!genres.length) {
      // kein Genre -> ein grosses Regal "Alle"
      aisles.appendChild(genreAisle(sectionKey, { key: '', title: kind === 'show' ? 'Alle Serien' : 'Alle Filme' }, 'yellow'));
    } else {
      genres.forEach((g, i) => {
        aisles.appendChild(genreAisle(sectionKey, g, signClasses[i % 3]));
        // nach jedem 4. Genre ein Poster
        if (posters.length && (i + 1) % 4 === 0) {
          aisles.appendChild(posterPillar(posters.shift() || posters[0]));
        }
      });
      // uebrige Poster ans Ende
      posters.forEach((p) => aisles.appendChild(posterPillar(p)));
    }
    $('#scroll-hint').classList.remove('hidden');
    setTimeout(() => $('#scroll-hint').classList.add('hidden'), 4000);
  } catch (e) {
    if (id !== renderId) return;
    showLoading(false);
    aisles.innerHTML = '';
    aisles.appendChild(el('div', 'aisle-count', 'Fehler: ' + escapeHtml(e.body?.error || e.message)));
  }
}

async function renderWatchlist() {
  const id = ++renderId;
  const aisles = $('#aisles');
  aisles.innerHTML = '';
  showLoading(true);
  try {
    const data = await api('/api/watchlist/items');
    if (id !== renderId) return;
    S.watchlist = new Set(data.items.map((i) => i.plexGuid).filter(Boolean));
    updateWlCount();
    showLoading(false);
    const { aisle, body } = makeAisle('⭐ Meine Merkliste', 'yellow');
    aisle.classList.add('endcap', 'wide');
    if (!data.items.length) {
      body.appendChild(el('div', 'aisle-count', 'Noch nichts auf der Merkliste.'));
    } else {
      body.appendChild(shelfUnit(data.items, { big: true }));
      body.appendChild(el('div', 'aisle-count', data.items.length + ' Titel'));
    }
    aisles.appendChild(aisle);
  } catch (e) {
    if (id !== renderId) return;
    showLoading(false);
    aisles.innerHTML = '';
    aisles.appendChild(el('div', 'aisle-count', 'Fehler: ' + escapeHtml(e.body?.error || e.message)));
  }
}

let searchT;
async function doSearch(q) {
  const aisles = $('#aisles');
  if (!q.trim()) { switchView(S.view, true); return; }
  const id = ++renderId;
  S.searching = true;
  showLoading(false);
  aisles.innerHTML = '';
  $('#store').scrollLeft = 0;
  try {
    const data = await api('/api/search?q=' + encodeURIComponent(q));
    if (id !== renderId) return;
    const { aisle, body } = makeAisle('🔍 "' + q + '"', 'pink');
    aisle.classList.add('endcap', 'wide');
    if (!data.items.length) body.appendChild(el('div', 'aisle-count', 'Keine Treffer.'));
    else body.appendChild(shelfUnit(data.items, { big: true }));
    aisles.appendChild(aisle);
  } catch (e) {
    if (id !== renderId) return;
    aisles.appendChild(el('div', 'aisle-count', 'Suche fehlgeschlagen.'));
  }
}

function shuffle(a) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function showLoading(on) { $('#loading').classList.toggle('hidden', !on); }

// ---------------- View-Wechsel ----------------
function switchView(view, force) {
  if (view === S.view && !force && !S.searching) return;
  clearTimeout(searchT);
  S.view = view;
  S.searching = false;
  document.querySelectorAll('.nav-tab').forEach((t) => t.classList.toggle('active', t.dataset.view === view));
  $('#store').scrollLeft = 0;
  $('#search').value = '';
  if (view === 'movies') renderSection(S.movieKey, 'movie');
  else if (view === 'shows') renderSection(S.showKey, 'show');
  else if (view === 'watchlist') renderWatchlist();
}

// ---------------- Modal ----------------
async function openModal(item) {
  S.current = item;
  const m = $('#modal');
  m.classList.remove('hidden');
  $('#modal-title').textContent = item.title || '…';
  $('#modal-meta').textContent = '';
  $('#modal-badges').innerHTML = '';
  $('#modal-summary').textContent = item.summary || '';
  $('#seasons').classList.add('hidden');
  $('#seasons').innerHTML = '';
  $('#seasons-btn').classList.add('hidden');

  const cover = $('#modal-cover');
  const art = $('#modal-art');
  const cu = imgUrl(item.thumb, 340, 510, item.discover ? 'discover' : null);
  const au = imgUrl(item.art || item.thumb, 900, 500, item.discover ? 'discover' : null);
  cover.style.backgroundImage = cu ? `url("${cu}")` : 'none';
  art.style.backgroundImage = au ? `url("${au}")` : 'none';

  updateWlButton(item);

  // Volle Metadaten nachladen (nur fuer eigene Bibliothek, nicht Discover)
  let full = item;
  if (!item.discover && item.ratingKey) {
    try { full = await api('/api/metadata/' + item.ratingKey); } catch (_) {}
    if (S.current !== item) return; // inzwischen geschlossen oder anderer Titel offen
  }
  renderModalMeta(full);

  if ((full.type === 'show') && full.ratingKey && !full.discover) {
    const btn = $('#seasons-btn');
    btn.classList.remove('hidden');
    btn.onclick = () => loadSeasons(full.ratingKey);
  }
}
function renderModalMeta(full) {
  const meta = [];
  if (full.year) meta.push(full.year);
  if (full.contentRating) meta.push(full.contentRating);
  if (full.duration) meta.push(Math.round(full.duration / 60000) + ' min');
  if (full.type === 'show' && full.childCount) meta.push(full.childCount + ' Staffeln');
  if (full.studio) meta.push(full.studio);
  $('#modal-meta').textContent = meta.join('  ·  ');
  $('#modal-summary').textContent = full.summary || '';
  const badges = $('#modal-badges');
  badges.innerHTML = '';
  const rat = full.audienceRating || full.rating;
  if (rat) badges.appendChild(el('span', 'chip rating', '★ ' + Number(rat).toFixed(1)));
  (full.genres || []).slice(0, 4).forEach((g) => badges.appendChild(el('span', 'chip', escapeHtml(g))));
  if (full.watched) badges.appendChild(el('span', 'chip watched', '✓ gesehen'));
}

async function loadSeasons(ratingKey) {
  const box = $('#seasons');
  box.classList.remove('hidden');
  box.innerHTML = '<div class="aisle-count">Lade Staffeln…</div>';
  try {
    const data = await api('/api/children/' + ratingKey);
    if (S.current?.ratingKey !== ratingKey) return;
    box.innerHTML = '';
    data.items.forEach((se) => {
      const s = el('div', 'season' + (se.watched ? ' watched' : ''));
      const sbox = el('div', 'sbox');
      const u = imgUrl(se.thumb, 180, 270);
      if (u) sbox.style.backgroundImage = `url("${u}")`;
      if (se.watched) sbox.appendChild(el('span', 'scheck', '✓'));
      s.appendChild(sbox);
      s.appendChild(el('div', 'slabel', escapeHtml(se.title || '')));
      box.appendChild(s);
    });
    if (!data.items.length) box.innerHTML = '<div class="aisle-count">Keine Staffeln gefunden.</div>';
  } catch (e) {
    box.innerHTML = '<div class="aisle-count">Fehler beim Laden der Staffeln.</div>';
  }
}

function updateWlButton(item) {
  const btn = $('#wl-toggle');
  const on = onWatchlist(item);
  btn.classList.toggle('on', on);
  btn.textContent = on ? '✓ Auf Merkliste' : '⭐ Auf Merkliste';
  btn.disabled = !item.plexGuid;
  btn.onclick = () => toggleWatchlist(item);
}
async function toggleWatchlist(item) {
  if (!item.plexGuid) { toast('Für diesen Titel nicht möglich'); return; }
  const add = !onWatchlist(item);
  const btn = $('#wl-toggle');
  btn.disabled = true;
  try {
    await api('/api/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plexGuid: item.plexGuid, add }),
    });
    if (add) S.watchlist.add(item.plexGuid);
    else S.watchlist.delete(item.plexGuid);
    item.onWatchlist = add;
    refreshStars(item.plexGuid);
    updateWlCount();
    toast(add ? 'Zur Merkliste hinzugefügt' : 'Von Merkliste entfernt');
  } catch (e) {
    toast('Watchlist-Fehler: ' + (e.body?.error || e.status));
  } finally {
    if (S.current === item) updateWlButton(item);
  }
}
function closeModal() { $('#modal').classList.add('hidden'); S.current = null; }

function updateWlCount() {
  S.wlCount = S.watchlist.size;
  $('#wl-count').textContent = S.wlCount;
}

// ---------------- Auth / Start ----------------
async function boot() {
  try {
    const st = await api('/api/state');
    if (st.loggedIn && st.hasServer) return enterStore(st);
    if (st.loggedIn && !st.hasServer) {
      $('#login-status').textContent = 'Angemeldet, aber kein Plex-Server erreichbar. Prüfe PLEX_SERVER_URL.';
    }
  } catch (_) {}
  showLogin();
}
function showLogin() { $('#login').classList.remove('hidden'); }

async function startLogin() {
  const btn = $('#plex-login-btn');
  btn.disabled = true;
  const status = $('#login-status');
  status.textContent = 'Öffne Plex-Anmeldung…';
  // Fenster direkt im Klick oeffnen, nach dem await blocken es manche Browser als Popup
  const win = window.open('', 'plexauth', 'width=600,height=720');
  try {
    const pin = await api('/api/auth/pin', { method: 'POST' });
    if (win) win.location.href = pin.authUrl;
    status.innerHTML = 'Melde dich im Plex-Fenster an…<br><a target="_blank" rel="noopener">Kein Fenster offen? Hier klicken.</a>';
    status.querySelector('a').href = pin.authUrl;
    const started = Date.now();
    let busy = false;
    const poll = setInterval(async () => {
      if (busy) return; // vorige Abfrage laeuft noch (Server-Suche kann dauern)
      if (Date.now() - started > 1000 * 60 * 5) { clearInterval(poll); status.textContent = 'Zeitüberschreitung. Bitte erneut versuchen.'; btn.disabled = false; return; }
      busy = true;
      try {
        const r = await api('/api/auth/check?id=' + pin.id);
        if (r.authorized) {
          clearInterval(poll);
          if (win && !win.closed) win.close();
          if (!r.hasServer) {
            status.textContent = 'Angemeldet, aber kein Plex-Server gefunden/erreichbar.';
            btn.disabled = false;
            return;
          }
          const st = await api('/api/state');
          enterStore(st);
        }
      } catch (_) {
      } finally {
        busy = false;
      }
    }, 2000);
  } catch (e) {
    if (win) win.close();
    status.textContent = 'Fehler: ' + (e.body?.error || e.message);
    btn.disabled = false;
  }
}

async function enterStore(st) {
  $('#login').classList.add('hidden');
  $('#hud').classList.remove('hidden');
  $('#store').classList.remove('hidden');
  $('#user-name').textContent = st.user?.username || '';
  showLoading(true);
  try {
    // Watchlist + Sektionen laden
    const [wl, sections] = await Promise.all([
      api('/api/watchlist').catch(() => { toast('Merkliste konnte nicht geladen werden'); return { guids: [] }; }),
      api('/api/sections'),
    ]);
    S.watchlist = new Set(wl.guids || []);
    updateWlCount();
    S.sections = sections;
    S.movieKey = (sections.find((s) => s.type === 'movie') || {}).key;
    S.showKey = (sections.find((s) => s.type === 'show') || {}).key;

    // Tabs ausblenden, die es nicht gibt
    if (!S.movieKey) document.querySelector('[data-view="movies"]').classList.add('hidden');
    if (!S.showKey) document.querySelector('[data-view="shows"]').classList.add('hidden');

    if (S.movieKey) switchView('movies', true);
    else if (S.showKey) switchView('shows', true);
    else { showLoading(false); $('#aisles').appendChild(el('div', 'aisle-count', 'Keine Film- oder Serien-Bibliothek gefunden.')); }
  } catch (e) {
    showLoading(false);
    toast('Fehler beim Laden: ' + (e.body?.error || e.message));
  }
}

// ---------------- Events ----------------
$('#plex-login-btn').addEventListener('click', startLogin);
$('#logout').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' }).catch(() => {});
  location.reload();
});
document.querySelectorAll('.nav-tab').forEach((t) => t.addEventListener('click', () => switchView(t.dataset.view)));
$('#modal-close').addEventListener('click', closeModal);
$('.modal-backdrop') && $('#modal').querySelector('.modal-backdrop').addEventListener('click', closeModal);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
$('#search').addEventListener('input', (e) => {
  clearTimeout(searchT);
  const q = e.target.value;
  searchT = setTimeout(() => doSearch(q), 400);
});

// Horizontales Scrollen per Mausrad. Das Ziel wird aufsummiert, sonst verschluckt
// das weiche Scrollen schnelle Raddrehungen.
let wheelTarget = null;
let wheelT;
$('#store').addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
  e.preventDefault();
  const store = $('#store');
  const max = store.scrollWidth - store.clientWidth;
  wheelTarget = Math.max(0, Math.min(max, (wheelTarget ?? store.scrollLeft) + e.deltaY));
  store.scrollTo({ left: wheelTarget, behavior: 'smooth' });
  clearTimeout(wheelT);
  wheelT = setTimeout(() => { wheelTarget = null; }, 250);
}, { passive: false });

// Regale neu aufteilen, wenn sich die Fensterhoehe aendert
let resizeT;
window.addEventListener('resize', () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => document.querySelectorAll('.shelf-unit').forEach((u) => u._relayout()), 150);
});

boot();
