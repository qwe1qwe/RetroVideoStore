// Weitere Abteilungen je Plex-Server (areas.json). Jeder bekommt dieselbe Reihenfolge und
// Breite, damit alle im selben Laden stehen, auch wenn sie nicht jede Bibliothek sehen duerfen.
const FORGET = 30 * 24 * 3600 * 1000;
const PREFERRED = { movie: 'filme', show: 'serien' };

// Zahl der Regalreihen: ergibt mit dem Ladenraster einen etwa quadratischen Raum
const rows = (total) => Math.max(1, Math.min(14, Math.round(Math.sqrt(((total / 25) * 1.25 + 3) / 6.28))));

export class Areas {
  constructor(load, save) {
    this.data = load();
    this.save = () => save(this.data);
  }
  // Merkt sich, was dieses Konto sieht. Der Besitzer sieht alles: Was ihm fehlt, ist geloescht.
  learn(server, libs, owner) {
    const now = Date.now(), old = this.data[server] || [];
    const seen = new Map(libs.map((l, i) => [l.key, { ...l, order: i }]));
    const list = old.filter((a) => seen.has(a.key) || (!owner && now - a.at < FORGET));
    for (const [key, l] of seen) {
      const a = list.find((x) => x.key === key);
      // Eingeschraenkte Konten sehen evtl. weniger Titel: Es zaehlt die groesste Ansicht
      if (a) Object.assign(a, { title: l.title, type: l.type, order: Math.max(a.order, l.order), total: owner ? l.total : Math.max(a.total, l.total), at: now });
      else list.push({ key, title: l.title, type: l.type, order: l.order, total: l.total, at: now });
    }
    this.data[server] = list;
    this.save();
  }
  // Film- und Serien-Bibliothek im Hauptraum, fuer alle dieselben
  main(server) {
    return ['movie', 'show'].map((type) => {
      const list = (this.data[server] || []).filter((a) => a.type === type).sort((a, b) => a.order - b.order);
      return (list.find((a) => a.title.trim().toLowerCase() === PREFERRED[type]) || list[0])?.key;
    });
  }
  // Fuer Gesperrtes gibt es weder Titel noch Schluessel, nur den Platz
  view(server, keys) {
    const main = this.main(server);
    return (this.data[server] || []).filter((a) => !main.includes(a.key)).map((a) => ({ key: keys.has(a.key) ? a.key : null, rows: rows(a.total) }));
  }
}
