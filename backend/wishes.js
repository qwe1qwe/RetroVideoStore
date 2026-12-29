// Wunschbrett "Gesucht": eine gemeinsame Liste je Plex-Server in wishes.json.
import crypto from 'node:crypto';

const MAX_PER_USER = 30;
const MAX_PER_SERVER = 300;
const text = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const norm = (s) => text(s, 200).toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]+/gu, '');
const same = (a, b) => (a.guid && b.guid ? a.guid === b.guid : a.type === b.type && norm(a.title) === norm(b.title) && (!a.year || !b.year || a.year === b.year));
export const displayName = (user) => String(user?.username || 'Gast').split('@')[0].slice(0, 24);

export class Wishes {
  constructor(load, save) {
    this.data = load();
    this.save = () => save(this.data);
  }
  list(server) { return this.data[server] || []; }
  view(server, user, owner) {
    const me = user?.username;
    return this.list(server).map(({ by, ...w }) => ({ ...w, by: by.map((b) => b.name), mine: by.some((b) => b.user === me), removable: !!owner }));
  }
  // Neuer Wunsch oder sich einem vorhandenen anschliessen
  add(server, user, raw) {
    const w = {
      guid: /^plex:\/\/(movie|show)\/[a-f0-9]+$/i.test(raw?.guid) ? raw.guid : null,
      title: text(raw?.title, 160),
      year: Number.isInteger(raw?.year) && raw.year > 1870 && raw.year < 2200 ? raw.year : null,
      type: raw?.type === 'show' ? 'show' : 'movie',
      thumb: /^https:\/\/[^\s"'<>]+$/.test(raw?.thumb || '') ? raw.thumb.slice(0, 600) : null,
    };
    if (!w.title || !user?.username) return { error: 'invalid' };
    const list = (this.data[server] ||= []);
    const me = { user: user.username, name: displayName(user) };
    const hit = list.find((x) => same(x, w));
    if (hit) {
      if (!hit.by.some((b) => b.user === me.user)) { hit.by.push(me); this.save(); }
      return { wish: hit };
    }
    if (list.length >= MAX_PER_SERVER || list.filter((x) => x.by[0]?.user === me.user).length >= MAX_PER_USER) return { error: 'full' };
    const wish = { id: crypto.randomUUID().slice(0, 8), ...w, at: Date.now(), by: [me] };
    list.unshift(wish);
    this.save();
    return { wish, fresh: true };
  }
  // Eigenen Wunsch zuruecknehmen; der Server-Besitzer darf ganz entfernen
  remove(server, user, id, all) {
    const list = this.list(server), w = list.find((x) => x.id === id);
    if (!w) return false;
    w.by = all ? [] : w.by.filter((b) => b.user !== user?.username);
    if (!w.by.length) list.splice(list.indexOf(w), 1);
    this.save();
    return true;
  }
  drop(server, ids) {
    this.data[server] = this.list(server).filter((w) => !ids.includes(w.id));
    this.save();
  }
  // Was inzwischen in der Bibliothek steht, faellt vom Brett
  prune(server, items) {
    const list = this.list(server);
    if (!list.length) return false;
    const guids = new Set(items.map((i) => i.guid).filter(Boolean));
    const titles = new Map();
    for (const i of items) { const k = i.type + norm(i.title); titles.set(k, [...(titles.get(k) || []), i]); }
    const rest = list.filter((w) => !(w.guid && guids.has(w.guid)) && !(titles.get(w.type + norm(w.title)) || []).some((i) => same(w, i)));
    if (rest.length === list.length) return false;
    this.data[server] = rest;
    this.save();
    return true;
  }
}
