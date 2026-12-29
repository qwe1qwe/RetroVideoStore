// Verbindung zu den anderen im Laden. Bricht sie ab, wird leise neu verbunden.
export class Net {
  constructor(hooks) {
    this.hooks = hooks;
    this.peers = new Map();
    this.wait = 1000;
    this.sent = '';
    this.nextSend = 0;
  }
  connect() {
    const ws = (this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`));
    ws.onopen = () => { this.wait = 1000; this.sent = ''; };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.t === 'ticket' || m.t.startsWith('quiz')) { this.hooks.onGame(m); return; }
      if (m.t === 'film') { this.hooks.onFilm(m); return; }
      if (m.t === 'tv') { this.hooks.onTv(m); return; }
      if (m.t === 'punch') { this.hooks.onPunch(m, this.peers.get(m.id), this.peers.get(m.to)); return; }
      if (m.t === 'hello') {
        this.id = m.id;
        this.clear();
        for (const p of m.peers) this.add(p);
      } else if (m.t === 'wishes') { this.hooks.onWishes(m); return; }
      else if (m.t === 'join') { this.add(m); this.hooks.onJoin(this.peers.get(m.id)); }
      else {
        const p = this.peers.get(m.id);
        if (!p) return;
        if (m.t === 'pos') { p.pos = m.pos; this.hooks.onPos(p); }
        else if (m.t === 'leave') { this.peers.delete(m.id); this.hooks.onLeave(p); }
        else if (m.t === 'pop') this.hooks.onPop(p);
        else if (m.t === 'wave') this.hooks.onWave(p);
        else if (m.t === 'point') this.hooks.onPoint(p, m.k);
      }
      this.hooks.onCount(this.peers.size + 1);
    };
    ws.onclose = (e) => {
      this.clear();
      this.hooks.onCount(1);
      if (e.code === 4001) return; // abgemeldet
      setTimeout(() => this.connect(), this.wait);
      this.wait = Math.min(30000, this.wait * 2);
    };
  }
  add({ id, name, pos }) {
    const p = { id, name, pos };
    this.peers.set(id, p);
    if (pos) this.hooks.onPos(p);
  }
  clear() {
    for (const p of this.peers.values()) this.hooks.onLeave(p, true);
    this.peers.clear();
  }
  send(m) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }
  // Eigene Position, hoechstens zehnmal je Sekunde und nur bei Aenderung
  position(now, c, held, away) {
    if (now < this.nextSend) return;
    this.nextSend = now + 100;
    // In der eigenen Sammlung bleibt privat, wo man steht und was man ansieht
    if (away) { c = { x: away.x, z: away.z, yaw: 0, pitch: 0, eye: 1.66, lift: 0 }; held = null; }
    const m = JSON.stringify({ t: 'pos', x: +c.x.toFixed(2), z: +c.z.toFixed(2), y: +c.yaw.toFixed(2), p: +c.pitch.toFixed(2), e: +c.eye.toFixed(2), l: +c.lift.toFixed(2), s: c.seat ? 1 : 0, v: away ? 1 : 0, h: held || null });
    if (m === this.sent || this.ws?.readyState !== 1) return;
    this.sent = m;
    this.ws.send(m);
  }
}
