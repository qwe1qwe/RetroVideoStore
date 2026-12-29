import express from 'express';
import cookieParser from 'cookie-parser';
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import * as plex from './plex.js';
import { attachRooms } from './rooms.js';
import { Game } from './game.js';
import { Films } from './film.js';
import { Wishes, displayName } from './wishes.js';
import { Areas } from './areas.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || '/data';
const FRONTEND_DIR = process.env.FRONTEND_DIR || path.join(__dirname, '..', 'frontend');
const PORT = process.env.PORT || 8080;
const FORCED_SERVER_URL = (process.env.PLEX_SERVER_URL || '').replace(/\/$/, '');

fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------- einfacher dateibasierter Speicher ----------
function loadJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'));
  } catch (_) {
    return fallback;
  }
}
// Erst in eine Temp-Datei, dann umbenennen: kein halb geschriebenes JSON bei Absturz.
// 0600, weil in sessions.json Plex-Token liegen.
function saveJson(file, data) {
  const target = path.join(DATA_DIR, file);
  fs.writeFileSync(target + '.tmp', JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(target + '.tmp', target);
}

// stabile Client-ID (fuer Plex-Geraet)
let config = loadJson('client.json', null);
if (!config || !config.clientId) {
  config = { clientId: crypto.randomUUID() };
  saveJson('client.json', config);
}
const CLIENT_ID = config.clientId;

// Sessions
let sessions = loadJson('sessions.json', {});
function persistSessions() {
  // Nur angemeldete Sitzungen speichern, abgebrochene Logins nicht
  const active = Object.entries(sessions).filter(([, s]) => s.token);
  saveJson('sessions.json', Object.fromEntries(active));
}
const wishes = new Wishes(() => loadJson('wishes.json', {}), (d) => saveJson('wishes.json', d));
const game = new Game(() => loadJson('game.json', {}), (d) => saveJson('game.json', d));
const areas = new Areas(() => loadJson('areas.json', {}), (d) => saveJson('areas.json', d));
const quizPools = new Map(); // serverBase|token -> Filme, die dieses Konto sehen darf
const pins = {}; // pinId -> { sid }

const app = express();
app.use(express.json());
app.use(cookieParser());

function getSession(req) {
  const sid = req.cookies.sid;
  if (sid && sessions[sid]) return { sid, s: sessions[sid] };
  return null;
}
function newSession(res) {
  const sid = crypto.randomUUID();
  sessions[sid] = {};
  res.cookie('sid', sid, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 1000 * 60 * 60 * 24 * 90,
  });
  return sid;
}
function requireServer(req, res) {
  const sess = getSession(req);
  if (!sess || !sess.s.token) {
    res.status(401).json({ error: 'not_authenticated' });
    return null;
  }
  if (!sess.s.serverBase) {
    res.status(409).json({ error: 'no_server' });
    return null;
  }
  return sess;
}

// ---------- Auth ----------
app.get('/api/state', async (req, res) => {
  const sess = getSession(req);
  if (!sess || !sess.s.token) return res.json({ loggedIn: false });
  // Noch kein Server gefunden oder PLEX_SERVER_URL geaendert -> neu verbinden
  if (!sess.s.serverBase || sess.s.owned === undefined || (FORCED_SERVER_URL && sess.s.serverBase !== FORCED_SERVER_URL)) {
    await autoConnect(sess.sid).catch(() => {});
  }
  res.json({
    loggedIn: true,
    user: sess.s.user || null,
    server: sess.s.serverName || null,
    hasServer: !!sess.s.serverBase,
    serverId: sess.s.serverId || null,
  });
});

app.post('/api/auth/pin', async (req, res) => {
  try {
    let sess = getSession(req);
    let sid;
    if (!sess) sid = newSession(res);
    else sid = sess.sid;
    const pin = await plex.createPin(CLIENT_ID);
    pins[pin.id] = { sid };
    res.json(pin);
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

app.get('/api/auth/check', async (req, res) => {
  try {
    const id = req.query.id;
    const rec = pins[id];
    if (!rec) return res.status(404).json({ error: 'unknown_pin' });
    const token = await plex.checkPin(CLIENT_ID, id);
    if (!token) return res.json({ authorized: false });
    const sid = rec.sid;
    sessions[sid] = sessions[sid] || {};
    sessions[sid].token = token;
    const acct = await plex.getAccount(CLIENT_ID, token).catch(() => null);
    if (acct) sessions[sid].user = acct;
    persistSessions();
    delete pins[id];
    // Server automatisch verbinden
    await autoConnect(sid).catch(() => {});
    res.json({ authorized: true, hasServer: !!sessions[sid].serverBase });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

async function autoConnect(sid) {
  const s = sessions[sid];
  if (!s || !s.token) return;
  const servers = await plex.getResources(CLIENT_ID, s.token);
  // Reihenfolge: zuletzt genutzter Server, eigene Server, dann freigegebene
  const rank = (srv) => (srv.clientIdentifier === s.serverId ? 0 : srv.owned ? 1 : 2);
  servers.sort((a, b) => rank(a) - rank(b));
  if (FORCED_SERVER_URL) {
    // Jeder Server hat ein eigenes Token -> das zur erzwungenen URL passende nehmen
    const id = await plex.getServerId(FORCED_SERVER_URL, CLIENT_ID);
    const srv = servers.find((r) => r.clientIdentifier === id) || servers[0];
    useServer(s, srv, { uri: FORCED_SERVER_URL, token: srv ? srv.accessToken : s.token });
    return;
  }
  // Gewaehlter Laden nicht erreichbar: nicht heimlich in einen anderen wechseln
  const chosen = servers.filter((r) => r.clientIdentifier === s.serverId);
  for (const srv of chosen.length ? chosen : servers) {
    const conn = await plex.pickConnection(srv, CLIENT_ID);
    if (conn) return useServer(s, srv, conn);
  }
}

function useServer(s, srv, conn) {
  s.serverBase = conn.uri;
  s.serverToken = conn.token;
  s.serverName = srv ? srv.name : 'Plex';
  s.serverId = srv ? srv.clientIdentifier : null;
  s.owned = !!srv?.owned;
  persistSessions();
}

// Alle Laeden, auf die dieses Konto Zugriff hat
app.get('/api/servers', async (req, res) => {
  const sess = getSession(req);
  if (!sess || !sess.s.token) return res.status(401).json({ error: 'not_authenticated' });
  if (FORCED_SERVER_URL) return res.json({ servers: [] }); // Server ist fest vorgegeben
  try {
    const servers = await plex.getResources(CLIENT_ID, sess.s.token);
    servers.sort((a, b) => !!b.owned - !!a.owned || String(a.name).localeCompare(String(b.name), 'de'));
    res.json({
      servers: servers.map((r) => ({
        id: r.clientIdentifier,
        name: r.name,
        owned: !!r.owned,
        owner: r.owned ? null : r.sourceTitle || null,
        current: r.clientIdentifier === sess.s.serverId,
        people: rooms.count(r.clientIdentifier),
      })),
    });
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
});

app.post('/api/server', async (req, res) => {
  const sess = getSession(req);
  if (!sess || !sess.s.token) return res.status(401).json({ error: 'not_authenticated' });
  if (FORCED_SERVER_URL) return res.status(409).json({ error: 'forced' });
  try {
    const servers = await plex.getResources(CLIENT_ID, sess.s.token);
    const srv = servers.find((r) => r.clientIdentifier === req.body?.id);
    if (!srv) return res.status(404).json({ error: 'no_server' });
    const conn = await plex.pickConnection(srv, CLIENT_ID);
    if (!conn) return res.status(502).json({ error: 'unreachable' });
    useServer(sess.s, srv, conn);
    rooms.kick(sess.sid); // offene Fenster stehen sonst noch im alten Laden
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
});

app.post('/api/logout', (req, res) => {
  const sess = getSession(req);
  if (sess) {
    delete sessions[sess.sid];
    rooms.kick(sess.sid);
    persistSessions();
  }
  res.clearCookie('sid');
  res.json({ ok: true });
});

// ---------- Bibliothek ----------
app.get('/api/sections', async (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  try {
    const load = () => plex.getSections(sess.s.serverBase, sess.s.serverToken, CLIENT_ID);
    // Gespeicherte Adresse nicht mehr gueltig (z. B. neue Server-IP) -> einmal neu suchen
    const sections = await load().catch(async () => {
      await autoConnect(sess.sid);
      return load();
    });
    res.json(sections);
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
});

// Gesamte Bibliothek als Index, kurz zwischengespeichert (gzip, da schnell mehrere MB)
const libKeys = new Map(); // serverBase|token -> sichtbare Bibliotheken
const libraryCache = new Map(); // serverBase|token -> { time, data: Promise<Buffer> }
app.get('/api/library', async (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  const build = () => {
    const { serverBase, serverToken, serverId, owned } = sess.s;
    const key = serverBase + '|' + serverToken;
    const hit = libraryCache.get(key);
    if (hit && Date.now() - hit.time < 5 * 60 * 1000) return hit.data;
    const data = plex
      .getLibrary(serverBase, serverToken, CLIENT_ID)
      .then(({ libs, items }) => {
        const count = new Map();
        for (const i of items) count.set(i.lib, (count.get(i.lib) || 0) + 1);
        areas.learn(serverId || serverBase, libs.filter((l) => count.has(l.key)).sort((a, b) => a.order - b.order).map((l) => ({ ...l, total: count.get(l.key) })), owned);
        // Hauptraum fuer alle gleich, soweit das Konto die Bibliothek sehen darf
        for (const k of areas.main(serverId || serverBase)) {
          const l = libs.find((x) => x.key === k);
          if (l) for (const o of libs) if (o.type === l.type) o.main = o === l;
        }
        libKeys.set(key, new Set(libs.map((l) => l.key)));
        const main = new Set(libs.filter((l) => l.main).map((l) => l.key));
        quizPools.set(key, items.filter((i) => main.has(i.lib) && i.thumb && i.type === 'movie').map((i) => ({ k: i.ratingKey, title: i.title, thumb: i.thumb })));
        // Erfuellte Wuensche fallen vom Brett
        const id = serverId || serverBase;
        const slim = items.map((i) => ({ guid: i.plexGuid, title: i.title, year: i.year, type: i.type }));
        if (wishes.prune(id, slim)) rooms.tell(id, { t: 'wishes' });
        return zlib.gzipSync(JSON.stringify({ libs, items }));
      });
    libraryCache.set(key, { time: Date.now(), data });
    data.catch(() => libraryCache.delete(key));
    return data;
  };
  try {
    // Gespeicherte Adresse nicht mehr gueltig (z. B. neue Server-IP) -> einmal neu suchen
    const gz = await build().catch(async () => {
      await autoConnect(sess.sid);
      return build();
    });
    res.set('Content-Type', 'application/json');
    res.set('Cache-Control', 'no-store');
    if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) res.set('Content-Encoding', 'gzip').end(gz);
    else res.end(zlib.gunzipSync(gz));
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
});

// Aufteilung des Ladens; erst nach /api/library abrufen
app.get('/api/areas', (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  const { serverBase, serverToken } = sess.s;
  res.set('Cache-Control', 'no-store');
  res.json({ areas: areas.view(roomOf(sess.s), libKeys.get(serverBase + '|' + serverToken) || new Set()) });
});

app.get('/api/sections/:key/items', async (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  try {
    const out = await plex.getSectionItems(
      sess.s.serverBase,
      sess.s.serverToken,
      CLIENT_ID,
      req.params.key,
      {
        start: parseInt(req.query.start || '0', 10),
        size: parseInt(req.query.size || '100', 10),
        sort: req.query.sort,
        genre: req.query.genre,
      }
    );
    out.items = markWatchlist(sess, out.items);
    res.json(out);
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
});

app.get('/api/sections/:key/genres', async (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  const genres = await plex.getGenres(sess.s.serverBase, sess.s.serverToken, CLIENT_ID, req.params.key);
  res.json(genres);
});

app.get('/api/metadata/:ratingKey', async (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  try {
    const meta = await plex.getMetadata(sess.s.serverBase, sess.s.serverToken, CLIENT_ID, req.params.ratingKey);
    if (!meta) return res.status(404).json({ error: 'not_found' });
    markWatchlist(sess, [meta]);
    res.json(meta);
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
});

app.get('/api/children/:ratingKey', async (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  try {
    const out = await plex.getChildren(sess.s.serverBase, sess.s.serverToken, CLIENT_ID, req.params.ratingKey);
    res.json(out);
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
});

// Trailer: ?check=1 sagt nur, ob es einen gibt; sonst wird das Video durchgereicht
app.get('/api/trailer/:ratingKey', async (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  if (!/^\d+$/.test(req.params.ratingKey)) return res.status(400).end();
  const { serverBase, serverToken } = sess.s;
  try {
    const key = await plex.getTrailer(serverBase, serverToken, CLIENT_ID, req.params.ratingKey);
    if (req.query.check) return res.json({ trailer: !!key });
    if (!key) return res.status(404).end();
    const url = new URL(serverBase + key);
    // Token als Parameter statt Header: bei Weiterleitungen zu Fremdservern faellt er weg
    url.searchParams.set('X-Plex-Token', serverToken);
    const ctrl = new AbortController();
    res.on('close', () => ctrl.abort());
    const r = await fetch(url, { signal: ctrl.signal, headers: req.headers.range ? { Range: req.headers.range } : {} });
    if (!r.ok || !r.body) return res.status(502).end();
    res.status(r.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      if (r.headers.get(h)) res.set(h, r.headers.get(h));
    }
    res.set('Cache-Control', 'private, max-age=3600');
    Readable.fromWeb(r.body).on('error', () => res.destroy()).pipe(res);
  } catch (_) {
    if (!res.headersSent) res.status(502).end();
  }
});

// Bild-Proxy
app.get('/api/image', async (req, res) => {
  const sess = getSession(req);
  if (!sess || !sess.s.serverBase) return res.status(401).end();
  const p = req.query.path;
  if (!p) return res.status(400).end();
  const w = parseInt(req.query.w || '300', 10);
  const h = parseInt(req.query.h || '450', 10);
  // Discover-Thumbs (Watchlist) liegen nicht auf dem eigenen Server
  if (req.query.src === 'discover') {
    try {
      const r = await plex.fetchDiscoverImage(sess.s.token, p, w, h);
      if (!r.ok) return res.status(502).end();
      res.set('Content-Type', r.headers.get('content-type') || 'image/jpeg');
      res.set('Cache-Control', 'private, max-age=86400');
      return res.end(Buffer.from(await r.arrayBuffer()));
    } catch (_) {
      return res.status(502).end();
    }
  }
  const base = sess.s.serverBase;
  const token = sess.s.serverToken;
  const url = new URL(base + '/photo/:/transcode');
  url.searchParams.set('width', w);
  url.searchParams.set('height', h);
  url.searchParams.set('minSize', '1');
  url.searchParams.set('upscale', '1');
  url.searchParams.set('url', p);
  url.searchParams.set('X-Plex-Token', token);
  try {
    const r = await fetch(url.toString(), { signal: AbortSignal.timeout(15000) });
    if (!r.ok) return res.status(502).end();
    res.set('Content-Type', r.headers.get('content-type') || 'image/jpeg');
    res.set('Cache-Control', 'private, max-age=86400');
    const buf = Buffer.from(await r.arrayBuffer());
    res.end(buf);
  } catch (e) {
    res.status(502).end();
  }
});

// ---------- Watchlist ----------
function markWatchlist(sess, items) {
  const set = sess.s.watchlist ? new Set(sess.s.watchlist) : null;
  if (set) for (const it of items) it.onWatchlist = it.plexGuid ? set.has(it.plexGuid) : false;
  return items;
}

app.get('/api/watchlist', async (req, res) => {
  const sess = getSession(req);
  if (!sess || !sess.s.token) return res.status(401).json({ error: 'not_authenticated' });
  try {
    const set = await plex.getWatchlist(CLIENT_ID, sess.s.token);
    sess.s.watchlist = [...set];
    persistSessions();
    res.json({ guids: sess.s.watchlist });
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
});

app.get('/api/watchlist/items', async (req, res) => {
  const sess = getSession(req);
  if (!sess || !sess.s.token) return res.status(401).json({ error: 'not_authenticated' });
  try {
    const items = await plex.getWatchlistItems(CLIENT_ID, sess.s.token);
    sess.s.watchlist = items.map((i) => i.plexGuid).filter(Boolean);
    persistSessions();
    res.json({ items });
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
});

app.get('/api/search', async (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  const q = (req.query.q || '').trim();
  if (!q) return res.json({ items: [] });
  try {
    let items = await plex.searchHub(sess.s.serverBase, sess.s.serverToken, CLIENT_ID, q);
    items = markWatchlist(sess, items);
    res.json({ items });
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
});

// ---------- Kino ----------
const films = new Films({ clientId: CLIENT_ID, tell: (room, msg) => rooms.tell(room, msg) });
app.post('/api/film', async (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  const { k, from } = req.body || {};
  if (!/^\d{1,12}$/.test(String(k))) return res.status(400).json({ error: 'invalid' });
  try {
    if (!(await films.start(roomOf(sess.s), sess.s, k, from, displayName(sess.s.user)))) return res.status(404).json({ error: 'not_playable' });
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
});
app.post('/api/film/control', (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  res.json({ ok: films.control(roomOf(sess.s), req.body?.action, Number(req.body?.value)) });
});
// Jeder Zuschauer meldet seinen Stand fuers eigene Plex-Konto
app.post('/api/film/progress', async (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  const f = films.state(roomOf(sess.s)), t = Number(req.body?.time);
  if (!f.id || f.k !== String(req.body?.k) || !(t >= 0)) return res.json({ ok: false });
  await plex.report(sess.s.serverBase, sess.s.serverToken, CLIENT_ID, f.k, t, t > f.d * 0.92).catch(() => {});
  res.json({ ok: true });
});
app.get('/api/kino/:id/*', (req, res) => {
  const sess = requireServer(req, res);
  if (sess) films.stream(roomOf(sess.s), sess.s, req.params.id, req.params[0], res);
});

// Verpixeltes Cover der laufenden Quizrunde
app.get('/api/quiz/:q', async (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  const img = rooms.quizImage(roomOf(sess.s), req.params.q);
  if (!img) return res.status(404).end();
  const url = new URL(sess.s.serverBase + '/photo/:/transcode');
  for (const [k, v] of Object.entries({ width: img.w, height: Math.round(img.w * 1.5), minSize: 1, upscale: 1, url: img.thumb, 'X-Plex-Token': sess.s.serverToken })) url.searchParams.set(k, v);
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return res.status(502).end();
    res.set('Content-Type', r.headers.get('content-type') || 'image/jpeg');
    res.set('Cache-Control', 'no-store');
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (_) {
    res.status(502).end();
  }
});

// ---------- Wunschbrett ----------
const roomOf = (s) => s.serverId || s.serverBase;
// Erfuellte Wuensche gezielt bei Plex nachschlagen: regelmaessig und beim Blick aufs Brett
const lastCheck = new Map();
async function checkWishes(room) {
  if (Date.now() - (lastCheck.get(room) || 0) < 60 * 1000) return;
  lastCheck.set(room, Date.now());
  const s = Object.values(sessions).filter((x) => x.serverBase && roomOf(x) === room).sort((a, b) => !!b.owned - !!a.owned)[0];
  if (!s) return;
  const done = [];
  for (const w of wishes.list(room).slice()) {
    if (w.guid && (await plex.hasGuid(s.serverBase, s.serverToken, CLIENT_ID, w.guid))) done.push(w.id);
  }
  if (!done.length) return;
  wishes.drop(room, done);
  libraryCache.clear(); // damit der neue Film beim naechsten Laden gleich im Regal steht
  rooms.tell(room, { t: 'wishes' });
}
setInterval(() => { for (const room of Object.keys(wishes.data)) if (wishes.list(room).length) checkWishes(room).catch(() => {}); }, 5 * 60 * 1000).unref();

app.get('/api/wishes', (req, res) => {
  const sess = requireServer(req, res);
  if (sess) checkWishes(roomOf(sess.s)).catch(() => {});
  if (sess) res.json({ wishes: wishes.view(roomOf(sess.s), sess.s.user, sess.s.owned) });
});
app.post('/api/wishes', (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  const out = wishes.add(roomOf(sess.s), sess.s.user, req.body);
  if (out.error) return res.status(out.error === 'full' ? 409 : 400).json({ error: out.error });
  rooms.tell(roomOf(sess.s), { t: 'wishes', name: displayName(sess.s.user), title: out.wish.title, fresh: !!out.fresh });
  res.json({ wishes: wishes.view(roomOf(sess.s), sess.s.user, sess.s.owned) });
});
app.delete('/api/wishes/:id', (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  const all = req.query.all === '1' && sess.s.owned;
  if (wishes.remove(roomOf(sess.s), sess.s.user, req.params.id, all)) rooms.tell(roomOf(sess.s), { t: 'wishes' });
  res.json({ wishes: wishes.view(roomOf(sess.s), sess.s.user, sess.s.owned) });
});
app.get('/api/discover', async (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (q.length < 2) return res.json({ items: [] });
  try {
    res.json({ items: await plex.searchDiscover(CLIENT_ID, sess.s.token, q) });
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
});

app.post('/api/watchlist', async (req, res) => {
  const sess = getSession(req);
  if (!sess || !sess.s.token) return res.status(401).json({ error: 'not_authenticated' });
  const { plexGuid, add } = req.body || {};
  if (!plexGuid) return res.status(400).json({ error: 'no_guid' });
  try {
    await plex.watchlistAction(CLIENT_ID, sess.s.token, plexGuid, !!add);
    const set = new Set(sess.s.watchlist || []);
    if (add) set.add(plexGuid);
    else set.delete(plexGuid);
    sess.s.watchlist = [...set];
    persistSessions();
    res.json({ ok: true, onWatchlist: !!add });
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
});

// ---------- Frontend ----------
app.use(express.static(FRONTEND_DIR));
app.get('*', (req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, 'index.html'));
});

const server = app.listen(PORT, () => {
  console.log(`Retro Video Store laeuft auf Port ${PORT}`);
  console.log(`Client-ID: ${CLIENT_ID}`);
  if (FORCED_SERVER_URL) console.log(`Erzwungene Plex-URL: ${FORCED_SERVER_URL}`);
});

const rooms = attachRooms(server, (sid) => sessions[sid], game, (s) => quizPools.get(s.serverBase + '|' + s.serverToken), {
  film: (room) => films.state(room),
  // Laden leer: Vorfuehrung nach kurzer Schonfrist beenden (Neuladen soll sie nicht abbrechen)
  empty: (room) => setTimeout(() => { if (!rooms.count(room)) films.stop(room); }, 60000).unref(),
});
