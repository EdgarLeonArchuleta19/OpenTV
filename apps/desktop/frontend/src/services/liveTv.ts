import type {
  EpgNowNext,
  EpgProgram,
  InstalledPlugin,
  LiveChannel,
  M3uPlaylist,
  PluginLiveChannel,
} from '../types/models';
import { desktopApi } from './tauri';
import { jsPluginRunner } from './jsPlugins';
import { guessGuideCountry, isPlaceholderGuide } from './liveSchedule';
import { stremioBaseFromUrl } from './catalogs';

const ADULT_RE = /\b(xxx|adult|adulto|adultos|porn|porno|erotic|erotico|18\+|\+18|onlyfans|sex|hentai|nsfw)\b/i;

function parseM3uFallback(text: string): Array<Record<string, unknown>> {
  const lines = text.split(/\r?\n/);
  const head = lines[0] || '';
  const epgMatch = /(?:x-tvg-url|url-tvg)="([^"]+)"/i.exec(head);
  const globalEpg = epgMatch ? epgMatch[1].split(',')[0].trim() : '';
  const out: Array<Record<string, unknown>> = [];
  let cur: Record<string, string> | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      const attr = (k: string) => {
        const m = new RegExp(`${k}="([^"]*)"`, 'i').exec(line);
        return m ? m[1] : '';
      };
      const comma = line.lastIndexOf(',');
      cur = {
        name: comma >= 0 ? line.slice(comma + 1).trim() : '',
        logo: attr('tvg-logo'),
        group: attr('group-title') || 'General',
        tvgId: attr('tvg-id'),
        tvgName: attr('tvg-name'),
        epg: globalEpg,
      };
    } else if (!line.startsWith('#') && cur) {
      out.push({ ...cur, url: line });
      cur = null;
    }
  }
  return out;
}

type ChannelList = { channels: LiveChannel[]; epgUrls: string[] };

// In-memory caches so re-entering Live TV is instant instead of re-downloading
// and re-parsing every playlist and EPG. A manual reload passes `force`.
const CHANNELS_TTL_MS = 15 * 60_000;
const EPG_TTL_MS = 5 * 60_000;
const channelCache = new Map<string, { at: number; value: ChannelList }>();
const epgCache = new Map<string, { at: number; value: Record<string, EpgNowNext> }>();

const STREMIO_LIVE_PREFIX = 'stremio-live://';

export function isStremioLivePlugin(p: InstalledPlugin): boolean {
  if (p.disabled || p.kind !== 'stremio') return false;
  return (p.catalogs || []).some((c) => c.type === 'tv' || c.type === 'channel');
}

function livePlugins(plugins: InstalledPlugin[]): InstalledPlugin[] {
  return plugins.filter(
    (p) => !p.disabled && (p.kind === 'live-web' || Boolean(p.hasLive) || isStremioLivePlugin(p)),
  );
}

function playlistsKey(playlists: M3uPlaylist[], plugins: InstalledPlugin[] = []): string {
  const lists = playlists
    .filter((p) => p.enabled && p.url)
    .map((p) => `${p.id}|${p.url}|${p.allowLan ? 1 : 0}`)
    .join('||');
  const sources = livePlugins(plugins)
    .map((p) => `${p.id}|${p.url}|${p.allowLan ? 1 : 0}`)
    .join('||');
  return `${lists}::${sources}`;
}

/** Cached channel list for these playlists, if still fresh (sync, for first render). */
/** "Borrar caché": drops in-memory channel lists and EPG now/next. */
export function clearLiveTvCache(): void {
  channelCache.clear();
  epgCache.clear();
  supplementCache.clear();
}

export function peekLiveChannels(playlists: M3uPlaylist[], plugins: InstalledPlugin[] = []): ChannelList | undefined {
  const hit = channelCache.get(playlistsKey(playlists, plugins));
  return hit && Date.now() - hit.at < CHANNELS_TTL_MS ? hit.value : undefined;
}

/** Cached now/next map for these EPG urls, if still fresh. */
export function peekEpgNowNext(epgUrls: string[]): Record<string, EpgNowNext> | undefined {
  const hit = epgCache.get(epgUrls.join('||'));
  return hit && Date.now() - hit.at < EPG_TTL_MS ? hit.value : undefined;
}

export async function loadLiveChannels(
  playlists: M3uPlaylist[],
  plugins: InstalledPlugin[] = [],
  force = false,
): Promise<ChannelList> {
  const key = playlistsKey(playlists, plugins);
  if (!force) {
    const cached = peekLiveChannels(playlists, plugins);
    if (cached) return cached;
  }
  const value = await fetchLiveChannels(playlists, plugins);
  // Never cache an empty list: one failed page load would hide Live TV for the whole TTL.
  if (value.channels.length > 0) channelCache.set(key, { at: Date.now(), value });
  return value;
}

/**
 * Stable id for a plugin channel: FNV-1a (32-bit, UTF-16 units) of the stream URL, so
 * favorites survive a page reordering its streams. Same hash as live_sources.rs and
 * LiveChannelId.kt.
 */
export function liveChannelId(pluginId: string, url: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < url.length; i++) {
    h ^= url.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${pluginId}_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

function pluginChannel(
  plugin: InstalledPlugin,
  row: PluginLiveChannel,
  epgUrls: Set<string>,
): LiveChannel {
  const epgUrl = String(row.epgUrl || '').trim();
  if (epgUrl) epgUrls.add(epgUrl);
  return {
    id: liveChannelId(plugin.id, row.url),
    name: row.name,
    url: row.url,
    logo: row.logo || '',
    group: row.group || 'En vivo',
    tvgId: row.tvgId || '',
    tvgName: row.tvgName || row.name,
    epgUrl,
    userAgent: row.userAgent || '',
    referrer: row.referrer || '',
    headers: row.headers || {},
    playlistId: plugin.id,
    allowLan: Boolean(plugin.allowLan),
  };
}

async function fetchLiveChannels(playlists: M3uPlaylist[], plugins: InstalledPlugin[]): Promise<ChannelList> {
  const enabled = playlists.filter((p) => p.enabled && p.url);
  const sources = livePlugins(plugins);
  if (enabled.length === 0 && sources.length === 0) return { channels: [], epgUrls: [] };

  const epgUrls = new Set<string>();
  const batches = await Promise.all(
    enabled.map(async (pl) => {
      const res = await desktopApi.service<{
        channels?: Array<Record<string, unknown>>;
      }>('fetchM3u', { url: pl.url, allowLan: Boolean(pl.allowLan) });

      let rawChannels = res?.channels || [];
      if (rawChannels.length === 0 && !res) {
        try {
          const r = await fetch(pl.url);
          if (r.ok) rawChannels = parseM3uFallback(await r.text());
        } catch {
          // ignore network / CORS failure outside Tauri
        }
      }

      return rawChannels
        .map((c, idx): LiveChannel | null => {
          const url = String(c.streamUrl || c.url || '').trim();
          const name = String(c.name || '').trim();
          const group = String(c.group || 'General').trim() || 'General';
          if (!url || !name) return null;
          if (ADULT_RE.test(group) || ADULT_RE.test(name)) return null;
          const epgUrl = String(c.epg || c.epgUrl || '').trim();
          if (epgUrl) epgUrls.add(epgUrl);
          return {
            id: `${pl.id}_${idx}`,
            name,
            url,
            logo: String(c.logo || ''),
            group,
            tvgId: String(c.tvgId || ''),
            tvgName: String(c.tvgName || ''),
            epgUrl,
            userAgent: String(c.userAgent || ''),
            referrer: String(c.referrer || ''),
            playlistId: pl.id,
            allowLan: Boolean(pl.allowLan),
          };
        })
        .filter((x): x is LiveChannel => x !== null);
    }),
  );

  const webSources = sources.filter((p) => p.kind === 'live-web');
  const webBatches = await Promise.all(
    webSources.map(async (plugin) => {
      const res = await desktopApi.service<{ channels?: PluginLiveChannel[] }>('liveSources', {
        url: plugin.baseUrl || plugin.url,
        allowLan: Boolean(plugin.allowLan),
      });
      return (res?.channels || []).map((row) => pluginChannel(plugin, row, epgUrls));
    }),
  );

  const jsResults = await jsPluginRunner.fetchLiveChannels(plugins);
  const jsChannels = jsResults.flatMap((result) => {
    const plugin = plugins.find((p) => p.id === result.pluginId);
    if (!plugin) return [];
    return result.channels.map((row) => pluginChannel(plugin, row, epgUrls));
  });

  const stremioTvSources = sources.filter(isStremioLivePlugin);
  const stremioTvBatches = await Promise.all(
    stremioTvSources.map((plugin) => fetchStremioTvPlugin(plugin)),
  );

  const seen = new Set<string>();
  const channels = [...batches.flat(), ...webBatches.flat(), ...jsChannels, ...stremioTvBatches.flat()].filter((c) => {
    if (ADULT_RE.test(c.name) || ADULT_RE.test(c.group)) return false;
    if (seen.has(c.url)) return false;
    seen.add(c.url);
    return true;
  });

  return { channels, epgUrls: Array.from(epgUrls) };
}

async function fetchJsonTimeout(url: string, ms = 8000): Promise<Record<string, unknown> | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchStremioTvPlugin(plugin: InstalledPlugin): Promise<LiveChannel[]> {
  const baseUrl = (plugin.baseUrl || stremioBaseFromUrl(plugin.url)).replace(/\/+$/, '');
  if (!baseUrl) return [];
  const tvCats = (plugin.catalogs || []).filter((c) => c.type === 'tv' || c.type === 'channel');
  if (tvCats.length === 0) return [];

  const out: LiveChannel[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < Math.min(tvCats.length, 8); i++) {
    const cat = tvCats[i];
    const catUrl = `${baseUrl}/catalog/${encodeURIComponent(cat.type)}/${encodeURIComponent(cat.id)}.json`;
    const data = await fetchJsonTimeout(catUrl, 8000);
    const metas = Array.isArray(data?.metas) ? (data.metas as Array<Record<string, unknown>>) : [];
    for (const m of metas) {
      const metaId = String(m.id || '').trim();
      const name = String(m.name || '').trim();
      if (!metaId || !name || seenIds.has(metaId)) continue;
      seenIds.add(metaId);
      const genres = Array.isArray(m.genres) ? m.genres.map((g) => String(g || '').trim()).filter(Boolean) : [];
      const group = genres[0] || cat.name || plugin.name || 'TV en vivo';
      if (ADULT_RE.test(name) || ADULT_RE.test(group)) continue;
      const virtualUrl = `${STREMIO_LIVE_PREFIX}${encodeURIComponent(baseUrl)}|${encodeURIComponent(cat.type)}|${encodeURIComponent(metaId)}`;
      out.push({
        id: liveChannelId(plugin.id, virtualUrl),
        name,
        url: virtualUrl,
        logo: String(m.logo || m.poster || '').trim(),
        group,
        tvgId: '',
        tvgName: name,
        epgUrl: '',
        userAgent: '',
        referrer: '',
        headers: {},
        playlistId: plugin.id,
        allowLan: Boolean(plugin.allowLan),
      });
    }
    // If the first catalog is already an all-channels master list, skip redundant category fetches.
    if (i === 0 && out.length >= 30) break;
  }
  return out;
}

function parseProgram(raw: Record<string, unknown> | undefined): EpgProgram | undefined {
  if (!raw) return undefined;
  const title = String(raw.t || raw.title || '').trim();
  if (!title) return undefined;
  return {
    title,
    description: String(raw.d || raw.desc || raw.description || ''),
    startMs: Number(raw.s || raw.start || 0),
    endMs: Number(raw.e || raw.stop || raw.end || 0),
  };
}

export async function loadEpgNowNext(
  epgUrls: string[],
  channels: LiveChannel[],
  force = false,
): Promise<Record<string, EpgNowNext>> {
  if (epgUrls.length === 0 || channels.length === 0) return {};
  if (!force) {
    const cached = peekEpgNowNext(epgUrls);
    if (cached) return cached;
  }
  const value = await fetchEpgNowNext(epgUrls, channels);
  if (Object.keys(value).length > 0) epgCache.set(epgUrls.join('||'), { at: Date.now(), value });
  return value;
}

async function fetchEpgNowNext(epgUrls: string[], channels: LiveChannel[]): Promise<Record<string, EpgNowNext>> {

  const out: Record<string, EpgNowNext> = {};
  const now = Date.now();

  await Promise.all(
    epgUrls.slice(0, 4).map(async (epgUrl) => {
      const ids = Array.from(
        new Set(
          channels
            .filter((c) => !c.epgUrl || c.epgUrl === epgUrl)
            .map((c) => c.tvgId || c.tvgName)
            .filter(Boolean),
        ),
      ).slice(0, 240);
      if (ids.length === 0) return;

      const res = await desktopApi.service<{
        programmes?: Record<string, Array<Record<string, unknown>>>;
      }>('epg', {
        url: epgUrl,
        ids,
        allowLan: channels.some((c) => c.epgUrl === epgUrl && c.allowLan),
      });

      for (const [key, list] of Object.entries(res?.programmes || {})) {
        if (!Array.isArray(list) || list.length === 0) continue;
        const parsed = list.map((p) => parseProgram(p)).filter((x): x is EpgProgram => x !== undefined);
        const current = parsed.find((p) => p.startMs <= now && p.endMs > now);
        const upcoming = parsed.find((p) => p.startMs > (current ? current.startMs : now));
        if (current || upcoming) {
          out[key.toLowerCase()] = { now: current, next: upcoming };
        }
      }
    }),
  );

  return out;
}

async function loadOwnSchedule(channel: LiveChannel): Promise<EpgProgram[]> {
  if (!channel.epgUrl) return [];
  const id = channel.tvgId || channel.tvgName || channel.name;
  if (!id) return [];
  const res = await desktopApi.service<{
    programmes?: Array<Record<string, unknown>>;
  }>('epgSchedule', { url: channel.epgUrl, id, allowLan: Boolean(channel.allowLan) });
  return (res?.programmes || [])
    .map((x) => parseProgram(x))
    .filter((x): x is EpgProgram => x !== undefined);
}

/** 12 h schedule of a channel; a missing or placeholder guide is replaced by the supplementary one. */
export async function loadChannelSchedule12h(channel: LiveChannel): Promise<EpgProgram[]> {
  const own = await loadOwnSchedule(channel).catch(() => [] as EpgProgram[]);
  if (own.length > 0 && !isPlaceholderGuide(channelNames(channel), own)) return own;
  const extra = await loadEpgSupplement(channel);
  return extra.length > 0 ? extra : own;
}

// Supplementary guide (core `epgSupplement`, public epgshare01 guides), cached per channel.
const SUPPLEMENT_TTL_MS = 30 * 60_000;
const SUPPLEMENT_NOW_NEXT_MAX = 24;
const supplementCache = new Map<string, { at: number; value: Promise<EpgProgram[]> }>();

function channelNames(channel: LiveChannel): string[] {
  return [channel.name, channel.tvgName].filter(Boolean);
}

/** Key of a channel in the now/next map (tvg-id, tvg-name, or its url when it has neither). */
export function epgKeyOf(channel: LiveChannel): string {
  return (channel.tvgId || channel.tvgName || `url:${channel.url}`).toLowerCase();
}

/** Programmes of `channel` in the supplementary guide (empty when no confident match). */
export function loadEpgSupplement(channel: LiveChannel): Promise<EpgProgram[]> {
  const country = guessGuideCountry(channel);
  const key = `${country}|${channel.name}`;
  const hit = supplementCache.get(key);
  if (hit && Date.now() - hit.at < SUPPLEMENT_TTL_MS) {
    return hit.value.then((list) => list.filter((p) => p.endMs > Date.now()));
  }
  const value = desktopApi
    .service<{ programmes?: Array<Record<string, unknown>> }>('epgSupplement', { name: channel.name, country })
    .then((res) =>
      (res?.programmes || []).map((x) => parseProgram(x)).filter((x): x is EpgProgram => x !== undefined),
    )
    .catch(() => [] as EpgProgram[]);
  supplementCache.set(key, { at: Date.now(), value });
  return value;
}

function nowNextOf(list: EpgProgram[], now: number): EpgNowNext | undefined {
  const current = list.find((p) => p.startMs <= now && p.endMs > now);
  const upcoming = list.find((p) => p.startMs > (current ? current.startMs : now));
  return current || upcoming ? { now: current, next: upcoming } : undefined;
}

/** Now/next built from a schedule (for a channel whose own guide was replaced). */
export function nowNextFromSchedule(list: EpgProgram[]): EpgNowNext | undefined {
  return nowNextOf(list, Date.now());
}

/**
 * Now/next from the supplementary guide for the channels whose own guide is placeholder-only
 * ("Azteca UNO -1" every hour). Returns only the entries to patch into the now/next map.
 */
export async function loadSupplementNowNext(
  channels: LiveChannel[],
  epgMap: Record<string, EpgNowNext>,
): Promise<Record<string, EpgNowNext>> {
  const seen = new Set<string>();
  const targets = channels.filter((c) => {
    const key = epgKeyOf(c);
    const own = epgMap[key];
    if (!own || seen.has(key)) return false;
    if (!isPlaceholderGuide(channelNames(c), [own.now, own.next])) return false;
    seen.add(key);
    return true;
  }).slice(0, SUPPLEMENT_NOW_NEXT_MAX);

  const out: Record<string, EpgNowNext> = {};
  // A few at a time: the core downloads each country's guide once and answers the rest from memory.
  for (let i = 0; i < targets.length; i += 4) {
    await Promise.all(
      targets.slice(i, i + 4).map(async (c) => {
        const pair = nowNextOf(await loadEpgSupplement(c), Date.now());
        if (pair) out[epgKeyOf(c)] = pair;
      }),
    );
  }
  return out;
}

export async function resolveLiveStream(channel: LiveChannel, forceProxy = false): Promise<string> {
  let targetUrl = channel.url;
  const headers: Record<string, string> = { ...(channel.headers || {}) };
  if (channel.userAgent) headers['User-Agent'] = channel.userAgent;
  if (channel.referrer) headers['Referer'] = channel.referrer;

  if (targetUrl.startsWith(STREMIO_LIVE_PREFIX)) {
    const parts = targetUrl.slice(STREMIO_LIVE_PREFIX.length).split('|');
    if (parts.length !== 3) return '';
    const [baseUrl, type, metaId] = parts.map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });
    const streamUrl = `${baseUrl}/stream/${encodeURIComponent(type)}/${encodeURIComponent(metaId)}.json`;
    const data = await fetchJsonTimeout(streamUrl, 10000);
    const streams = Array.isArray(data?.streams) ? (data.streams as Array<Record<string, unknown>>) : [];
    const pick = streams.find((s) => typeof s.url === 'string' && /^https?:\/\//i.test(s.url.trim()));
    if (!pick || typeof pick.url !== 'string') return '';
    targetUrl = pick.url.trim();
    const hints = pick.behaviorHints as { proxyHeaders?: { request?: Record<string, unknown> } } | undefined;
    const reqHeaders = hints?.proxyHeaders?.request;
    if (reqHeaders && typeof reqHeaders === 'object') {
      for (const [k, v] of Object.entries(reqHeaders)) {
        if (typeof v === 'string' && v.trim()) headers[k] = v.trim();
      }
    }
    // Proxy Stremio TV streams through Rust so HTTP streams and CORS-restricted CDNs play cleanly.
    forceProxy = true;
  }

  if (!forceProxy && Object.keys(headers).length === 0) return targetUrl;

  const res = await desktopApi.service<{ url?: string; proxyPath?: string }>('resolveExternal', {
    url: targetUrl,
    headers,
    forceProxy: true,
    allowLan: Boolean(channel.allowLan),
  });
  return res?.proxyPath || res?.url || targetUrl;
}
