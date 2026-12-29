// Kinovorfuehrung: ein Film je Laden. Plex wandelt ihn nur einmal um, alle Zuschauer
// bekommen denselben HLS-Stream ueber diesen Server, die Uhr laeuft hier.
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import * as plex from './plex.js';

const LEAD = 8000; // Vorlauf, damit Plex anlaufen kann, bevor die Uhr startet
const BASE = '/video/:/transcode/universal/';

export class Films {
  constructor({ clientId, tell }) {
    Object.assign(this, { clientId, tell, rooms: new Map() });
    // Umwandlung am Leben halten
    setInterval(() => { for (const f of this.rooms.values()) this.call(f, 'ping'); }, 30000).unref();
  }
  clock(f) { return f.paused ? f.pos : f.pos + Math.max(0, Date.now() - f.since) / 1000; }
  state(room) {
    const f = this.rooms.get(room);
    if (!f) return { t: 'film', id: null };
    return { t: 'film', id: f.id, k: f.k, title: f.title, sub: f.sub, d: f.d, o: f.offset, by: f.by, paused: f.paused, pos: this.clock(f), wait: f.paused ? 0 : Math.max(0, f.since - Date.now()) / 1000 };
  }
  announce(room, note) { this.tell(room, { ...this.state(room), note }); }

  async start(room, s, k, from, by) {
    const m = await plex.getMetadata(s.serverBase, s.serverToken, this.clientId, k);
    if (!m || !['movie', 'episode'].includes(m.type) || !m.duration) return false;
    this.stop(room, true);
    const pos = Math.max(0, Math.min(Number(from) || 0, m.duration / 1000 - 30));
    const f = {
      room, k: String(m.ratingKey), title: m.show || m.title, d: m.duration / 1000, by, base: s.serverBase, token: s.serverToken, session: s,
      sub: m.type === 'episode' ? `S${m.season} F${m.index}: ${m.title}` : m.year ? String(m.year) : '', season: m.type === 'episode' ? m.parentKey : null, index: m.index, allowed: new Map(),
    };
    this.rooms.set(room, f);
    this.open(f, pos);
    this.announce(room, 'start');
    return true;
  }
  // Neue Umwandlung ab einer Stelle
  open(f, pos) {
    if (f.id) this.call(f, 'stop');
    f.id = crypto.randomUUID();
    f.offset = f.pos = pos;
    f.since = Date.now() + LEAD;
    f.opened = Date.now();
    f.paused = false;
    f.ready = null;
    this.schedule(f);
  }
  schedule(f) {
    clearTimeout(f.timer);
    if (f.paused) return;
    const left = (f.d - this.clock(f)) * 1000 + Math.max(0, f.since - Date.now()) + 1500;
    f.timer = setTimeout(() => this.finished(f), Math.max(1000, left));
    f.timer.unref();
  }
  async finished(f) {
    if (this.rooms.get(f.room) !== f) return;
    // Serie: naechste Folge derselben Staffel
    const next = f.season && (await plex.getChildren(f.base, f.token, this.clientId, f.season).catch(() => null))?.items.find((e) => e.index === f.index + 1);
    if (this.rooms.get(f.room) !== f) return;
    if (next && (await this.start(f.room, f.session, next.ratingKey, 0, f.by).catch(() => false))) return;
    this.stop(f.room);
  }
  control(room, action, value) {
    const f = this.rooms.get(room);
    if (!f) return false;
    if (action === 'stop') { this.stop(room); return true; }
    if (action === 'pause' && !f.paused) { f.pos = this.clock(f); f.paused = true; }
    else if (action === 'play' && f.paused) { f.paused = false; f.since = Date.now() + 700; }
    else if (action === 'seek' && Number.isFinite(value)) {
      const pos = Math.max(0, Math.min(f.d - 10, value)), was = f.paused;
      this.open(f, pos);
      if (was) f.paused = true;
    } else if (action === 'restart') {
      if (Date.now() - f.opened < 15000) return true; // jemand anderes hat gerade neu gestartet
      const was = f.paused;
      this.open(f, this.clock(f));
      if (was) f.paused = true;
    } else return false;
    this.schedule(f);
    this.announce(room, action);
    return true;
  }
  stop(room, quiet) {
    const f = this.rooms.get(room);
    if (!f) return;
    clearTimeout(f.timer);
    this.call(f, 'stop');
    this.rooms.delete(room);
    if (!quiet) this.announce(room, 'stop');
  }
  call(f, what) {
    fetch(`${f.base}${BASE}${what}?session=${f.id}`, { headers: this.headers(f), signal: AbortSignal.timeout(8000) }).catch(() => {});
  }
  headers(f) {
    return { ...plex.plexHeaders(this.clientId, f.token), 'X-Plex-Platform': 'Chrome', 'X-Plex-Session-Identifier': f.id };
  }
  query(f) {
    const q = {
      hasMDE: 1, path: `/library/metadata/${f.k}`, mediaIndex: 0, partIndex: 0, protocol: 'hls', fastSeek: 1,
      directPlay: 0, directStream: 1, directStreamAudio: 1, subtitles: 'burn', subtitleSize: 100, audioBoost: 100,
      location: 'lan', videoResolution: '1920x1080', videoQuality: 100, maxVideoBitrate: 8000, offset: Math.floor(f.offset), session: f.id,
      // Nur was jeder Browser kann: H.264 mit 8 Bit und AAC in Stereo
      'X-Plex-Client-Profile-Extra':
        'add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=h264&audioCodec=aac&replace=true)' +
        '+add-limitation(scope=videoCodec&scopeName=h264&type=upperBound&name=video.bitDepth&value=8)' +
        '+add-limitation(scope=videoAudioCodec&scopeName=aac&type=upperBound&name=audio.channels&value=2)',
    };
    return new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)])).toString();
  }
  // Darf dieses Konto den Film ueberhaupt sehen? Wird je Vorfuehrung einmal geprueft.
  may(f, s) {
    if (s.serverToken === f.token) return true;
    if (!f.allowed.has(s.serverToken)) {
      f.allowed.set(s.serverToken, plex.getMetadata(s.serverBase, s.serverToken, this.clientId, f.k).then((m) => !!m).catch(() => false));
    }
    return f.allowed.get(s.serverToken);
  }
  async stream(room, s, id, file, res) {
    const f = this.rooms.get(room);
    if (!f || f.id !== id) return res.status(404).end();
    if (!(await this.may(f, s))) return res.status(403).end();
    const first = file === 'start.m3u8';
    if (!first && (!/^session\/[\w./-]+$/.test(file) || file.includes('..'))) return res.status(400).end();
    const ctrl = new AbortController();
    res.on('close', () => ctrl.abort());
    try {
      if (first) {
        // Neuere Plex-Server verlangen vor dem Start die Entscheidung; sie zaehlt fuer alle
        f.ready ||= fetch(`${f.base}${BASE}decision?${this.query(f)}`, { headers: this.headers(f), signal: AbortSignal.timeout(20000) }).then((r) => r.arrayBuffer()).catch(() => {});
        await f.ready;
      }
      const r = await fetch(`${f.base}${BASE}${file}${first ? '?' + this.query(f) : ''}`, { headers: this.headers(f), signal: ctrl.signal });
      if (!r.ok || !r.body) return res.status(r.status === 404 ? 404 : 502).end();
      res.set('Cache-Control', 'no-store');
      if (file.endsWith('.m3u8')) {
        // Kein Token an den Browser geben
        const text = (await r.text()).replace(/([?&])X-Plex-Token=[^&\s"]*&?/g, '$1').replace(/[?&](?=\s|"|$)/gm, '');
        return res.type('application/vnd.apple.mpegurl').end(text);
      }
      res.set('Content-Type', r.headers.get('content-type') || 'video/mp2t');
      if (r.headers.get('content-length')) res.set('Content-Length', r.headers.get('content-length'));
      Readable.fromWeb(r.body).on('error', () => res.destroy()).pipe(res);
    } catch (_) {
      if (!res.headersSent) res.status(502).end();
    }
  }
}
