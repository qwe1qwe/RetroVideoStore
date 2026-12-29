// Filmquiz, Bestenliste und goldenes Ticket, alles je Plex-Server.
import crypto from 'node:crypto';

const LEVELS = [10, 18, 32, 64]; // Breite des verpixelten Covers je Stufe
const STEP = 5000;
const pick = (list) => list[Math.floor(Math.random() * list.length)];
export const dayNumber = () => Math.floor(Date.now() / 864e5);

export class Game {
  constructor(load, save) {
    this.data = load(); // serverId -> { users: { name -> {name, points, tickets} }, day, found: [] }
    this.save = () => save(this.data);
  }
  server(id) { return (this.data[id] ||= { users: {}, day: 0, found: [] }); }
  award(id, peer, points, tickets = 0) {
    const u = (this.server(id).users[peer.user] ||= { name: peer.name, points: 0, tickets: 0 });
    u.name = peer.name;
    u.points += points;
    u.tickets += tickets;
    this.save();
  }
  scores(id) {
    return Object.values(this.server(id).users).sort((a, b) => b.points - a.points || b.tickets - a.tickets).slice(0, 10)
      .map(({ name, points, tickets }) => ({ name, points, tickets }));
  }
  ticket(id, user) {
    const s = this.server(id), day = dayNumber(), found = s.day === day ? s.found : [];
    return { day, found: found.map((f) => f.name), mine: found.some((f) => f.user === user) };
  }
  // Einmal am Tag je Person; die erste bekommt mehr Punkte
  findTicket(id, peer, day) {
    const s = this.server(id);
    if (day !== dayNumber()) return null;
    if (s.day !== day) { s.day = day; s.found = []; }
    if (s.found.some((f) => f.user === peer.user)) return null;
    s.found.push({ user: peer.user, name: peer.name });
    const points = s.found.length === 1 ? 20 : 5;
    this.award(id, peer, points, 1);
    return { place: s.found.length, points };
  }
}

// Eine Quizrunde je Laden: alle raten dasselbe Cover, die schnellste richtige Antwort gewinnt.
export class Quiz {
  constructor(roomId, game, getPool) {
    Object.assign(this, { roomId, game, getPool, players: new Set(), round: null });
  }
  send(msg, to) {
    const s = JSON.stringify(msg);
    for (const p of to ? [to] : this.players) if (p.ws.readyState === 1) p.ws.send(s);
  }
  state() {
    const r = this.round;
    return r && { t: 'quiz', q: r.id, options: r.options, level: r.level, left: Math.max(0, LEVELS.length * STEP - (Date.now() - r.start)) };
  }
  join(peer) {
    if (this.players.has(peer)) return;
    this.players.add(peer);
    this.send({ t: 'quizscores', scores: this.game.scores(this.roomId) }, peer);
    if (this.round) this.send(this.state(), peer);
    else if (!this.pause) this.next();
  }
  leave(peer) {
    if (!this.players.delete(peer)) return;
    if (!this.players.size) this.stop();
    else this.checkOut();
  }
  stop() {
    clearTimeout(this.timer);
    clearTimeout(this.pause);
    this.round = this.pause = null;
  }
  next() {
    this.pause = null;
    if (!this.players.size) return;
    // Nur Titel, die alle Mitspieler sehen duerfen
    const pools = [...this.players].map((p) => this.getPool(p.session)).filter(Boolean);
    let pool = pools[0] || [];
    for (const other of pools.slice(1)) {
      if (other === pool) continue;
      const keys = new Set(other.map((i) => i.k));
      pool = pool.filter((i) => keys.has(i.k));
    }
    if (pool.length < 8) { this.send({ t: 'quiz', none: true }); return; }
    const item = pick(pool);
    const titles = new Set([item.title]);
    for (let i = 0; i < 60 && titles.size < 4; i++) titles.add(pick(pool).title);
    const options = [...titles].map((t) => [Math.random(), t]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    this.round = { id: crypto.randomUUID().slice(0, 8), item, options, level: 0, start: Date.now(), out: new Set() };
    this.send(this.state());
    this.timer = setTimeout(() => this.step(), STEP);
  }
  step() {
    const r = this.round;
    if (!r) return;
    if (++r.level >= LEVELS.length) { this.end(null); return; }
    this.send({ t: 'quizlevel', q: r.id, level: r.level });
    this.timer = setTimeout(() => this.step(), STEP);
  }
  answer(peer, q, i) {
    const r = this.round;
    if (!r || r.id !== q || !this.players.has(peer) || r.out.has(peer)) return;
    if (r.options[i] === r.item.title) { this.end(peer); return; }
    r.out.add(peer);
    this.send({ t: 'quizwrong', q, i }, peer);
    this.checkOut();
  }
  checkOut() { if (this.round && [...this.players].every((p) => this.round.out.has(p))) this.end(null); }
  end(winner) {
    const r = this.round;
    clearTimeout(this.timer);
    this.round = null;
    const points = winner ? LEVELS.length - r.level : 0;
    if (winner) this.game.award(this.roomId, winner, points);
    this.send({ t: 'quizend', q: r.id, answer: r.options.indexOf(r.item.title), k: r.item.k, by: winner?.name || null, id: winner?.id || null, points, scores: this.game.scores(this.roomId) });
    this.pause = setTimeout(() => this.next(), 5000);
  }
  // Cover in der gerade erlaubten Groesse; der Titel selbst wird nie verraten
  image(q) { return this.round?.id === q ? { thumb: this.round.item.thumb, w: LEVELS[this.round.level] } : null; }
}
