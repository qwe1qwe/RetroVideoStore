import express from 'express';
import cookieParser from 'cookie-parser';
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as plex from './plex.js';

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
  if (!sess.s.serverBase || (FORCED_SERVER_URL && sess.s.serverBase !== FORCED_SERVER_URL)) {
    await autoConnect(sess.sid).catch(() => {});
  }
  res.json({
    loggedIn: true,
    user: sess.s.user || null,
    server: sess.s.serverName || null,
    hasServer: !!sess.s.serverBase,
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
  for (const srv of servers) {
    const conn = await plex.pickConnection(srv, CLIENT_ID);
    if (conn) return useServer(s, srv, conn);
  }
}

function useServer(s, srv, conn) {
  s.serverBase = conn.uri;
  s.serverToken = conn.token;
  s.serverName = srv ? srv.name : 'Plex';
  s.serverId = srv ? srv.clientIdentifier : null;
  persistSessions();
}

app.get('/api/servers', async (req, res) => {
  const sess = getSession(req);
  if (!sess || !sess.s.token) return res.status(401).json({ error: 'not_authenticated' });
  try {
    const servers = await plex.getResources(CLIENT_ID, sess.s.token);
    res.json(
      servers.map((s) => ({
        name: s.name,
        clientIdentifier: s.clientIdentifier,
        owned: s.owned,
        connections: (s.connections || []).map((c) => ({
          uri: c.uri,
          local: c.local,
          relay: c.relay,
        })),
      }))
    );
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

app.post('/api/server', async (req, res) => {
  const sess = getSession(req);
  if (!sess || !sess.s.token) return res.status(401).json({ error: 'not_authenticated' });
  try {
    const { clientIdentifier } = req.body || {};
    const servers = await plex.getResources(CLIENT_ID, sess.s.token);
    const srv = servers.find((s) => s.clientIdentifier === clientIdentifier) || servers[0];
    if (!srv) return res.status(404).json({ error: 'no_server' });
    const conn = await plex.pickConnection(srv, CLIENT_ID);
    if (!conn) return res.status(502).json({ error: 'unreachable' });
    useServer(sess.s, srv, conn);
    res.json({ ok: true, server: srv.name });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

app.post('/api/logout', (req, res) => {
  const sess = getSession(req);
  if (sess) {
    delete sessions[sess.sid];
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
const libraryCache = new Map(); // serverBase|token -> { time, data: Promise<Buffer> }
app.get('/api/library', async (req, res) => {
  const sess = requireServer(req, res);
  if (!sess) return;
  const build = () => {
    const { serverBase, serverToken } = sess.s;
    const key = serverBase + '|' + serverToken;
    const hit = libraryCache.get(key);
    if (hit && Date.now() - hit.time < 5 * 60 * 1000) return hit.data;
    const data = plex
      .getLibrary(serverBase, serverToken, CLIENT_ID)
      .then((items) => zlib.gzipSync(JSON.stringify({ items })));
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

app.listen(PORT, () => {
  console.log(`Retro Video Store laeuft auf Port ${PORT}`);
  console.log(`Client-ID: ${CLIENT_ID}`);
  if (FORCED_SERVER_URL) console.log(`Erzwungene Plex-URL: ${FORCED_SERVER_URL}`);
});
