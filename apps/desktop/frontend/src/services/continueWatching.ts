import type { WatchProgress } from '../types/models';

/**
 * Share of an episode after which it counts as watched (credits usually start here).
 * Same value on Android (`WatchProgress.isFinished` in Models.kt) and in the player resume.
 */
export const FINISHED_RATIO = 0.92;

/** Same threshold the player uses to treat an entry as watched. */
export function isFinished(e: Pick<WatchProgress, 'positionMs' | 'durationMs'>): boolean {
  return e.durationMs > 60_000 && e.positionMs / e.durationMs >= FINISHED_RATIO;
}

/**
 * "Seguir viendo" row: one card per title, the episode watched most recently.
 * Older episodes stay in history (Detail resume) but never show as extra cards.
 * When that episode was finished the card offers the next one ("Siguiente", from 0);
 * after the last episode (or a movie) the title leaves the row.
 */
export function continueWatchingRow(entries: WatchProgress[]): WatchProgress[] {
  const seen = new Set<string>();
  const out: WatchProgress[] = [];
  for (const e of [...entries].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))) {
    if (seen.has(e.itemId)) continue;
    seen.add(e.itemId);
    if (!isFinished(e)) out.push(e);
    else if (e.nextSeason && e.nextEpisode) {
      out.push({
        ...e,
        season: e.nextSeason,
        episode: e.nextEpisode,
        episodeTitle: e.nextEpisodeTitle || '',
        positionMs: 0,
        durationMs: 0,
        upNext: true,
      });
    }
  }
  return out;
}

/** The title's most recently played entry (any episode), or undefined. */
export function latestProgress(entries: WatchProgress[], itemId: string): WatchProgress | undefined {
  let best: WatchProgress | undefined;
  for (const e of entries) {
    if (e.itemId === itemId && (!best || (e.updatedAt || 0) > (best.updatedAt || 0))) best = e;
  }
  return best;
}

/**
 * Episode the Detail page offers to resume, like the big streaming apps do:
 * the episode played last (whatever its number), or the next one when that episode was finished.
 * `episodes` must be in play order (season, then number). Null when nothing was played yet
 * or the finished episode has no loaded successor.
 */
export function resumeEpisodeOf<E extends { season: number; number: number }>(
  entries: WatchProgress[],
  itemId: string,
  episodes: E[],
): { episode: E; next: boolean } | null {
  const last = latestProgress(entries, itemId);
  if (!last || last.season <= 0) return null;
  const idx = episodes.findIndex((e) => e.season === last.season && e.number === last.episode);
  if (idx < 0) return null;
  if (!isFinished(last)) return { episode: episodes[idx], next: false };
  return idx + 1 < episodes.length ? { episode: episodes[idx + 1], next: true } : null;
}
