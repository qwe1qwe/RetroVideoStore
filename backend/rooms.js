// Multiplayer: reicht Positionen und Gesten zwischen allen weiter, die denselben
// Plex-Server nutzen. Nichts davon wird gespeichert.
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import { displayName } from './wishes.js';

const MAX_PER_ROOM = 32;
const num = (v, max) => (Number.isFinite(v) ? Math.max(-max, Math.min(max, Math.round(v * 100) / 100)) : 0);
const key = (v) => (/^\d{1,12}$/.test(String(v ?? '')) ? String(v) : null);

export function attachRooms(server, getSessionBySid) {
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

  function join(ws, sid, s) {
    const roomId = s.serverId || s.serverBase;
    if (!rooms.has(roomId)) rooms.set(roomId, new Map());
    const room = rooms.get(roomId);
    if (room.size >= MAX_PER_ROOM) return ws.close(4000, 'voll');
    // Plex-Name; bei Konten ohne Namen steht dort die Mailadresse, die bleibt privat
    const name = displayName(s.user);
    const peer = { id: crypto.randomUUID().slice(0, 8), name, ws, sid, pos: null, hits: [], down: 0, punched: 0, alive: true, budget: 40 };
    const send = (to, msg) => { if (to.ws.readyState === 1) to.ws.send(JSON.stringify(msg)); };
    const others = (msg) => { for (const p of room.values()) if (p !== peer) send(p, msg); };

    send(peer, { t: 'hello', id: peer.id, peers: [...room.values()].map((p) => ({ id: p.id, name: p.name, pos: p.pos })) });
    others({ t: 'join', id: peer.id, name });
    room.set(peer.id, peer);

    ws.on('pong', () => { peer.alive = true; });
    ws.on('error', () => {});
    ws.on('message', (data) => {
      if (peer.budget-- <= 0) return; // mehr als 40 Nachrichten je Sekunde ignorieren
      let m;
      try { m = JSON.parse(data); } catch (_) { return; }
      if (m?.t === 'pos') {
        peer.pos = { x: num(m.x, 5000), z: num(m.z, 5000), y: num(m.y, 1e4), p: num(m.p, 2), e: num(m.e, 5), l: num(m.l, 3), h: key(m.h) };
        others({ t: 'pos', id: peer.id, pos: peer.pos });
      } else if (m?.t === 'wave') others({ t: 'wave', id: peer.id });
      else if (m?.t === 'punch') punch(peer, room, m.to);
      else if (m?.t === 'point' && key(m.k)) others({ t: 'point', id: peer.id, k: key(m.k) });
    });
    ws.on('close', () => {
      room.delete(peer.id);
      others({ t: 'leave', id: peer.id });
      if (!room.size && rooms.get(roomId) === room) rooms.delete(roomId);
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
    tell: (roomId, msg) => { for (const p of rooms.get(roomId)?.values() || []) if (p.ws.readyState === 1) p.ws.send(JSON.stringify(msg)); },
    kick: (sid) => each((p) => { if (p.sid === sid) p.ws.close(4001, 'abgemeldet'); }),
  };
}
