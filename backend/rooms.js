// Multiplayer: reicht Positionen und Gesten zwischen allen weiter, die denselben
// Plex-Server nutzen. Nichts davon wird gespeichert.
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import { displayName } from './wishes.js';
import { Quiz } from './game.js';

const MAX_PER_ROOM = 32;
const num = (v, max) => (Number.isFinite(v) ? Math.max(-max, Math.min(max, Math.round(v * 100) / 100)) : 0);
const key = (v) => (/^\d{1,12}$/.test(String(v ?? '')) ? String(v) : null);

export function attachRooms(server, getSessionBySid, game, getPool, hooks) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const rooms = new Map(); // serverId -> Map(id -> peer)

  server.on('upgrade', (req, socket, head) => {
    const deny = (code) => { socket.write(`HTTP/1.1 ${code}\r\nConnection: close\r\n\r\n`); socket.destroy(); };
    socket.on('error', () => {});
    if (req.url !== '/ws') return deny('404 Not Found');
    // Nur die eigene Seite darf verbinden
    let origin = null;
    try { origin = new URL(req.headers.origin).host; } catch (_) { /* fehlt oder kaputt */ }
    const hosts = [req.headers.host, req.headers['x-forwarded-host']];
    if (!origin || !hosts.includes(origin)) return deny('403 Forbidden');
    const sid = /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
    const s = sid && getSessionBySid(sid);
    if (!s?.token || !s.serverBase) return deny('401 Unauthorized');
    wss.handleUpgrade(req, socket, head, (ws) => join(ws, sid, s));
  });

  // Fernseher: ein Trailer je Laden, der Server haelt die gemeinsame Uhr
  const tvState = (room) => ({ t: 'tv', k: room.tv?.k || null, at: room.tv ? (Date.now() - room.tv.start) / 1000 : 0 });
  const toAll = (room, msg) => { const s = JSON.stringify(msg); for (const p of room.values()) if (p.ws.readyState === 1) p.ws.send(s); };
  function setTv(room, k) {
    clearTimeout(room.tv?.timer);
    room.tv = k ? { k, start: Date.now(), known: false } : null;
    // Solange die Laenge unbekannt ist, nach sechs Minuten freigeben
    if (k) endTv(room, 360);
    toAll(room, tvState(room));
  }
  function endTv(room, seconds) {
    clearTimeout(room.tv.timer);
    room.tv.timer = setTimeout(() => setTv(room, null), Math.max(0, seconds) * 1000);
    room.tv.timer.unref();
  }
  function tvMessage(peer, room, m) {
    const k = key(m.k);
    if (!k) return;
    if (m.t === 'tv') {
      // Laeuft schon etwas, gewinnt das; nur ein bewusstes Weiterschalten ersetzt es
      if (room.tv && !(m.next && Date.now() - room.tv.start > 1000)) peer.ws.send(JSON.stringify(tvState(room)));
      else setTv(room, k);
    } else if (room.tv?.k !== k || room.tv.known) return;
    else if (m.t === 'tvlen' && m.d > 1 && m.d < 1800) {
      room.tv.known = true;
      endTv(room, m.d + 0.5 - (Date.now() - room.tv.start) / 1000);
    } else if (m.t === 'tvbad') setTv(room, null); // liess sich nirgends abspielen
  }

  function join(ws, sid, s) {
    const roomId = s.serverId || s.serverBase;
    if (!rooms.has(roomId)) rooms.set(roomId, new Map());
    const room = rooms.get(roomId);
    room.quiz ||= new Quiz(roomId, game, getPool);
    if (room.size >= MAX_PER_ROOM) return ws.close(4000, 'voll');
    // Plex-Name; bei Konten ohne Namen steht dort die Mailadresse, die bleibt privat
    const name = displayName(s.user);
    const peer = { id: crypto.randomUUID().slice(0, 8), name, user: 'u:' + (s.user?.username || sid.slice(0, 8)), session: s, ws, sid, pos: null, hits: [], down: 0, punched: 0, alive: true, budget: 40 };
    const send = (to, msg) => { if (to.ws.readyState === 1) to.ws.send(JSON.stringify(msg)); };
    const others = (msg) => { for (const p of room.values()) if (p !== peer) send(p, msg); };

    send(peer, { t: 'hello', id: peer.id, peers: [...room.values()].map((p) => ({ id: p.id, name: p.name, pos: p.pos })) });
    if (room.tv) send(peer, tvState(room));
    send(peer, hooks.film(roomId));
    send(peer, { t: 'ticket', ...game.ticket(roomId, peer.user) });
    others({ t: 'join', id: peer.id, name });
    room.set(peer.id, peer);

    ws.on('pong', () => { peer.alive = true; });
    ws.on('error', () => {});
    ws.on('message', (data) => {
      if (peer.budget-- <= 0) return; // mehr als 40 Nachrichten je Sekunde ignorieren
      let m;
      try { m = JSON.parse(data); } catch (_) { return; }
      if (m?.t === 'pos') {
        peer.pos = { x: num(m.x, 20000), z: num(m.z, 20000), y: num(m.y, 1e4), p: num(m.p, 2), e: num(m.e, 5), l: num(m.l, 3), s: m.s ? 1 : 0, v: m.v ? 1 : 0, h: key(m.h) };
        others({ t: 'pos', id: peer.id, pos: peer.pos });
      } else if (m?.t === 'wave') others({ t: 'wave', id: peer.id });
      else if (['tv', 'tvlen', 'tvbad'].includes(m?.t)) tvMessage(peer, room, m);
      else if (m?.t === 'pop') {
        if (Date.now() - (peer.popped || 0) > 280) { peer.popped = Date.now(); others({ t: 'pop', id: peer.id }); }
      } else if (m?.t === 'quizjoin') room.quiz.join(peer);
      else if (m?.t === 'quizleave') room.quiz.leave(peer);
      else if (m?.t === 'quizanswer') room.quiz.answer(peer, m.q, m.i);
      else if (m?.t === 'ticket') {
        const got = game.findTicket(roomId, peer, m.day);
        if (got) for (const p of room.values()) send(p, { t: 'ticket', by: peer.name, id: peer.id, ...got, ...game.ticket(roomId, p.user) });
      }
      else if (m?.t === 'punch') punch(peer, room, m.to);
      else if (m?.t === 'point' && key(m.k)) others({ t: 'point', id: peer.id, k: key(m.k) });
    });
    ws.on('close', () => {
      room.quiz.leave(peer);
      room.delete(peer.id);
      others({ t: 'leave', id: peer.id });
      if (!room.size && rooms.get(roomId) === room) {
        clearTimeout(room.tv?.timer);
        rooms.delete(roomId);
        hooks.empty(roomId);
      }
    });
  }

  // Boxen: der Server prueft Abstand und Tempo und zaehlt fuer das K.o.
  function punch(peer, room, to) {
    const now = Date.now();
    if (now - peer.punched < 380 || now < peer.down) return;
    peer.punched = now;
    const msg = { t: 'punch', id: peer.id };
    const v = room.get(String(to || ''));
    if (v && v !== peer && v.pos && peer.pos && now > v.down && Math.hypot(v.pos.x - peer.pos.x, v.pos.z - peer.pos.z) < 2.2) {
      msg.to = v.id;
      v.hits = [...v.hits.filter((t) => now - t < 8000), now];
      if (v.hits.length >= 5) { msg.ko = true; v.hits = []; v.down = now + 3500; }
    }
    for (const p of room.values()) if (p.ws.readyState === 1) p.ws.send(JSON.stringify(msg));
  }

  const each = (fn) => { for (const r of rooms.values()) for (const p of r.values()) fn(p); };
  setInterval(() => each((p) => { p.budget = 40; }), 1000).unref();
  setInterval(() => each((p) => {
    if (!p.alive) return p.ws.terminate();
    p.alive = false;
    p.ws.ping();
  }), 25000).unref();

  return {
    quizImage: (roomId, q) => rooms.get(roomId)?.quiz?.image(q),
    count: (roomId) => rooms.get(roomId)?.size || 0,
    tell: (roomId, msg) => { for (const p of rooms.get(roomId)?.values() || []) if (p.ws.readyState === 1) p.ws.send(JSON.stringify(msg)); },
    kick: (sid) => each((p) => { if (p.sid === sid) p.ws.close(4001, 'abgemeldet'); }),
  };
}
