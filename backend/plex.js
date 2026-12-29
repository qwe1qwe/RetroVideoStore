// Plex-API-Helfer: PIN-Login, Server-Discovery, Bibliotheken, Watchlist.
// Nutzt das in Node 20+ eingebaute fetch.

const PLEX_TV = 'https://plex.tv';
const DISCOVER = 'https://discover.provider.plex.tv';

const PRODUCT = 'Retro Video Store';
const VERSION = '1.0.0';
const DEVICE = 'Retro Video Store';
const PLATFORM = 'Web';

function plexHeaders(clientId, token) {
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
  for (const c of conns) {
    try {
      const res = await jfetch(
        `${c.uri}/identity`,
        { headers: plexHeaders(clientId, server.accessToken) },
        4000
      );
      if (res.ok) return { uri: c.uri, token: server.accessToken };
    } catch (_) {
      /* naechste Verbindung testen */
    }
  }
  return null;
}

// ---------- Bibliothek ----------

export async function pmsGet(base, token, clientId, path, params = {}) {
  const url = new URL(base + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await jfetch(url.toString(), {
    headers: plexHeaders(clientId, token),
  });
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
  return mapped;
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
    watched:
      it.leafCount && it.viewedLeafCount >= it.leafCount && it.leafCount > 0,
    year: it.year,
    summary: it.summary,
  }));
  return { title: mc.title2, items };
}

// Bild-Transcode-URL des PMS (wird vom Backend geproxyt).
export function imageUrl(base, token, path, w, h) {
  const inner = encodeURIComponent(`${path}?X-Plex-Token=${token}`);
  const u = new URL(base + '/photo/:/transcode');
  u.searchParams.set('width', w);
  u.searchParams.set('height', h);
  u.searchParams.set('minSize', '1');
  u.searchParams.set('upscale', '1');
  u.searchParams.set('url', `${path}`);
  u.searchParams.set('X-Plex-Token', token);
  return u.toString();
}

// ---------- Watchlist (Plex Discover) ----------

export async function getWatchlist(clientId, token) {
  const guids = new Set();
  let start = 0;
  const size = 300;
  for (let i = 0; i < 20; i++) {
    const url = new URL(`${DISCOVER}/library/sections/watchlist/all`);
    url.searchParams.set('X-Plex-Container-Start', start);
    url.searchParams.set('X-Plex-Container-Size', size);
    const res = await jfetch(url.toString(), {
      headers: plexHeaders(clientId, token),
    });
    if (!res.ok) break;
    const data = await res.json();
    const items = data?.MediaContainer?.Metadata || [];
    for (const it of items) {
      if (it.guid) guids.add(it.guid);
    }
    const total = data?.MediaContainer?.totalSize ?? items.length;
    start += size;
    if (start >= total || items.length === 0) break;
  }
  return guids;
}

// Volle Watchlist-Items (fuer den Merklisten-Raum) inkl. Discover-Thumb.
export async function getWatchlistItems(clientId, token) {
  const out = [];
  let start = 0;
  const size = 300;
  for (let i = 0; i < 20; i++) {
    const url = new URL(`${DISCOVER}/library/sections/watchlist/all`);
    url.searchParams.set('X-Plex-Container-Start', start);
    url.searchParams.set('X-Plex-Container-Size', size);
    url.searchParams.set('includeGuids', 1);
    const res = await jfetch(url.toString(), {
      headers: plexHeaders(clientId, token),
    });
    if (!res.ok) break;
    const data = await res.json();
    const items = data?.MediaContainer?.Metadata || [];
    for (const it of items) {
      out.push({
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
      });
    }
    const total = data?.MediaContainer?.totalSize ?? items.length;
    start += size;
    if (start >= total || items.length === 0) break;
  }
  return out;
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

// Discover-Bild-URL (Account-Token).
export async function fetchDiscoverImage(token, pathStr, w, h) {
  const url = new URL('https://metadata.provider.plex.tv/photo/:/transcode');
  url.searchParams.set('width', w);
  url.searchParams.set('height', h);
  url.searchParams.set('minSize', '1');
  url.searchParams.set('upscale', '1');
  url.searchParams.set('url', pathStr);
  url.searchParams.set('X-Plex-Token', token);
  return jfetch(url.toString(), {}, 12000);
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
