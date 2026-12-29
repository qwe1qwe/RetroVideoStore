import { Store } from './store.js';
import { canLockKeys } from './controls.js';
import { DEPT, BAY_D } from './layout.js';
import { coverUrl } from './covers.js';
import { Net } from './net.js';
import { Sound } from './sound.js';
import { Pad, moveFocus } from './gamepad.js';
import { Kino, hms } from './kino.js';

const $ = (s) => document.querySelector(s);
const S = { items: [], byGuid: new Map(), watch: [], guids: new Set(), item: null, panel: null, seen: false };
let store;
let net;
const sound = new Sound();

async function api(path, opts) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || 'HTTP ' + res.status), { status: res.status });
  return body;
}
function node(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k) => k != null));
  return e;
}
let toastT;
function toast(msg) {
  $('#toast').textContent = msg;
  $('#toast').hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => { $('#toast').hidden = true; }, 3200);
}
const onWatchlist = (it) => !!it.plexGuid && S.guids.has(it.plexGuid);

// ---------------- Laden ----------------
function makeStore() {
  try {
    store = new Store($('#view'), {
      onHover: showLabel,
      onTake: (item) => { sound.take(); showDetail(item); },
      // Liefert true, wenn eine Verbindung besteht und der Server uebernimmt
      onTv: (m) => { if (net?.ws?.readyState !== 1) return false; if (m) net.send(m); return true; },
      onDoor: (to) => travel(to),
      onProgram: () => openPanel('film'),
      onZoom: (on) => document.body.classList.toggle('zoom', on),
      onQuiz: () => openPanel('quiz'),
      onPet: () => sound.purr(),
      onTicket: (day) => net.send({ t: 'ticket', day }),
      onBoard: () => openPanel('wishes'),
      onFrame: (c) => {
        if (!S.inside) return;
        sound.walk(c.walked, c.z < 2.4);
        net.position(performance.now(), c, S.item?.ratingKey, store.extras.inArchive && store.plan.archive.back);
        const now = performance.now();
        pad.update(Math.min(0.05, (now - padLast) / 1000), now);
        padLast = now;
      },
      onLockChange: (locked) => { document.body.classList.toggle('locked', locked); if (locked) document.activeElement?.blur(); updateResume(); },
    });
  } catch (_) {
    $('#login-text').textContent = 'Der Laden braucht WebGL. Bitte die Hardwarebeschleunigung im Browser aktivieren oder einen anderen Browser nehmen.';
    return false;
  }
  store.sound = sound;
  store.kino = new Kino({
    sound,
    api: (path, body) => post(path, body),
    onChange: onFilmChange,
    onFail: (msg) => toast(msg),
  });
  store.controls.onPunch = () => (labelled?.tv ? store.muteTv() : punch());
  if (store.controls.touch) store.hintKey = '';
  if (store.controls.touch) document.body.classList.add('touch');
  store.controls.bindStick($('#stick'), $('#stick i'));
  return true;
}
// Kulisse hinter dem Login: ein Laden voller erfundener Huellen
function buildBackdrop() {
  const genres = ['Action', 'Abenteuer', 'Drama', 'Fantasy', 'Horror', 'Komödie', 'Krimi', 'Thriller'];
  const items = Array.from({ length: 1400 }, (_, i) => ({ type: 'movie', title: `Film ${(i * 7919) % 1400}`, genres: [genres[i % 8]] }));
  store.build(items, [], () => false);
  store.tour = true;
}
function updateResume() {
  const c = store.controls;
  $('#resume').hidden = !S.inside || c.pad || c.noLock || c.locked || !!S.item || !!S.panel;
}
function resume() {
  store.controls.enabled = true;
  store.controls.lock();
  updateResume();
}
let labelled;
function showLabel(item) {
  if (item === labelled) return;
  labelled = item;
  const l = $('#label');
  l.hidden = !item;
  document.body.classList.toggle('aiming', !!item);
  document.body.classList.toggle('at-tv', !!item?.tv);
  $('[data-do=take]').textContent = item?.tv ? 'Nächster' : 'Nehmen';
  if (item) l.replaceChildren(item.title || '', node('small', { textContent: item.sub || [item.year, (item.genres || [])[0], item.watched && 'gesehen'].filter(Boolean).join('  ·  ') }));
}
async function travel(spot) {
  $('#fade').classList.add('on');
  await new Promise((r) => setTimeout(r, 240));
  store.moveTo(spot);
  $('#fade').classList.remove('on');
}

// ---------------- Detailansicht ----------------
async function showDetail(item) {
  S.item = item;
  showLabel(null);
  updateResume();
  $('#detail').hidden = false;
  $('#detail').scrollTop = 0;
  $('#d-seasons').replaceChildren();
  $('#d-people').textContent = '';
  fill(item);
  const link = plexLink(item);
  $('#d-kino').hidden = !item.ratingKey || item.discover;
  $('#d-plex').hidden = !link;
  if (link) $('#d-plex').href = link;
  const shelf = store.find(item);
  $('#d-show').hidden = !shelf || !net.peers.size;
  $('#d-shelf').hidden = !shelf || !store.held?.loose;
  if (item.discover || !item.ratingKey) return;
  try {
    const full = await api('/api/metadata/' + item.ratingKey);
    if (S.item !== item) return;
    fill({ ...item, ...full });
    store.drawBack({ ...item, ...full });
    const people = [];
    if (full.directors?.length) people.push('Regie: ' + full.directors.join(', '));
    if (full.roles?.length) people.push('Mit ' + full.roles.slice(0, 5).join(', '));
    $('#d-people').textContent = people.join('. ');
  } catch (_) { /* Grunddaten stehen schon da */ }
  if (item.type !== 'show') return;
  try {
    const { items } = await api('/api/children/' + item.ratingKey);
    if (S.item !== item) return;
    $('#d-seasons').replaceChildren(...items.map((s) => {
      const i = node('i');
      const u = coverUrl(s, 180, 270);
      if (u) i.style.backgroundImage = `url("${u}")`;
      return node('figure', { className: s.watched ? 'seen' : '' }, i, s.title || '', node('br'), node('span', { className: 'meta', textContent: s.leafCount ? `${s.viewedLeafCount || 0} von ${s.leafCount} gesehen` : '' }));
    }));
  } catch (_) { toast('Staffeln konnten nicht geladen werden'); }
}
function fill(it) {
  const rating = it.audienceRating || it.rating;
  $('#d-title').textContent = it.title || '';
  $('#d-meta').textContent = [
    it.year,
    it.type === 'show' ? it.childCount && `${it.childCount} ${it.childCount === 1 ? 'Staffel' : 'Staffeln'}` : it.duration && Math.round(it.duration / 60000) + ' Min.',
    it.contentRating,
    rating && `Bewertung ${Number(rating).toLocaleString('de', { maximumFractionDigits: 1 })}`,
  ].filter(Boolean).join('  ·  ');
  const seen = $('#d-seen'), some = it.type === 'show' && it.viewedLeafCount > 0;
  seen.hidden = !it.watched && !some;
  seen.classList.toggle('part', !it.watched);
  seen.textContent = it.watched ? '✓ Gesehen' : `${it.viewedLeafCount} von ${it.leafCount} Folgen gesehen`;
  $('#d-genres').textContent = (it.genres || []).join(', ');
  $('#d-summary').textContent = it.summary || '';
  watchButton();
}
// Seite des Titels in Plex Web; Merklisten-Titel ohne eigene Datei fuehren zu Plex Discover
function plexLink(it) {
  const page = (where, id) => `https://app.plex.tv/desktop/#!/${where}/details?key=${encodeURIComponent('/library/metadata/' + id)}`;
  if (it.ratingKey && S.serverId) return page('server/' + S.serverId, it.ratingKey);
  const global = /^plex:\/\/(?:movie|show)\/([a-f0-9]+)$/i.exec(it.plexGuid || '')?.[1];
  return global ? page('provider/tv.plex.provider.discover', global) : null;
}
function watchButton() {
  const b = $('#d-watch');
  b.disabled = !S.item?.plexGuid;
  b.textContent = !S.item?.plexGuid ? 'Nicht vormerkbar' : onWatchlist(S.item) ? 'Von Merkliste nehmen' : 'Auf die Merkliste';
}
function closeDetail(relock) {
  if (!S.item) return;
  S.item = null;
  $('#detail').hidden = true;
  store.putBack();
  sound.put();
  store.controls.enabled = true;
  if (relock) store.controls.lock();
  updateResume();
}
async function toggleWatch() {
  const item = S.item;
  if (!item?.plexGuid || $('#d-watch').disabled) return;
  const add = !onWatchlist(item);
  $('#d-watch').disabled = true;
  try {
    await api('/api/watchlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plexGuid: item.plexGuid, add }) });
    S.watch = add ? [item, ...S.watch] : S.watch.filter((w) => w.plexGuid !== item.plexGuid);
    setWatch();
    store.updateWatchlist(S.watch, item.plexGuid);
    toast(add ? 'Steht jetzt auf deiner Merkliste' : 'Von der Merkliste genommen');
  } catch (_) {
    toast('Plex hat die Änderung nicht angenommen. Bitte noch einmal versuchen.');
  }
  watchButton();
}
function setWatch() {
  S.guids = new Set(S.watch.map((w) => w.plexGuid).filter(Boolean));
  $('#wl-count').textContent = S.watch.length;
}

// ---------------- Suche und Ladenplan ----------------
function openPanel(name) {
  if (!S.inside) return;
  if (S.item) closeDetail(false);
  if (S.panel) closePanel(false); // meldet auch vom Quiz ab
  S.panel = name;
  store.controls.enabled = false;
  store.controls.unlock();
  $('#panel').hidden = false;
  // Genau ein Fenster zeigen, alle anderen ausblenden
  document.querySelectorAll('.sheet > [id^="p-"]').forEach((p) => { p.hidden = p.id !== 'p-' + name; });
  updateResume();
  if (name === 'quiz') { $('#quiz-info').textContent = 'Gleich geht es los'; $('#quiz-img').removeAttribute('src'); drawQuiz(); net.send({ t: 'quizjoin' }); return; }
  if (name === 'film') { program = null; drawFilm(); filmSearch(); if (!store.controls.touch && !store.controls.pad && !film()) $('#film-q').focus(); }
  else if (name === 'servers') drawServers();
  else if (name === 'people') drawPeople();
  else if (name === 'wishes') { $('#wish-q').value = ''; searchWish(); drawWishes(); if (!store.controls.touch) $('#wish-q').focus(); }
  else if (name === 'search') { $('#q').focus(); $('#q').select(); runSearch(); }
  else drawPlan();
}
function closePanel(relock) {
  if (!S.panel) return;
  if (S.panel === 'quiz') { net.send({ t: 'quizleave' }); quiz = null; }
  S.panel = null;
  $('#panel').hidden = true;
  document.activeElement?.blur();
  store.controls.enabled = true;
  if (relock) store.controls.lock();
  updateResume();
}
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss');
function runSearch() {
  const q = norm($('#q').value.trim());
  const list = $('#results');
  if (!q) { list.replaceChildren(node('li', { className: 'none', textContent: `${S.items.length.toLocaleString('de')} Titel im Laden` })); return; }
  const hits = [];
  for (const it of S.items) {
    const t = (it.norm ??= norm(it.title));
    const p = t.indexOf(q);
    if (p >= 0) hits.push([p === 0 ? 0 : t[p - 1] === ' ' ? 1 : 2, it]);
  }
  hits.sort((a, b) => a[0] - b[0] || a[1].title.localeCompare(b[1].title, 'de'));
  const rows = hits.slice(0, 60).map(([, it]) => {
    const u = coverUrl(it, 88, 132);
    return node('li', {}, node('button', { onclick: () => goToItem(it) },
      u ? node('img', { src: u, loading: 'lazy', alt: '' }) : node('span', { className: 'ph' }),
      node('span', {}, node('b', { textContent: it.title }), node('small', { textContent: [it.year, it.type === 'show' ? 'Serie' : 'Film', (it.genres || [])[0], wingOf(it)].filter(Boolean).join('  ·  ') }))));
  });
  if (!rows.length) rows.push(node('li', { className: 'none', textContent: 'Diesen Titel gibt es in deiner Bibliothek nicht.' }));
  else if (hits.length > 60) rows.push(node('li', { className: 'none', textContent: `und ${hits.length - 60} weitere, bitte genauer suchen` }));
  list.replaceChildren(...rows);
}
function goToItem(it) {
  const f = store.find(it);
  closePanel(true);
  if (f) travel(store.spotFor(f.bay, f.i));
}
function goToBay(bay) {
  closePanel(true);
  travel(store.spotFor(bay));
}
let mapScale;
// Ausschnitt des Plans: Hauptraum samt Abteilungen (gesperrte nur angedeutet)
function planArea() {
  const { room, wings, passage } = store.plan, rooms = [room, ...(passage ? [passage] : []), ...wings.map((w) => (w.closed ? { ...w.room, z0: w.room.z1 - 5, closed: true } : w.room))];
  return { rooms, x0: room.x0, x1: Math.max(...rooms.map((r) => r.x1)), z0: Math.min(...rooms.map((r) => r.z0)), z1: room.z1 };
}
const planBays = () => store.plan.allBays.filter((b) => !b.annex || b.wing);
function drawPlan() {
  const room = planArea(), { counter, depts, theme, kino } = store.plan;
  const bays = planBays();
  const c = $('#map'), W = room.x1 - room.x0, D = room.z1 - room.z0;
  const width = c.clientWidth || 860, dpr = devicePixelRatio || 1;
  const k = Math.min(width / W, 420 / D);
  const ox = (width - W * k) / 2;
  mapScale = { k, ox };
  c.style.height = D * k + 'px';
  c.width = width * dpr;
  c.height = D * k * dpr;
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  const X = (x) => ox + (x - room.x0) * k, Z = (z) => (z - room.z0) * k;
  for (const r of room.rooms) {
    g.fillStyle = r.closed ? '#b9bfcd' : '#fffdf6'; g.fillRect(X(r.x0), Z(r.z0), (r.x1 - r.x0) * k, (r.z1 - r.z0) * k);
    if (r.closed) { g.fillStyle = '#5b6275'; g.font = "600 12px 'Barlow Condensed'"; g.textAlign = 'center'; g.fillText('Geschlossen', X((r.x0 + r.x1) / 2), Z((r.z0 + r.z1) / 2) + 4, (r.x1 - r.x0) * k - 4); }
  }
  for (const b of bays) {
    g.fillStyle = b.items.length ? DEPT[b.dept].bg : '#cfd4e2';
    const s = Math.sin(b.rot), d = BAY_D * k;
    if (Math.abs(s) > 0.5) g.fillRect(s > 0 ? X(b.x) : X(b.x) - d, Z(b.z - 0.5) + 0.5, d - 0.7, k - 0.8);
    else g.fillRect(X(b.x - 0.5) + 0.5, Z(b.z), k - 0.8, d);
  }
  g.fillStyle = '#8b93a8'; g.fillRect(X(counter.x - counter.w / 2), Z(counter.z - counter.d / 2), counter.w * k, counter.d * k);
  const p = store.controls;
  g.save();
  g.translate(X(p.x), Z(p.z));
  g.rotate(-p.yaw);
  g.fillStyle = '#161a28';
  g.beginPath(); g.moveTo(0, -10); g.lineTo(7, 8); g.lineTo(-7, 8); g.fill();
  g.restore();
  const box = $('#genres');
  box.replaceChildren();
  const to = (dept) => () => goToBay(bays.find((b) => b.dept === dept && !b.wing));
  box.append(node('h3', { textContent: 'Besonderes' }), node('div', {},
    theme ? node('button', { onclick: to('theme') }, 'Thema der Woche', node('span', { textContent: theme.title })) : '',
    node('button', { onclick: to('fresh') }, 'Neu eingetroffen'), node('button', { onclick: to('best') }, 'Bestbewertet'),
    node('button', { onclick: () => { closePanel(true); travel(kino.spawn); } }, 'Kino'),
    node('button', { onclick: () => { closePanel(true); travel(store.plan.archive.spawn); } }, 'Meine Sammlung'),
    node('button', { onclick: () => { closePanel(true); travel({ x: store.plan.arcade.x, z: store.plan.arcade.z - 1.6, yaw: Math.PI }); } }, 'Filmquiz')));
  for (const d of depts) {
    box.append(node('h3', { textContent: `${DEPT[d.dept].name}: ${d.total.toLocaleString('de')}` }),
      node('div', {}, ...d.groups.map((gr) => node('button', { onclick: () => goToBay(bays.find((b) => !b.feature && b.dept === d.dept && b.title === gr.title)) },
        gr.title, node('span', { textContent: gr.list.length.toLocaleString('de') })))));
  }
  for (const f of store.plan.wings) {
    if (f.closed) continue;
    box.append(node('h3', { textContent: `${f.title}: ${f.total.toLocaleString('de')}` }),
      node('div', {}, ...f.groups.map((gr) => node('button', { onclick: () => goToBay(f.bays.find((b) => !b.feature && b.title === gr.title)) },
        gr.title, node('span', { textContent: gr.list.length.toLocaleString('de') })))));
  }
}
$('#map').addEventListener('click', (e) => {
  const room = planArea(), bays = planBays();
  const x = (e.offsetX - mapScale.ox) / mapScale.k + room.x0, z = e.offsetY / mapScale.k + room.z0;
  const mid = (b) => Math.hypot(b.x + (Math.sin(b.rot) * BAY_D) / 2 - x, b.z + (Math.cos(b.rot) * BAY_D) / 2 - z);
  goToBay(bays.reduce((a, b) => (mid(b) < mid(a) ? b : a)));
});

// ---------------- Anmeldung ----------------
async function boot() {
  await Promise.all(['800 italic 40px "Barlow Condensed"', '600 20px "Barlow Condensed"'].map((f) => document.fonts.load(f))).catch(() => {});
  if (!makeStore()) return;
  buildBackdrop();
  try {
    const st = await api('/api/state');
    if (st.loggedIn && st.hasServer) return enter();
    if (st.loggedIn) {
      if (await askServer('Dein Laden ist gerade nicht erreichbar. Willst du in einen anderen?')) return;
      $('#login-status').textContent = 'Angemeldet, aber dein Plex-Server ist nicht erreichbar. Prüfe PLEX_SERVER_URL.';
    }
  } catch (_) {
    $('#login-status').textContent = 'Der Store-Server antwortet nicht. Bitte Seite neu laden.';
  }
  $('#plex-login-btn').hidden = false;
}
// ---------------- Laden waehlen ----------------
const loadServers = async () => (await api('/api/servers')).servers;
function serverList(servers, done) {
  return servers.map((r) => {
    const info = [r.owned ? 'dein Server' : r.owner ? 'von ' + r.owner : 'freigegeben', r.people && `${r.people} gerade im Laden`].filter(Boolean).join('  ·  ');
    const b = node('button', { className: 'btn', textContent: r.current && S.inside ? 'Hier bist du' : 'Betreten', disabled: r.current && S.inside });
    b.onclick = async () => {
      b.disabled = true;
      b.textContent = 'Moment …';
      try {
        await api('/api/server', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: r.id }) });
        done();
      } catch (_) {
        b.disabled = false;
        b.textContent = 'Betreten';
        toast(`„${r.name}“ ist gerade nicht erreichbar`);
      }
    };
    return node('li', {}, node('span', {}, node('b', { textContent: r.name }), node('small', { textContent: info })), b);
  });
}
// Vor dem Betreten: true, wenn es etwas zu waehlen gibt
async function askServer(text) {
  const servers = await loadServers().catch(() => []);
  if (servers.length < 2) return false;
  $('#plex-login-btn').hidden = true;
  $('#login-status').textContent = text;
  $('#login-servers').replaceChildren(...serverList(servers, () => { $('#login-servers').replaceChildren(); enter(); }));
  return true;
}
// ---------------- Weitere Abteilungen ----------------
const wingOf = (it) => { const l = S.libs?.get(it.lib); return l && !l.main ? l.title : null; };
const wingAt = (p) => store.plan.wings.find(({ room: r }) => p.x > r.x0 && p.x < r.x1 && p.z > r.z0 && p.z < r.z1);
async function drawServers() {
  $('#servers').replaceChildren(node('li', { className: 'none', textContent: 'Läden werden gesucht' }));
  try {
    $('#servers').replaceChildren(...serverList(await loadServers(), () => location.reload()));
  } catch (_) {
    $('#servers').replaceChildren(node('li', { className: 'none', textContent: 'Plex ist gerade nicht erreichbar.' }));
  }
}

async function startLogin() {
  const btn = $('#plex-login-btn'), status = $('#login-status');
  btn.disabled = true;
  status.textContent = 'Plex-Anmeldung wird geöffnet';
  // Fenster direkt im Klick oeffnen, nach dem await blocken es manche Browser als Popup
  const win = window.open('', 'plexauth', 'width=600,height=720');
  const stop = (msg) => { clearInterval(poll); btn.disabled = false; status.textContent = msg; };
  let poll;
  try {
    const pin = await api('/api/auth/pin', { method: 'POST' });
    if (win) win.location.href = pin.authUrl;
    status.replaceChildren('Bitte im Plex-Fenster anmelden. ', node('a', { href: pin.authUrl, target: '_blank', rel: 'noopener', textContent: 'Kein Fenster offen?' }));
    const started = Date.now();
    let busy = false;
    poll = setInterval(async () => {
      if (busy) return; // vorige Abfrage laeuft noch (Server-Suche kann dauern)
      if (Date.now() - started > 5 * 60 * 1000) return stop('Die Anmeldung ist abgelaufen. Bitte noch einmal versuchen.');
      busy = true;
      try {
        const r = await api('/api/auth/check?id=' + pin.id);
        if (r.authorized) {
          win?.close();
          stop('');
          if (await askServer('Welchen Laden willst du betreten?')) return;
          if (r.hasServer) await enter();
          else status.textContent = 'Angemeldet, aber kein Plex-Server gefunden oder erreichbar.';
        }
      } catch (e) {
        if (e.status === 404) stop('Die Anmeldung ist abgelaufen. Bitte noch einmal versuchen.');
      } finally {
        busy = false;
      }
    }, 2000);
  } catch (_) {
    win?.close();
    stop('Plex ist gerade nicht erreichbar. Bitte noch einmal versuchen.');
  }
}
async function enter() {
  const btn = $('#plex-login-btn');
  btn.hidden = true;
  $('#login-status').textContent = 'Die Regale werden eingeräumt';
  try {
    const [st, lib, wl] = await Promise.all([
      api('/api/state'),
      api('/api/library'),
      api('/api/watchlist/items').catch(() => { toast('Die Merkliste konnte nicht geladen werden'); return { items: [] }; }),
    ]);
    const { areas } = await api('/api/areas').catch(() => ({ areas: [] }));
    S.serverId = st.serverId;
    S.me = (st.user?.username || 'Gast').split('@')[0];
    S.items = lib.items;
    S.libs = new Map(lib.libs.map((l) => [l.key, l]));
    // Steht ein Titel in mehreren Bibliotheken, zaehlt der Hauptraum
    S.byGuid = new Map(S.items.filter((i) => i.plexGuid).reverse().map((i) => [i.plexGuid, i]));
    // Vorgemerkte Titel aus der eigenen Bibliothek mit deren Daten zeigen
    S.watch = wl.items.map((w) => S.byGuid.get(w.plexGuid) || w);
    setWatch();
    if (!S.items.length) throw new Error('empty');
    store.build(S.items, S.watch, onWatchlist, st.server, lib.libs, areas);
  } catch (e) {
    $('#login-status').textContent = e.message === 'empty' ? 'In deinem Plex gibt es keine Film- oder Serien-Bibliothek.' : 'Deine Bibliothek konnte nicht geladen werden. Läuft dein Plex-Server?';
    btn.textContent = 'Neu anmelden';
    const text = $('#login-status').textContent;
    await askServer(text + ' Du kannst auch einen anderen Laden wählen.');
    btn.hidden = false;
    return;
  }
  store.tour = false;
  S.byKey = new Map(S.items.map((i) => [i.ratingKey, i]));
  startNet();
  loadWishes();
  loadServers().then((l) => { $('#switch').hidden = l.length < 2; }).catch(() => {});
  S.inside = true;
  store.controls.enabled = true;
  document.body.classList.add('inside');
  $('#login').hidden = true;
  $('#ui').hidden = false;
  updateResume();
}

// ---------------- Zusammen im Laden ----------------
let follow = null; // letzter Fingerzeig, G springt hin
function startNet() {
  net = new Net({
    onPos: (p) => store.peer(p, S.byKey.get(p.pos.h)),
    onJoin: (p) => { sound.bell(); toast(`${p.name} kommt herein`); },
    onLeave: (p, silent) => { store.peerGone(p); if (!silent) toast(`${p.name} ist gegangen`); if (S.panel === 'people') drawPeople(); },
    onWave: (p) => { store.peerWave(p); sound.ping(); toast(`${p.name} winkt dir zu`); },
    onPoint: (p, k) => {
      const item = S.byKey.get(k);
      if (!item) return; // steht nicht in der eigenen Bibliothek
      follow = item;
      store.peerPoint(p, item);
      sound.ping();
      showPoint(`${p.name} zeigt auf „${item.title}“`);
    },
    onWishes: (m) => {
      loadWishes();
      if (m.fresh && m.name) toast(`${m.name} sucht „${m.title}“`);
    },
    onPunch,
    onTv: (m) => store.setTrailer(m),
    onGame,
    onFilm: (m) => store.kino.set(m),
    onPop: (p) => { if (p.pos) { store.extras.throwPop({ x: p.pos.x, y: p.pos.e + p.pos.l, z: p.pos.z, yaw: p.pos.y, pitch: p.pos.p }); sound.pop(); } },
    onCount: (n) => {
      if (!$('#roster').hidden) drawRoster(); document.body.classList.toggle('company', n > 1); $('#people-count').textContent = n; if (S.panel === 'people') drawPeople(); },
  });
  net.connect();
}
let pointT;
function showPoint(text) {
  $('#point span').textContent = text;
  $('#point').hidden = false;
  clearTimeout(pointT);
  pointT = setTimeout(() => { $('#point').hidden = true; follow = null; }, 20000);
}
function goToPoint() {
  if (!follow) return;
  const f = store.find(follow);
  $('#point').hidden = true;
  follow = null;
  if (S.item) closeDetail(true);
  if (S.panel) closePanel(true);
  if (f) travel(store.spotFor(f.bay, f.i));
}
function wave() {
  if (!net.peers.size) { toast('Gerade ist niemand anderes im Laden'); return; }
  net.send({ t: 'wave' });
  toast('Du winkst');
}
function pointAt(item) {
  if (!item?.ratingKey || !S.byKey.has(item.ratingKey)) { toast('Ziele zuerst auf eine Hülle'); return; }
  if (!net.peers.size) { toast('Gerade ist niemand anderes im Laden'); return; }
  net.send({ t: 'point', k: item.ratingKey });
  store.mark(item);
  toast(`Du zeigst auf „${item.title}“`);
}
// ---------------- Boxen ----------------
let nextPunch = 0;
function punch() {
  const now = performance.now(), c = store.controls;
  if (!S.inside || S.item || S.panel || c.floored || now < nextPunch) return;
  nextPunch = now + 420;
  store.setHover(null);
  store.swing();
  sound.swing();
  net.send({ t: 'punch', to: store.punchTarget() });
  store.punchClerk();
}
function onPunch(m, from, victim) {
  if (from) store.people.get(from.id)?.punch();
  if (!m.to) return;
  if (m.to !== net.id) {
    if (!victim) return;
    store.people.get(victim.id)?.hit(m.ko);
    if (m.id === net.id) {
      sound.hit(); pad.rumble(0.35, 90);
      if (m.ko) toast(`K. o.! ${victim.name} liegt am Boden`);
    } else sound.hit(0.4);
    return;
  }
  // Selbst getroffen
  sound.hit(1.2);
  pad.rumble(m.ko ? 1 : 0.7, m.ko ? 600 : 180);
  try { navigator.vibrate?.(m.ko ? [120, 60, 300] : 70); } catch (_) { /* egal */ }
  store.struck(m.ko);
  if (m.ko) {
    if (S.item) closeDetail(false);
    if (S.panel) closePanel(false);
    toast(`${from?.name || 'Jemand'} hat dich umgehauen`);
  }
  if (from?.pos && store.controls.enabled) {
    const c = store.controls, dx = c.x - from.pos.x, dz = c.z - from.pos.z, d = Math.hypot(dx, dz) || 1;
    c.knock(dx / d, dz / d, m.ko ? 6 : 4, m.ko);
  }
}

// ---------------- Popcorn, Ticket, Filmquiz ----------------
let nextPop = 0;
function throwPop() {
  const now = performance.now(), c = store.controls;
  if (!S.inside || S.item || S.panel || now < nextPop) return;
  nextPop = now + 320;
  store.extras.throwPop({ x: c.x, y: c.eye + c.lift, z: c.z, yaw: c.yaw, pitch: c.pitch });
  sound.pop();
  if (!store.extras.inArchive) net.send({ t: 'pop' });
}
let quiz = null;
function onGame(m) {
  if (m.t === 'ticket') {
    store.extras.ticket(m);
    if (!m.by) return;
    sound.good();
    toast(m.id === net.id ? `Goldenes Ticket gefunden! +${m.points} Punkte` : `${m.by} hat das goldene Ticket gefunden`);
  } else if (m.t === 'quizscores') drawScores(m.scores);
  else if (m.t === 'quiz') {
    quiz = m.none ? null : { ...m, until: performance.now() + m.left, wrong: new Set() };
    $('#quiz-info').textContent = m.none ? 'Für das Quiz braucht der Laden mindestens acht Filme mit Cover. Falls du welche hast, lade die Seite neu.' : 'Welcher Film ist das?';
    drawQuiz();
  } else if (m.t === 'quizlevel' && quiz?.q === m.q) { quiz.level = m.level; quizImage(); }
  else if (m.t === 'quizwrong' && quiz?.q === m.q) { quiz.wrong.add(m.i); quiz.locked = true; sound.bad(); $('#quiz-info').textContent = 'Leider falsch. Nächste Runde, neues Glück!'; drawQuiz(); }
  else if (m.t === 'quizend' && quiz?.q === m.q) {
    quiz.answer = m.answer; quiz.locked = true;
    const me = m.id && m.id === net.id;
    if (me) { sound.good(); pad.rumble(0.4, 150); }
    $('#quiz-info').textContent = me ? `Richtig! +${m.points} ${m.points === 1 ? 'Punkt' : 'Punkte'}` : m.by ? `${m.by} war schneller` : 'Niemand hat es erraten';
    const item = S.byKey.get(m.k), url = item && coverUrl(item, 400, 600);
    if (url) { $('#quiz-img').classList.remove('raw'); $('#quiz-img').src = url; }
    drawQuiz();
    drawScores(m.scores);
  }
}
function quizImage() {
  const img = new Image(), q = quiz.q, src = `/api/quiz/${q}?s=${quiz.level}`;
  // Selbst noch einmal verkleinern, falls Plex das Bild groesser liefert als verlangt
  const w = [10, 18, 32, 64][quiz.level] || 64;
  img.onload = () => {
    if (quiz?.q !== q || quiz.answer != null) return;
    const c = Object.assign(document.createElement('canvas'), { width: w, height: Math.round(w * 1.5) }), g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    $('#quiz-img').classList.add('raw');
    $('#quiz-img').src = c.toDataURL();
  };
  img.src = src;
}
function answerQuiz(i) {
  if (!quiz || quiz.locked || i >= quiz.options.length) return;
  net.send({ t: 'quizanswer', q: quiz.q, i });
}
function drawQuiz() {
  const box = $('#quiz-options');
  if (!quiz) { box.replaceChildren(); return; }
  if (quiz.answer == null && !quiz.locked) quizImage();
  box.replaceChildren(...quiz.options.map((t, i) => node('button', {
    className: 'btn' + (quiz.answer === i ? ' right' : quiz.wrong.has(i) ? ' wrong' : ''), disabled: !!quiz.locked, onclick: () => answerQuiz(i),
  }, node('kbd', { textContent: i + 1 }), t)));
}
function drawScores(list) {
  $('#quiz-scores').replaceChildren(...(list.length ? list.map((u) => node('li', {}, node('b', { textContent: u.name }), node('span', { textContent: `${u.points} ${u.points === 1 ? 'Punkt' : 'Punkte'}${u.tickets ? `  ·  ${u.tickets}× goldenes Ticket` : ''}` })))
    : [node('li', { className: 'none', textContent: 'Noch keine Punkte. Sei die oder der Erste!' })]));
}
setInterval(() => {
  if (S.panel !== 'quiz') return;
  const left = quiz && quiz.answer == null ? Math.max(0, quiz.until - performance.now()) / 20000 : 0;
  $('#quiz-bar i').style.transform = `scaleX(${left})`;
}, 100);

// ---------------- Kinoprogramm ----------------
const post = (path, body) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const film = () => store.kino.film;
let program = null; // Serie, deren Folgen gerade zur Auswahl stehen
function onFilmChange(m, old) {
  if (S.panel === 'film') drawFilm();
  if (!S.inside) return;
  if (m.note === 'start') toast(`Im Kino beginnt „${m.title}“${m.sub ? ', ' + m.sub : ''}`);
  else if (!m.id) { store.zoom = false; if (old && store.extras.inKino) toast('Die Vorführung ist zu Ende'); }
  else if (store.extras.inKino && m.note === 'pause') toast('Film angehalten');
}
const filmControl = (action, value) => post('/api/film/control', { action, value }).catch(() => toast('Das hat nicht geklappt. Bitte noch einmal versuchen.'));
async function showFilm(k, from = 0) {
  try {
    await post('/api/film', { k, from });
  } catch (e) {
    toast(e.message === 'not_playable' ? 'Dieser Titel lässt sich nicht vorführen' : 'Plex hat den Film nicht herausgegeben. Bitte noch einmal versuchen.');
    return;
  }
  if (S.item) closeDetail(false);
  closePanel(true);
  if (!store.extras.inKino) travel(store.plan.kino.spawn);
}
// Angefangen? Dann nachfragen, sonst gleich starten
function startRow(info, k, title, sub, offset, thumb) {
  const u = thumb && coverUrl({ thumb }, 200, 300), min = offset > 60000 ? offset / 1000 : 0;
  return node('li', {}, u ? node('img', { src: u, loading: 'lazy', alt: '' }) : null,
    node('span', {}, node('b', { textContent: title }), node('small', { textContent: sub })),
    min ? btn(`Ab ${hms(min)}`, () => showFilm(k, min)) : null, btn(min ? 'Von vorn' : info, () => showFilm(k)));
}
async function pickShow(item) {
  program = item;
  const box = $('#film-hits');
  const back = btn('Andere Auswahl', () => { program = null; filmSearch(); });
  box.replaceChildren(node('li', { className: 'none', textContent: 'Folgen werden geladen' }));
  try {
    const { items } = await api('/api/children/' + item.ratingKey);
    if (program !== item) return;
    const seasons = items.filter((s) => s.index != null);
    const list = node('ul', { className: 'wishes' });
    const open = async (s) => {
      list.replaceChildren(node('li', { className: 'none', textContent: 'Einen Moment' }));
      const eps = (await api('/api/children/' + s.ratingKey)).items;
      list.replaceChildren(...eps.map((e) => startRow('Vorführen', e.ratingKey, `${e.index}. ${e.title}`, [e.duration && Math.round(e.duration / 60000) + ' Min.', e.watched && 'gesehen'].filter(Boolean).join('  ·  '), e.viewOffset)));
    };
    const pick = node('select', { onchange: () => open(seasons[pick.value]).catch(() => toast('Folgen konnten nicht geladen werden')) }, ...seasons.map((s, i) => node('option', { value: i, textContent: s.title })));
    pick.setAttribute('aria-label', 'Staffel');
    const first = Math.max(0, seasons.findIndex((s) => !s.watched));
    pick.value = first;
    box.replaceChildren(node('li', {}, node('span', {}, node('b', { textContent: item.title })), pick, back), node('li', { className: 'full' }, list));
    if (seasons[first]) await open(seasons[first]);
  } catch (_) {
    if (program === item) box.replaceChildren(node('li', { className: 'none', textContent: 'Die Folgen konnten nicht geladen werden.' }), node('li', {}, back));
  }
}
async function pickMovie(item) {
  const full = await api('/api/metadata/' + item.ratingKey).catch(() => ({}));
  if (!(full.viewOffset > 60000)) { showFilm(item.ratingKey); return; }
  $('#film-hits').replaceChildren(startRow('Vorführen', item.ratingKey, item.title, 'Du hast hier schon angefangen', full.viewOffset, item.thumb));
}
const pickFilm = (it) => (it.type === 'show' ? pickShow(it) : pickMovie(it));
function filmSearch() {
  const q = norm($('#film-q').value.trim());
  program = null;
  if (q.length < 2) { $('#film-hits').replaceChildren(); return; }
  const hits = S.items.filter((it) => (it.norm ??= norm(it.title)).includes(q)).sort((a, b) => a.norm.indexOf(q) - b.norm.indexOf(q) || a.title.localeCompare(b.title, 'de')).slice(0, 12);
  $('#film-hits').replaceChildren(...(hits.length ? hits.map((it) => {
    const u = coverUrl(it, 200, 300);
    return node('li', {}, u ? node('img', { src: u, loading: 'lazy', alt: '' }) : node('span', { className: 'ph' }),
      node('span', {}, node('b', { textContent: it.title }), node('small', { textContent: [it.year, it.type === 'show' ? 'Serie' : 'Film', wingOf(it)].filter(Boolean).join('  ·  ') })),
      btn(it.type === 'show' ? 'Folge wählen' : 'Vorführen', () => pickFilm(it)));
  }) : [node('li', { className: 'none', textContent: 'Diesen Titel gibt es in deiner Bibliothek nicht.' })]));
}
function drawFilm() {
  const f = film();
  $('#film-now').hidden = !f;
  $('#film-trailer').hidden = !!f;
  $('#film-zoom').hidden = !store.extras.inKino;
  $('#film-pick').textContent = f ? 'Etwas anderes zeigen' : 'Was wollt ihr sehen?';
  if (!f) return;
  $('#film-title').textContent = f.title;
  $('#film-sub').textContent = [f.sub, `ausgesucht von ${f.by}`].filter(Boolean).join('  ·  ');
  $('#film-play').textContent = f.paused ? 'Weiter' : 'Pause';
  $('#film-seek').max = Math.floor(f.d);
  filmTime();
}
let seeking = false;
function filmTime() {
  const f = film();
  if (!f) return;
  if (!seeking) $('#film-seek').value = store.kino.clock();
  $('#film-time').textContent = `${hms(seeking ? +$('#film-seek').value : store.kino.clock())} von ${hms(f.d)}`;
}
setInterval(() => { if (S.panel === 'film') filmTime(); }, 500);
function toggleZoom() {
  if (!store.extras.inKino) return;
  store.zoom = !store.zoom;
  if (store.zoom) toast(store.controls.touch ? 'Tippen beendet die Großansicht' : store.controls.pad ? 'B beendet die Großansicht' : 'Z oder Esc beendet die Großansicht');
}

// ---------------- Controller ----------------
let padLast = 0;
function usePad(on) {
  const c = store.controls;
  if (!!c.pad === on) return;
  c.pad = on;
  document.body.classList.toggle('pad', on);
  if (!c.touch) store.hintKey = on ? 'X' : 'U';
  if (on && !S.padSeen) { S.padSeen = true; showPadHelp(true); setTimeout(() => showPadHelp(false), 9000); }
  updateResume();
}
const showPadHelp = (on) => { $('#padhelp').hidden = !on; };
const pad = new Pad({
  onUse: () => usePad(true),
  sticks: (s, dt) => {
    const c = store.controls, free = !S.item && !S.panel;
    c.padMove = free ? { x: s.lx, y: s.ly } : { x: 0, y: 0 };
    c.padRun = s.down.lt;
    if (free) { if (c.enabled && (s.rx || s.ry)) c.look(s.rx * 2.9 * dt, s.ry * 2.1 * dt); }
    else if (S.item) { store.rotateHeld(s.rx * 420 * dt, s.ry * 300 * dt); $('#detail').scrollTop += s.ly * 900 * dt; }
    else $('.sheet').scrollTop += (s.ry || s.ly) * 1100 * dt;
  },
  on: (b, again) => {
    const act = S.panel ? padPanel : S.item ? padDetail : padWalk;
    if (again && !S.panel) return;
    act(b);
  },
});
function padWalk(b) {
  const c = store.controls;
  ({
    a: () => store.pick(null), b: () => (store.zoom ? (store.zoom = false) : c.toggleDuck()), x: () => (labelled?.tv ? store.muteTv() : c.jump()), y: () => openPanel('plan'),
    rt: punch, r3: throwPop, lb: wave, rb: () => pointAt(store.hover?.item), back: goToPoint,
    start: () => showPadHelp($('#padhelp').hidden),
    up: () => openPanel('plan'), left: goToWatchlist, right: () => openPanel('people'), down: () => openPanel('wishes'),
  })[b]?.();
}
function padDetail(b) {
  ({ a: () => store.flip(), b: () => closeDetail(false), x: toggleWatch, y: () => pointAt(S.item), rb: () => pointAt(S.item), start: () => showPadHelp($('#padhelp').hidden) })[b]?.();
}
function padPanel(b) {
  if (b === 'b' || b === 'start') closePanel(false);
  else if (b === 'a') document.activeElement?.click?.();
  else if (['up', 'down', 'left', 'right'].includes(b)) moveFocus($('.sheet'), b);
}

function whereabouts(p, item) {
  if (p.pos?.v) return 'in der eigenen Sammlung';
  const w = p.pos && wingAt(p.pos);
  if (w?.closed) return 'in einer Abteilung, die für dich geschlossen ist';
  return (item ? `schaut sich „${item.title}“ an` : 'stöbert') + (w ? ` in „${w.title}“` : '');
}
// Tab halten: wer ist gerade da?
function drawRoster() {
  const all = [...net.peers.values()];
  $('#roster').replaceChildren(node('h2', { textContent: `Im Laden: ${all.length + 1}` }), node('ul', {},
    node('li', {}, node('b', { textContent: S.me }), node('span', { textContent: 'du' })),
    ...all.map((p) => {
      const item = S.byKey.get(p.pos?.h);
      return node('li', {}, node('b', { textContent: p.name }), node('span', { textContent: whereabouts(p, item) }));
    })));
}
let rosterT;
function showRoster(on) {
  clearInterval(rosterT);
  if (on) { drawRoster(); rosterT = setInterval(drawRoster, 500); }
  $('#roster').hidden = !on;
}
addEventListener('keyup', (e) => { if (e.key === 'Tab') showRoster(false); });
addEventListener('blur', () => showRoster(false));

function drawPeople() {
  const list = [...net.peers.values()];
  $('#people').replaceChildren(...(list.length ? list.map((p) => {
    const item = S.byKey.get(p.pos?.h);
    return node('li', {}, node('span', {}, node('b', { textContent: p.name }), node('small', { textContent: whereabouts(p, item) })),
      node('button', { className: 'btn', textContent: 'Hingehen', disabled: !p.pos || !!p.pos.v, onclick: () => goToPerson(p) }));
  }) : [node('li', { className: 'none', textContent: 'Gerade bist nur du hier. Wer sich mit Zugriff auf denselben Plex-Server anmeldet, taucht im Laden auf.' })]));
}
// Neben die Person stellen, auf einen freien Platz, Blick zu ihr
function goToPerson(p) {
  closePanel(true);
  const { x, z, y } = p.pos, w = wingAt(p.pos);
  if (w?.closed) {
    toast('Diese Abteilung ist für dein Plex-Konto geschlossen');
    return travel({ x: (w.open.x0 + w.open.x1) / 2, z: w.room.z1 + 1.8, yaw: 0 });
  }
  for (const a of [0, 0.9, -0.9, 1.8, -1.8, Math.PI]) {
    const nx = x - Math.sin(y + a) * 1.3, nz = z - Math.cos(y + a) * 1.3;
    if (!store.controls.blocked(nx, nz)) return travel({ x: nx, z: nz, yaw: Math.atan2(nx - x, nz - z) });
  }
}
// ---------------- Wunschbrett ----------------
let wishes = [];
async function loadWishes() {
  try { setWishes((await api('/api/wishes')).wishes); } catch (_) { /* Brett bleibt, wie es ist */ }
}
function setWishes(list) {
  wishes = list;
  store.setWishes(list);
  if (S.panel === 'wishes') drawWishes();
}
const sameWish = (w, r) => (w.guid && r.guid ? w.guid === r.guid : norm(w.title) === norm(r.title) && w.type === r.type && w.year === r.year);
function wishRow(it, info, ...buttons) {
  const u = it.thumb && coverUrl({ thumb: it.thumb, discover: true }, 200, 300);
  return node('li', {}, u ? node('img', { src: u, loading: 'lazy', alt: '' }) : node('span', { className: 'ph' }),
    node('span', {}, node('b', { textContent: it.title }), node('small', { textContent: [it.year, it.type === 'show' ? 'Serie' : 'Film', info].filter(Boolean).join('  ·  ') })), ...buttons);
}
async function sendWish(path, opts, done) {
  try {
    setWishes((await api(path, { headers: { 'Content-Type': 'application/json' }, ...opts })).wishes);
    toast(done);
  } catch (e) {
    toast(e.message === 'full' ? 'Das Brett ist voll. Nimm zuerst einen deiner Wünsche ab.' : 'Der Wunsch konnte nicht gespeichert werden. Bitte noch einmal versuchen.');
  }
}
const addWish = ({ guid, title, year, type, thumb }) => sendWish('/api/wishes', { method: 'POST', body: JSON.stringify({ guid, title, year, type, thumb }) }, `„${title}“ hängt am Brett`);
const btn = (textContent, onclick) => node('button', { className: 'btn', textContent, onclick });
function drawWishes() {
  $('#wishes').replaceChildren(...(wishes.length ? wishes.map((w) => wishRow(w, 'gesucht von ' + w.by.join(', '),
    w.mine ? btn('Zurückziehen', () => sendWish('/api/wishes/' + w.id, { method: 'DELETE' }, 'Wunsch zurückgezogen')) : btn('Will ich auch', () => addWish(w)),
    w.removable && !(w.mine && w.by.length === 1) ? btn('Abnehmen', () => sendWish(`/api/wishes/${w.id}?all=1`, { method: 'DELETE' }, 'Vom Brett genommen')) : null))
    : [node('li', { className: 'none', textContent: 'Noch keine Wünsche. Such oben nach einem Film, der im Laden fehlt.' })]));
  if (wishHits) drawHits();
}
let wishHits = null, wishT, wishRun = 0;
function searchWish() {
  clearTimeout(wishT);
  const q = $('#wish-q').value.trim(), run = ++wishRun;
  if (q.length < 2) { wishHits = null; $('#wish-hits').replaceChildren(); return; }
  wishT = setTimeout(async () => {
    try {
      const { items } = await api('/api/discover?q=' + encodeURIComponent(q));
      if (run === wishRun) { wishHits = { q, items }; drawHits(); }
    } catch (_) {
      if (run === wishRun) { wishHits = { q, items: [], failed: true }; drawHits(); }
    }
  }, 350);
}
function drawHits() {
  const { q, items, failed } = wishHits;
  const rows = items.slice(0, 8).map((r) => {
    const own = S.byGuid.get(r.guid);
    if (own) return wishRow(r, 'steht schon im Laden', btn('Zum Regal', () => goToItem(own)));
    const w = wishes.find((x) => sameWish(x, r));
    return wishRow(r, null, w?.mine ? node('span', { className: 'meta', textContent: 'hängt am Brett' }) : btn(w ? 'Will ich auch' : 'Wünschen', () => addWish(r)));
  });
  // Nichts Passendes gefunden: als freien Text ans Brett
  if (!rows.length) rows.push(node('li', { className: 'none' }, node('span', { textContent: failed ? 'Die Plex-Suche antwortet gerade nicht.' : 'Plex kennt dazu nichts.' }),
    btn(`„${q}“ als Film wünschen`, () => addWish({ title: q, type: 'movie' })), btn('als Serie', () => addWish({ title: q, type: 'show' }))));
  $('#wish-hits').replaceChildren(...rows);
}

function toggleSound() { $('#sound span').textContent = sound.toggle() ? 'Ton an' : 'Ton aus'; }

// ---------------- Ereignisse ----------------
$('#sound span').textContent = sound.on ? 'Ton an' : 'Ton aus';
$('#sound').onclick = toggleSound;
$('#wish-q').addEventListener('input', searchWish);
$('#film-q').addEventListener('input', filmSearch);
$('#film-play').onclick = () => filmControl(film()?.paused ? 'play' : 'pause');
$('#film-back').onclick = () => filmControl('seek', store.kino.clock() - 30);
$('#film-fwd').onclick = () => filmControl('seek', store.kino.clock() + 30);
$('#film-stop').onclick = () => filmControl('stop');
$('#film-seek').addEventListener('input', () => { seeking = true; filmTime(); });
$('#film-seek').addEventListener('change', () => { filmControl('seek', +$('#film-seek').value); setTimeout(() => { seeking = false; }, 600); });
$('#film-zoom').onclick = () => { closePanel(true); store.zoom = false; toggleZoom(); };
$('#film-next').onclick = () => { closePanel(true); store.nextTrailer(); };
$('#d-kino').onclick = () => {
  const it = S.item;
  closeDetail(false);
  openPanel('film');
  $('#film-q').value = it.title;
  filmSearch();
  pickFilm(it);
};
$('#view').addEventListener('pointerdown', () => { if (store?.controls.touch && store.zoom) store.zoom = false; });
$('#wish-go').onclick = () => { closePanel(true); travel(store.boardSpot); };
$('#wave').onclick = () => { closePanel(true); wave(); };
$('#point').onclick = goToPoint;
// Maus oder Tastatur benutzt: Controller-Modus verlassen
addEventListener('mousedown', () => { if (store?.controls.pad) usePad(false); });
addEventListener('gamepadconnected', () => { if (S.inside) toast('Controller verbunden'); });
// Touch-Knoepfe reagieren sofort beim Aufsetzen, nicht erst beim Loslassen
const TOUCH = {
  take: () => store.pick(null), jump: () => store.controls.jump(), duck: () => store.controls.toggleDuck(),
  mute: () => store.muteTv(), pop: throwPop, punch, wave, point: () => pointAt(store.hover?.item),
};
document.querySelectorAll('#pads button').forEach((b) => b.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (S.inside && !S.item && !S.panel) TOUCH[b.dataset.do]();
}));
$('#menu').onclick = () => document.body.classList.toggle('menu-open');
$('.bar').addEventListener('click', (e) => { if (!e.target.closest('#menu')) document.body.classList.remove('menu-open'); });
$('#view').addEventListener('pointerdown', () => document.body.classList.remove('menu-open'));
$('#d-show').onclick = () => pointAt(S.item);
addEventListener('pointerdown', () => { if (S.inside) sound.start(); });
$('#plex-login-btn').onclick = startLogin;
$('#resume').onclick = resume;
$('#logout').onclick = async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); location.reload(); };
const goToWatchlist = () => { closeDetail(true); goToBay(store.plan.wlBays[Math.min(1, store.plan.wlBays.length - 1)]); };
$('#go-watchlist').onclick = goToWatchlist;
const toggleFull = () => {
  const c = store.controls;
  c.windowed = !!document.fullscreenElement;
  c.fullscreen(!c.windowed);
};
$('#full').onclick = toggleFull;
$('#full').hidden = !document.documentElement.requestFullscreen;
$('#duck-key').textContent = canLockKeys ? 'Strg' : 'C';
document.addEventListener('fullscreenchange', () => { $('#full span').textContent = document.fullscreenElement ? 'Vollbild beenden' : 'Vollbild'; });
document.querySelectorAll('[data-panel]').forEach((b) => { b.onclick = () => openPanel(b.dataset.panel); });
document.querySelectorAll('.close').forEach((b) => { b.onclick = () => closePanel(true); });
$('#panel').addEventListener('click', (e) => { if (e.target.id === 'panel') closePanel(true); });
$('#q').addEventListener('input', runSearch);
$('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#results button')?.click(); });
$('#d-back').onclick = () => closeDetail(true);
$('#d-flip').onclick = () => store.flip();
$('#d-watch').onclick = toggleWatch;
$('#d-shelf').onclick = () => { const f = store.find(S.item); closeDetail(true); if (f) travel(store.spotFor(f.bay, f.i)); };

// Huelle in der Hand mit Maus oder Finger drehen, Tippen daneben stellt sie zurueck
let turn = null;
$('#view').addEventListener('pointerdown', (e) => { if (S.item) turn = { x: e.clientX, y: e.clientY, moved: 0 }; });
addEventListener('pointermove', (e) => {
  if (!turn) return;
  store.rotateHeld(e.clientX - turn.x, e.clientY - turn.y);
  turn.moved += Math.abs(e.clientX - turn.x) + Math.abs(e.clientY - turn.y);
  turn.x = e.clientX; turn.y = e.clientY;
});
addEventListener('pointerup', () => { turn = null; });

addEventListener('keydown', (e) => {
  if (!S.inside || e.metaKey || e.altKey) return;
  if (e.ctrlKey) { // geduckt soll Greifen trotzdem gehen
    if (e.code !== 'KeyE' || !store.controls.enabled) return;
    e.preventDefault();
  }
  if (e.key === 'Escape' && store.zoom) { store.zoom = false; return; }
  if (e.key === 'Escape' && store.controls.locked) { store.controls.unlock(); return; } // im Vollbild kommt Esc bei uns an
  if (e.key === 'Escape') { if (S.panel) closePanel(false); else closeDetail(false); return; }
  if (e.target.closest?.('input')) return;
  if (e.key === 'Tab' && !S.panel && !S.item) { e.preventDefault(); if (!e.repeat) showRoster(true); return; }
  const k = e.key.toLowerCase();
  if (k === 'f' || k === '/') { e.preventDefault(); openPanel('search'); }
  else if (k === 'l') S.panel ? closePanel(true) : openPanel('plan');
  else if (k === 'v' && !e.repeat) toggleFull();
  else if (k === 'm' && !e.repeat) goToWatchlist();
  else if (k === 'b' && !e.repeat) { e.preventDefault(); S.panel ? closePanel(true) : openPanel('wishes'); }
  else if (k === 'n' && !e.repeat) toggleSound();
  else if (k === 'k' && !e.repeat) { e.preventDefault(); S.panel ? closePanel(true) : openPanel('film'); }
  else if (k === 'z' && !e.repeat && !S.panel && !S.item) toggleZoom();
  else if (k === 'p' && !e.repeat) S.panel ? closePanel(true) : openPanel('people');
  else if (k === 'g' && !e.repeat) goToPoint();
  else if (k === 'u' && !e.repeat && !S.item && !S.panel) store.muteTv();
  else if (k === 'x' && !e.repeat) punch();
  else if (k === 'q' && !e.repeat && !S.panel) wave();
  else if (k === 't' && !e.repeat && !S.panel) pointAt(S.item || store.hover?.item);
  else if (k === 'e' && !e.repeat) S.item ? closeDetail(true) : !S.panel && store.pick(null);
  else if (S.panel === 'quiz' && k >= '1' && k <= '4') answerQuiz(+k - 1);
  else if (k === 'r' && S.item) store.flip();
  else if (k === 'r' && !S.panel) throwPop();
  else if (k === 'o' && !e.repeat && S.item && !$('#d-plex').hidden) $('#d-plex').click();
});

boot();
