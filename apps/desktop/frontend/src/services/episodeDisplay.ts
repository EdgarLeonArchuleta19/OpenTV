import type { Episode } from '../types/models';

/** Shown under an episode that has no synopsis in any source. */
export const EPISODE_NO_OVERVIEW = 'Sin descripción disponible por ahora.';

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
}

function positiveInt(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** Visible episode title: its own, or "Episodio N" when the sources gave none. */
export function episodeTitle(ep: Partial<Episode> | null | undefined): string {
  const t = text(ep?.title);
  if (t) return t;
  const n = Number(ep?.number);
  return Number.isInteger(n) && n > 0 ? `Episodio ${n}` : 'Episodio';
}

/** Visible synopsis, or a neutral placeholder. */
export function episodeOverview(ep: Partial<Episode> | null | undefined): string {
  return text(ep?.overview) || EPISODE_NO_OVERVIEW;
}

/**
 * Makes an episode from any source safe to render: every field has the right type, and the
 * title falls back to "Episodio N". Missing images stay empty (`EpisodeThumb` draws the
 * generic OpenTV artwork) and missing synopses stay empty (`episodeOverview` labels them).
 */
export function sanitizeEpisode(raw: Partial<Episode> | null | undefined, index = 0): Episode {
  const season = positiveInt(raw?.season, 1);
  const number = positiveInt(raw?.number, index + 1);
  const runtime = Number(raw?.runtimeMin);
  return {
    id: text(raw?.id) || `ep:${season}:${number}`,
    season,
    number,
    title: episodeTitle({ title: raw?.title, number }),
    overview: text(raw?.overview),
    thumbnail: text(raw?.thumbnail),
    released: text(raw?.released).slice(0, 10),
    ...(Number.isFinite(runtime) && runtime > 0 ? { runtimeMin: runtime } : {}),
  };
}
