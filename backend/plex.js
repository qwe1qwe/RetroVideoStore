// Plex-API-Helfer: PIN-Login, Server-Discovery, Bibliotheken, Watchlist.
// Nutzt das in Node 20+ eingebaute fetch.

const PLEX_TV = 'https://plex.tv';
const DISCOVER = 'https://discover.provider.plex.tv';

const PRODUCT = 'Retro Video Store';
const VERSION = '1.0.0';
const DEVICE = 'Retro Video Store';
const PLATFORM = 'Web';

export function plexHeaders(clientId, token) {
  const h = {
    'Accept': 'application/json',
    'X-Plex-Product': PRODUCT,
    'X-Plex-Version': VERSION,
    'X-Plex-Client-Identifier': clientId,
    'X-Plex-Device': DEVICE,
    'X-Plex-Device-Name': DEVICE,
    'X-Plex-Platform': PLATFORM,
  };
  if (token) h['X-Plex-Token'] = token;
  return h;
}

async function jfetch(url, opts = {}, timeoutMs = 10000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    return res;
  } finally {
    clearTimeout(t);
  }
}

// ---------- PIN-Login (OAuth-Flow) ----------

export async function createPin(clientId) {
  const res = await jfetch(`${PLEX_TV}/api/v2/pins?strong=true`, {
    method: 'POST',
    headers: plexHeaders(clientId),
  });
  if (!res.ok) throw new Error(`PIN anlegen fehlgeschlagen: ${res.status}`);
  const data = await res.json();
  const authUrl =
    `https://app.plex.tv/auth#?clientID=${encodeURIComponent(clientId)}` +
    `&code=${encodeURIComponent(data.code)}` +
    `&context%5Bdevice%5D%5Bproduct%5D=${encodeURIComponent(PRODUCT)}`;
  return { id: data.id, code: data.code, authUrl };
}

export async function checkPin(clientId, pinId) {
  const res = await jfetch(`${PLEX_TV}/api/v2/pins/${pinId}`, {
    headers: plexHeaders(clientId),
  });
  if (!res.ok) throw new Error(`PIN pruefen fehlgeschlagen: ${res.status}`);
  const data = await res.json();
  return data.authToken || null;
}

export async function getAccount(clientId, token) {
  const res = await jfetch(`${PLEX_TV}/api/v2/user`, {
    headers: plexHeaders(clientId, token),
  });
  if (!res.ok) return null;
  const u = await res.json();
  return { username: u.username || u.title, thumb: u.thumb, email: u.email };
}

// ---------- Server-Discovery ----------

export async function getResources(clientId, token) {
  const res = await jfetch(
    `${PLEX_TV}/api/v2/resources?includeHttps=1&includeRelay=1`,
    { headers: plexHeaders(clientId, token) }
  );
  if (!res.ok) throw new Error(`Resources fehlgeschlagen: ${res.status}`);
  const list = await res.json();
  return (list || []).filter(
    (r) => (r.provides || '').split(',').includes('server')
  );
}

// Waehlt fuer einen Server eine erreichbare Verbindung aus (lokal bevorzugt).
export async function pickConnection(server, clientId) {
  const conns = (server.connections || []).slice();
  // lokale zuerst, dann relay zuletzt
  conns.sort((a, b) => {
    const score = (c) => (c.local ? 0 : c.relay ? 2 : 1);
    return score(a) - score(b);
  });
  // Alle gleichzeitig testen (sonst bis zu 4 s Wartezeit je toter Adresse),
  // genommen wird die erste erreichbare in obiger Reihenfolge.
  const tests = conns.map((c) =>
    jfetch(`${c.uri}/identity`, { headers: plexHeaders(clientId, server.accessToken) }, 4000)
      .then((res) => res.ok)
      .catch(() => false)
  );
  for (let i = 0; i < conns.length; i++) {
    if (await tests[i]) return { uri: conns[i].uri, token: server.accessToken };
  }
  return null;
}

// Eindeutige ID des Servers hinter einer URL (entspricht clientIdentifier in resources).
export async function getServerId(base, clientId) {
  try {
    const res = await jfetch(`${base}/identity`, { headers: plexHeaders(clientId) }, 4000);
    return (await res.json())?.MediaContainer?.machineIdentifier || null;
  } catch (_) {
    return null;
  }
}

// ---------- Bibliothek ----------

export async function pmsGet(base, token, clientId, path, params = {}, timeoutMs) {
  const url = new URL(base + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await jfetch(url.toString(), {
    headers: plexHeaders(clientId, token),
  }, timeoutMs);
  if (!res.ok) throw new Error(`Plex ${path}: ${res.status}`);
  return res.json();
}

export async function getSections(base, token, clientId) {
  const data = await pmsGet(base, token, clientId, '/library/sections');
  const dir = data?.MediaContainer?.Directory || [];
  return dir
    .filter((d) => d.type === 'movie' || d.type === 'show')
    .map((d) => ({ key: d.key, title: d.title, type: d.type, agent: d.agent }));
}

// Normalisiert ein Plex-Item auf das, was das Frontend braucht.
function mapItem(it) {
  const plexGuid = it.guid && it.guid.startsWith('plex://') ? it.guid : null;
  const genres = (it.Genre || []).map((g) => g.tag);
  let watched = false;
  if (it.type === 'movie') watched = (it.viewCount || 0) > 0;
  else if (it.type === 'show')
    watched = it.leafCount && it.viewedLeafCount >= it.leafCount && it.leafCount > 0;
  return {
    ratingKey: it.ratingKey,
    type: it.type,
    title: it.title,
    year: it.year,
    thumb: it.thumb,
    art: it.art,
    genres,
    summary: it.summary,
    rating: it.rating,
    audienceRating: it.audienceRating,
    contentRating: it.contentRating,
    duration: it.duration,
    childCount: it.childCount,
    leafCount: it.leafCount,
    viewedLeafCount: it.viewedLeafCount,
    viewCount: it.viewCount || 0,
    watched,
    plexGuid,
  };
}

export async function getSectionItems(base, token, clientId, sectionKey, opts = {}) {
  const params = {
    'X-Plex-Container-Start': opts.start ?? 0,
    'X-Plex-Container-Size': opts.size ?? 100,
    includeGuids: 1,
  };
  if (opts.type) params.type = opts.type; // 1 = movie, 2 = show
  if (opts.sort) params.sort = opts.sort;
  if (opts.genre) params.genre = opts.genre;
  const data = await pmsGet(
    base,
    token,
    clientId,
    `/library/sections/${sectionKey}/all`,
    params
  );
  const mc = data?.MediaContainer || {};
  const items = (mc.Metadata || []).map(mapItem);
  return { total: mc.totalSize ?? mc.size ?? items.length, items };
}

// Bevorzugte Bibliothek je Typ; gibt es sie nicht, zaehlt die erste.
const PREFERRED = { movie: 'filme', show: 'serien' };
function pickSection(sections, type) {
  const list = sections.filter((s) => s.type === type);
  return list.find((s) => (s.title || '').trim().toLowerCase() === PREFERRED[type]) || list[0];
}

// Kompletter, schlanker Index aller Film- und Serien-Bibliotheken, die das Konto sehen darf.
// Der Laden braucht jeden Titel, Details kommen spaeter ueber getMetadata.
export async function getLibrary(base, token, clientId) {
  const all = await getSections(base, token, clientId);
  const main = ['movie', 'show'].map((t) => pickSection(all, t)).filter(Boolean);
  // Zuerst der Hauptraum, danach jede weitere Bibliothek als eigene Abteilung
  const sections = [...main, ...all.filter((s) => !main.includes(s))];
  const size = 500;
  const out = [];
  const libs = [];
  for (const sec of sections) {
    const isMain = main.includes(sec);
    const page = async (start) => {
      const data = await pmsGet(base, token, clientId, `/library/sections/${sec.key}/all`, {
        'X-Plex-Container-Start': start,
        'X-Plex-Container-Size': size,
      }, 60000);
      return data?.MediaContainer || {};
    };
    let first;
    try {
      first = await page(0);
    } catch (e) {
      if (isMain) throw e;
      continue; // eine defekte Nebenbibliothek soll nicht den ganzen Laden schliessen
    }
    libs.push({ key: String(sec.key), title: sec.title, type: sec.type, main: isMain, order: all.indexOf(sec) });
    const pages = [first];
    const starts = [];
    for (let s = size; s < (first.totalSize ?? 0); s += size) starts.push(s);
    // hoechstens 3 Seiten gleichzeitig, um den Plex-Server nicht zu ueberfahren
    while (starts.length) pages.push(...(await Promise.all(starts.splice(0, 3).map(page))));
    for (const mc of pages) {
      for (const it of mc.Metadata || []) {
        const m = mapItem(it);
        out.push({
          ratingKey: m.ratingKey,
          lib: String(sec.key),
          type: m.type,
          title: m.title,
          titleSort: it.titleSort,
          year: m.year,
          thumb: m.thumb,
          art: m.art,
          genres: m.genres,
          rating: m.audienceRating || m.rating,
          addedAt: it.addedAt,
          duration: it.duration,
          // Fuer die Sammlerecke; Plex liefert in Listen nur die wichtigsten Namen
          age: it.contentRating,
          leaves: it.leafCount,
          seenLeaves: it.viewedLeafCount,
          directors: (it.Director || []).map((d) => d.tag),
          cast: (it.Role || []).map((d) => d.tag),
          countries: (it.Country || []).map((d) => d.tag),
          studio: it.studio,
          viewedAt: it.lastViewedAt,
          watched: !!m.watched,
          plexGuid: m.plexGuid,
        });
      }
    }
  }
  return { libs, items: out };
}

export async function getGenres(base, token, clientId, sectionKey) {
  try {
    const data = await pmsGet(
      base,
      token,
      clientId,
      `/library/sections/${sectionKey}/genre`
    );
    const dir = data?.MediaContainer?.Directory || [];
    return dir.map((g) => ({ key: g.key, title: g.title }));
  } catch (_) {
    return [];
  }
}

export async function getMetadata(base, token, clientId, ratingKey) {
  const data = await pmsGet(
    base,
    token,
    clientId,
    `/library/metadata/${ratingKey}`,
    { includeGuids: 1 }
  );
  const it = data?.MediaContainer?.Metadata?.[0];
  if (!it) return null;
  const mapped = mapItem(it);
  mapped.directors = (it.Director || []).map((d) => d.tag);
  mapped.roles = (it.Role || []).slice(0, 8).map((r) => r.tag);
  mapped.studio = it.studio;
  mapped.tagline = it.tagline;
  mapped.viewOffset = it.viewOffset || 0;
  if (it.type === 'episode') Object.assign(mapped, { show: it.grandparentTitle, season: it.parentIndex, index: it.index, parentKey: it.parentRatingKey });
  return mapped;
}

// Trailer eines Titels: liefert den Part-Pfad auf dem Plex-Server oder null.
export async function getTrailer(base, token, clientId, ratingKey) {
  const data = await pmsGet(base, token, clientId, `/library/metadata/${ratingKey}/extras`);
  const list = (data?.MediaContainer?.Metadata || []).filter((e) => e.subtype === 'trailer');
  for (const extra of list.slice(0, 3)) {
    let media = extra.Media || [];
    if (!media.some((m) => m.Part?.[0]?.key) && extra.key?.startsWith('/')) {
      const full = await pmsGet(base, token, clientId, extra.key).catch(() => null);
      media = full?.MediaContainer?.Metadata?.[0]?.Media || [];
    }
    // Fuer den kleinen Fernseher reicht 720p; mkv & Co. spielt der Browser nicht
    const parts = media
      .map((m) => ({ h: m.height || 480, key: m.Part?.[0]?.key, c: m.container || m.Part?.[0]?.container }))
      .filter((m) => m.key?.startsWith('/') && (!m.c || ['mp4', 'mov', 'm4v', 'webm'].includes(m.c)));
    parts.sort((a, b) => (a.h > 720) - (b.h > 720) || (a.h > 720 ? a.h - b.h : b.h - a.h));
    if (parts[0]) return parts[0].key;
  }
  return null;
}

export async function getChildren(base, token, clientId, ratingKey) {
  const data = await pmsGet(
    base,
    token,
    clientId,
    `/library/metadata/${ratingKey}/children`
  );
  const mc = data?.MediaContainer || {};
  const items = (mc.Metadata || []).map((it) => ({
    ratingKey: it.ratingKey,
    type: it.type,
    title: it.title,
    index: it.index,
    thumb: it.thumb,
    leafCount: it.leafCount,
    viewedLeafCount: it.viewedLeafCount,
    duration: it.duration,
    viewOffset: it.viewOffset || 0,
    watched: it.type === 'episode' ? (it.viewCount || 0) > 0 :
      it.leafCount && it.viewedLeafCount >= it.leafCount && it.leafCount > 0,
    year: it.year,
    summary: it.summary,
  }));
  return { title: mc.title2, items };
}

// ---------- Watchlist (Plex Discover) ----------

// Laedt alle Seiten der Watchlist. Plex begrenzt die Seitengroesse und hat das Limit
// schon geaendert (Antwort dann 400) -> in dem Fall mit kleineren Seiten weitermachen.
async function fetchWatchlist(clientId, token) {
  const all = [];
  let size = 100;
  for (;;) {
    const url = new URL(`${DISCOVER}/library/sections/watchlist/all`);
    url.searchParams.set('X-Plex-Container-Start', all.length);
    url.searchParams.set('X-Plex-Container-Size', size);
    url.searchParams.set('includeGuids', 1);
    const res = await jfetch(url.toString(), { headers: plexHeaders(clientId, token) });
    if (res.status === 400 && size > 10) {
      size = Math.max(10, Math.floor(size / 2));
      continue;
    }
    if (!res.ok) throw new Error(`Merkliste laden fehlgeschlagen: ${res.status}`);
    const mc = (await res.json())?.MediaContainer || {};
    const items = mc.Metadata || [];
    all.push(...items);
    if (!items.length || all.length >= (mc.totalSize ?? all.length)) return all;
  }
}

export async function getWatchlist(clientId, token) {
  const items = await fetchWatchlist(clientId, token);
  return new Set(items.map((it) => it.guid).filter(Boolean));
}

// Volle Watchlist-Items (fuer den Merklisten-Raum) inkl. Discover-Thumb.
export async function getWatchlistItems(clientId, token) {
  const items = await fetchWatchlist(clientId, token);
  return items.map((it) => ({
    title: it.title,
    year: it.year,
    type: it.type,
    thumb: it.thumb || null,
    art: it.art || null,
    summary: it.summary,
    rating: it.rating,
    audienceRating: it.audienceRating,
    plexGuid: it.guid,
    onWatchlist: true,
    discover: true,
  }));
}

// Globale Suche ueber Plex-Hubs des eigenen Servers.
export async function searchHub(base, token, clientId, query) {
  const data = await pmsGet(base, token, clientId, '/hubs/search', {
    query,
    limit: 40,
    includeGuids: 1,
  });
  const hubs = data?.MediaContainer?.Hub || [];
  const items = [];
  for (const hub of hubs) {
    if (!['movie', 'show'].includes(hub.type)) continue;
    for (const it of hub.Metadata || []) items.push(mapItem(it));
  }
  return items;
}

// Discover-Bilder: volle URLs ueber den oeffentlichen Plex-Bilddienst (ohne Token),
// relative Pfade ueber den Metadaten-Dienst mit Account-Token.
export async function fetchDiscoverImage(token, pathStr, w, h) {
  let url;
  if (/^https?:\/\//.test(pathStr)) {
    url = new URL('https://images.plex.tv/photo');
    url.searchParams.set('size', w <= 360 ? 'medium-360' : 'large-1280');
    url.searchParams.set('scale', '1');
    url.searchParams.set('url', pathStr);
  } else {
    url = new URL('https://metadata.provider.plex.tv/photo/:/transcode');
    url.searchParams.set('width', w);
    url.searchParams.set('height', h);
    url.searchParams.set('minSize', '1');
    url.searchParams.set('upscale', '1');
    url.searchParams.set('url', pathStr);
    url.searchParams.set('X-Plex-Token', token);
  }
  return jfetch(url.toString(), {}, 12000);
}

// Steht dieser Titel inzwischen in irgendeiner Bibliothek des Servers?
export async function hasGuid(base, token, clientId, guid) {
  const data = await pmsGet(base, token, clientId, '/library/all', { guid, 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 5 });
  return (data?.MediaContainer?.Metadata || []).some((m) => m.guid === guid);
}

// Fortschritt bzw. "gesehen" im eigenen Konto vermerken
export async function report(base, token, clientId, ratingKey, seconds, done) {
  const params = { key: ratingKey, identifier: 'com.plexapp.plugins.library' };
  if (!done) Object.assign(params, { time: Math.floor(seconds * 1000), state: 'playing' });
  const url = new URL(`${base}/:/${done ? 'scrobble' : 'progress'}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await jfetch(url.toString(), { headers: plexHeaders(clientId, token) });
  if (!res.ok) throw new Error(`Plex ${res.status}`);
}

// Suche in der gesamten Plex-Datenbank, nicht nur auf dem eigenen Server.
export async function searchDiscover(clientId, token, query) {
  const url = new URL(`${DISCOVER}/library/search`);
  for (const [k, v] of Object.entries({ query, limit: 20, searchTypes: 'movies,tv', searchProviders: 'discover', includeMetadata: 1 })) url.searchParams.set(k, v);
  const res = await jfetch(url.toString(), { headers: plexHeaders(clientId, token) });
  if (!res.ok) throw new Error(`Plex-Suche fehlgeschlagen: ${res.status}`);
  const groups = (await res.json())?.MediaContainer?.SearchResults || [];
  const seen = new Set();
  return groups
    .flatMap((g) => g.SearchResult || [])
    .map((r) => r.Metadata)
    .filter((m) => m && ['movie', 'show'].includes(m.type) && m.guid && !seen.has(m.guid) && seen.add(m.guid))
    .slice(0, 20)
    .map((m) => ({ guid: m.guid, title: m.title, year: m.year, type: m.type, thumb: m.thumb || null }));
}

// ratingKey = globale Plex-Metadaten-ID (Suffix aus plex://movie/<id>)
function globalId(plexGuid) {
  if (!plexGuid) return null;
  const m = plexGuid.match(/plex:\/\/[^/]+\/([a-f0-9]+)/i);
  return m ? m[1] : null;
}

export async function watchlistAction(clientId, token, plexGuid, add) {
  const id = globalId(plexGuid);
  if (!id) throw new Error('Kein gueltiger Plex-GUID');
  const action = add ? 'addToWatchlist' : 'removeFromWatchlist';
  const url = new URL(`${DISCOVER}/actions/${action}`);
  url.searchParams.set('ratingKey', id);
  const res = await jfetch(url.toString(), {
    method: 'PUT',
    headers: plexHeaders(clientId, token),
  });
  if (!res.ok && res.status !== 200) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Watchlist ${action} fehlgeschlagen: ${res.status} ${txt}`);
  }
  return true;
}

export { PRODUCT };
