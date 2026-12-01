import type { Episode, MediaItem, WatchProgress } from '../types/models';
import { imdbIdOf } from './localize';
import { mapTmdbDetail, mapTmdbEpisodes, type TmdbDetailAnswer } from './tmdbDetail';
import { desktopApi } from './tauri';

export interface NewEpisodeAlert {
  item: MediaItem;
  season: number;
  episode: number;
  episodeTitle: string;
  still: string;
  airDate: string;
}

const RECENT_DAYS = 21;
const MAX_TRACKED_SHOWS = 10;
const CACHE_TTL_MS = 30 * 60_000;

let cachedKey = '';
let cachedAt = 0;
let cachedAlerts: NewEpisodeAlert[] = [];

/** Parses "YYYY-MM-DD" as UTC midnight epoch ms, or NaN when invalid. */
function parseIsoDay(iso: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((iso || '').trim());
  if (!m) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** Local calendar date as "YYYY-MM-DD". */
export function localIsoDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Pure check: returns the newest episode aired in the last `recentDays` days (up to `todayIso`)
 * that is strictly after the viewer's furthest started/watched episode for this show (or unseen
 * if the show is only in My List with no watch history), or null if none qualifies.
 */
export function pickNewEpisode(
  item: MediaItem,
  episodes: Episode[],
  watchProgress: WatchProgress[],
  todayIso: string,
  recentDays = RECENT_DAYS,
): NewEpisodeAlert | null {
  const todayMs = parseIsoDay(todayIso);
  if (!Number.isFinite(todayMs) || episodes.length === 0) return null;
  const minMs = todayMs - recentDays * 86_400_000;

  const progressForShow = watchProgress.filter((w) => w.itemId === item.id && w.season > 0 && w.episode > 0);
  const startedKeys = new Set(progressForShow.map((w) => `${w.season}:${w.episode}`));
  let maxS = 0;
  let maxE = 0;
  for (const w of progressForShow) {
    if (w.season > maxS || (w.season === maxS && w.episode > maxE)) {
      maxS = w.season;
      maxE = w.episode;
    }
  }

  let best: { ep: Episode; airMs: number } | null = null;
  for (const ep of episodes) {
    if (ep.season <= 0 || ep.number <= 0 || !ep.released) continue;
    const airMs = parseIsoDay(ep.released);
    if (!Number.isFinite(airMs) || airMs > todayMs || airMs < minMs) continue;
    if (startedKeys.has(`${ep.season}:${ep.number}`)) continue;
    // Never flag the last watched/started episode or any earlier episode as "Nuevo".
    if (maxS > 0 && (ep.season < maxS || (ep.season === maxS && ep.number <= maxE))) continue;
    if (
      !best ||
      airMs > best.airMs ||
      (airMs === best.airMs && (ep.season > best.ep.season || (ep.season === best.ep.season && ep.number > best.ep.number)))
    ) {
      best = { ep, airMs };
    }
  }
  if (!best) return null;

  return {
    item,
    season: best.ep.season,
    episode: best.ep.number,
    episodeTitle: best.ep.title || `Episodio ${best.ep.number}`,
    still: best.ep.thumbnail || item.backdrop || item.poster,
    airDate: best.ep.released,
  };
}

/** Collects up to `MAX_TRACKED_SHOWS` unique series/anime from Continue Watching and My List. */
export function collectTrackedShows(watchProgress: WatchProgress[], myList: MediaItem[]): MediaItem[] {
  const seen = new Set<string>();
  const out: MediaItem[] = [];

  const sortedProgress = [...watchProgress].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const w of sortedProgress) {
    if (w.type === 'movie' || seen.has(w.itemId)) continue;
    if (!imdbIdOf({ id: w.itemId })) continue;
    seen.add(w.itemId);
    out.push({
      id: w.itemId,
      type: w.type,
      title: w.title,
      year: '',
      score: '',
      duration: '',
      genres: [],
      synopsis: '',
      poster: w.poster,
      backdrop: w.backdrop,
      isAnime: w.type === 'anime',
    });
    if (out.length >= MAX_TRACKED_SHOWS) return out;
  }

  for (const it of myList) {
    if (it.type === 'movie' || seen.has(it.id)) continue;
    if (!imdbIdOf(it)) continue;
    seen.add(it.id);
    out.push(it);
    if (out.length >= MAX_TRACKED_SHOWS) return out;
  }
  return out;
}

/**
 * Checks followed series/anime in the background via the local TMDB core and returns recently
 * aired unseen episodes, sorted newest airDate first. Cached for 30 minutes per tracked set.
 */
export async function loadNewEpisodes(
  watchProgress: WatchProgress[],
  myList: MediaItem[],
): Promise<NewEpisodeAlert[]> {
  const shows = collectTrackedShows(watchProgress, myList);
  if (shows.length === 0) return [];

  const todayIso = localIsoDate();
  const progressSig = watchProgress
    .filter((w) => w.season > 0 && w.episode > 0)
    .map((w) => `${w.itemId}:${w.season}:${w.episode}`)
    .sort()
    .join(';');
  const key = `${todayIso}|${shows.map((s) => s.id).join(',')}|${progressSig}`;
  if (key === cachedKey && Date.now() - cachedAt < CACHE_TTL_MS) {
    return cachedAlerts;
  }

  const results = await Promise.all(
    shows.map(async (show): Promise<NewEpisodeAlert | null> => {
      const imdb = imdbIdOf(show);
      if (!imdb) return null;
      try {
        const res = await desktopApi.tmdb<TmdbDetailAnswer>(`detail:${imdb}`);
        const mapped = mapTmdbDetail(show, res);
        if (!mapped || !mapped.isTv || !mapped.tmdbId || mapped.seasons.length === 0) return null;
        const latestSeason = mapped.seasons[mapped.seasons.length - 1];
        const epRes = await desktopApi.tmdb<{ episodes?: unknown }>(`episodes:${mapped.tmdbId}:${latestSeason}`);
        const eps = mapTmdbEpisodes(imdb, latestSeason, epRes?.episodes, mapped.item.backdrop);
        return pickNewEpisode(mapped.item, eps, watchProgress, todayIso);
      } catch {
        return null;
      }
    }),
  );

  const alerts = results
    .filter((x): x is NewEpisodeAlert => x !== null)
    .sort((a, b) => b.airDate.localeCompare(a.airDate));

  cachedKey = key;
  cachedAt = Date.now();
  cachedAlerts = alerts;
  return alerts;
}
