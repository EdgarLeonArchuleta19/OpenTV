import type { HomeTabId, MediaItem } from '../types/models';

/**
 * Content selection for every browse section (pure helpers, no I/O).
 *
 * - TMDB (through the Rust core, `tmdb.rs`) is the source of every row: Inicio, Películas,
 *   Series (`cat:*`), Kids (`kids-*`, all-ages ratings) and Anime (`anime:*`).
 * - Cinemeta / Kitsu catalogs are only hidden fallbacks: a row whose core lists come back
 *   empty (no TMDB key, offline, error) loads its `url` instead.
 * - The first row of Kids and Anime drives the hero: its order rotates once a day.
 */

export const KIDS_LISTS = {
  moviesPopular: 'kids-movies-popular',
  moviesAnimated: 'kids-movies-animated',
  moviesTop: 'kids-movies-top',
  moviesAdventure: 'kids-movies-adventure',
  moviesComedy: 'kids-movies-comedy',
  moviesFantasy: 'kids-movies-fantasy',
  moviesMusic: 'kids-movies-music',
  moviesShort: 'kids-movies-short',
  tvPopular: 'kids-tv-popular',
  tvTop: 'kids-tv-top',
  tvAnimated: 'kids-tv-animated',
} as const;

/** Kitsu's current season (Kitsu ids): second choice for the first Anime row. */
export const ANIME_SEASON_LIST = 'anime-season';

/** TMDB anime lists served by the core (Japanese animation, `tt…` ids). */
export const ANIME_LISTS = {
  season: 'anime:season',
  airing: 'anime:airing',
  popular: 'anime:popular',
  top: 'anime:top',
  action: 'anime:action',
  scifi: 'anime:scifi',
  comedy: 'anime:comedy',
  drama: 'anime:drama',
  romance: 'anime:romance',
  mystery: 'anime:mystery',
  classics: 'anime:classics',
  movies: 'anime:movies',
} as const;

/** TMDB genre ids used by the `cat:<kind>:genre:<id>` rows. */
export const TMDB_GENRES = {
  movie: { action: 28, adventure: 12, animation: 16, comedy: 35, crime: 80, drama: 18, family: 10751, horror: 27, scifi: 878, thriller: 53, romance: 10749 },
  tv: { actionAdventure: 10759, comedy: 35, crime: 80, drama: 18, mystery: 9648, scifiFantasy: 10765, kids: 10762 },
} as const;

const CINEMETA = 'https://v3-cinemeta.strem.io';

export interface SectionRowSpec {
  id: string;
  title: string;
  /** Core lists tried in order; the first non-empty one fills the row. */
  lists: string[];
  /** Hidden fallback catalog (Cinemeta / Kitsu) used when every list is empty. */
  url: string;
  /** Row title when the fallback catalog is used (defaults to `title`). */
  fallbackTitle?: string;
}

/** Picks `count` distinct rows deterministically for `seedKey` (stable all day, rotates daily). */
export function pickDailyRows<T>(pool: T[], count: number, seedKey: string): T[] {
  if (pool.length <= count) return pool.slice();
  let state = hashSeed(seedKey);
  const shuffled = pool.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    state = nextRand(state);
    const j = state % (i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, count);
}

/** Maps "YYYY-MM-DD" to a 3-day period bucket ("p:<n>") so bottom rows rotate every 3 days. */
export function rotationPeriodKey(dayKey: string = localDayKey(), periodDays = 3): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey.trim());
  if (!m) return dayKey;
  const days = Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000);
  return `p:${Math.floor(days / Math.max(1, periodDays))}`;
}

/** Built-in rows of a section: TMDB lists first, Cinemeta/Kitsu catalog as fallback. */
export function sectionRowSpecs(section: HomeTabId, dayKey: string = localDayKey()): SectionRowSpec[] {
  const g = TMDB_GENRES;
  const cin = CINEMETA;
  const period = rotationPeriodKey(dayKey, 3);
  switch (section) {
    case 'home': {
      const rotating: SectionRowSpec[] = [
        { id: 'spanish_movies', title: 'Cine en español', lists: ['cat:movie:spanish'], url: `${cin}/catalog/movie/top/genre=Drama.json` },
        { id: 'classic_movies', title: 'Clásicas inolvidables', lists: ['cat:movie:classics'], url: `${cin}/catalog/movie/imdbRating.json` },
        { id: 'short_movies', title: 'Cortas · ≤ 90 min', lists: ['cat:movie:short:90'], url: `${cin}/catalog/movie/top/genre=Comedy.json` },
        { id: 'home_miniseries', title: 'Miniseries para maratonear', lists: ['cat:tv:miniseries'], url: `${cin}/catalog/series/imdbRating.json` },
        { id: 'home_gems', title: 'Joyas ocultas', lists: ['cat:movie:hidden_gems'], url: `${cin}/catalog/movie/imdbRating.json` },
        { id: 'home_90s', title: 'Clásicas de los 90', lists: ['cat:movie:90s'], url: `${cin}/catalog/movie/imdbRating.json` },
        { id: 'home_2000s', title: 'Nostalgia de los 2000', lists: ['cat:movie:2000s'], url: `${cin}/catalog/movie/top.json` },
        { id: 'home_korean', title: 'Doramas y series coreanas', lists: ['cat:tv:korean'], url: `${cin}/catalog/series/top/genre=Drama.json` },
        { id: 'home_fantasy', title: 'Fantasía', lists: ['cat:movie:fantasy'], url: `${cin}/catalog/movie/top/genre=Fantasy.json` },
        { id: 'home_doc', title: 'Documentales', lists: ['cat:movie:doc'], url: `${cin}/catalog/movie/top/genre=Documentary.json` },
        { id: 'home_horror', title: 'Terror y suspenso', lists: [`cat:movie:genre:${g.movie.horror}`], url: `${cin}/catalog/movie/top/genre=Horror.json` },
        { id: 'home_romance', title: 'Romance', lists: [`cat:movie:genre:${g.movie.romance}`], url: `${cin}/catalog/movie/top/genre=Romance.json` },
      ];
      return [
        { id: 'trend_movies', title: 'Tendencias de la semana · Películas', lists: ['cat:movie:trending'], url: `${cin}/catalog/movie/top.json` },
        { id: 'trend_series', title: 'Tendencias de la semana · Series', lists: ['cat:tv:trending'], url: `${cin}/catalog/series/top.json` },
        { id: 'popular_movies', title: 'Popular · Películas', lists: ['cat:movie:popular'], url: `${cin}/catalog/movie/imdbRating.json` },
        { id: 'popular_series', title: 'Popular · Series', lists: ['cat:tv:popular'], url: `${cin}/catalog/series/imdbRating.json` },
        { id: 'action_movies', title: 'Acción y aventura', lists: [`cat:movie:genre:${g.movie.action}`], url: `${cin}/catalog/movie/top/genre=Action.json` },
        { id: 'scifi_movies', title: 'Ciencia ficción', lists: [`cat:movie:genre:${g.movie.scifi}`], url: `${cin}/catalog/movie/top/genre=Sci-Fi.json` },
        { id: 'comedy_movies', title: 'Comedia', lists: [`cat:movie:genre:${g.movie.comedy}`], url: `${cin}/catalog/movie/top/genre=Comedy.json` },
        ...pickDailyRows(rotating, 2, `rows:home:${period}`),
      ];
    }
    case 'movies': {
      const rotating: SectionRowSpec[] = [
        { id: 'm_classics', title: 'Clásicas inolvidables', lists: ['cat:movie:classics'], url: `${cin}/catalog/movie/imdbRating.json` },
        { id: 'm_short', title: 'Cortas · ≤ 90 min', lists: ['cat:movie:short:90'], url: `${cin}/catalog/movie/top/genre=Comedy.json` },
        { id: 'm_spanish', title: 'Cine en español', lists: ['cat:movie:spanish'], url: `${cin}/catalog/movie/top/genre=Drama.json` },
        { id: 'm_gems', title: 'Joyas ocultas', lists: ['cat:movie:hidden_gems'], url: `${cin}/catalog/movie/imdbRating.json` },
        { id: 'm_90s', title: 'Clásicas de los 90', lists: ['cat:movie:90s'], url: `${cin}/catalog/movie/imdbRating.json` },
        { id: 'm_2000s', title: 'Nostalgia de los 2000', lists: ['cat:movie:2000s'], url: `${cin}/catalog/movie/top.json` },
        { id: 'm_fantasy', title: 'Fantasía', lists: ['cat:movie:fantasy'], url: `${cin}/catalog/movie/top/genre=Fantasy.json` },
        { id: 'm_war', title: 'Bélicas e historia', lists: ['cat:movie:war'], url: `${cin}/catalog/movie/top/genre=War.json` },
        { id: 'm_doc', title: 'Documentales', lists: ['cat:movie:doc'], url: `${cin}/catalog/movie/top/genre=Documentary.json` },
        { id: 'm_romance', title: 'Romance', lists: [`cat:movie:genre:${g.movie.romance}`], url: `${cin}/catalog/movie/top/genre=Romance.json` },
        { id: 'm_crime', title: 'Crimen', lists: [`cat:movie:genre:${g.movie.crime}`], url: `${cin}/catalog/movie/top/genre=Crime.json` },
        { id: 'm_thriller', title: 'Suspenso', lists: [`cat:movie:genre:${g.movie.thriller}`], url: `${cin}/catalog/movie/top/genre=Thriller.json` },
      ];
      return [
        { id: 'm_top', title: 'Tendencias de la semana', lists: ['cat:movie:trending'], url: `${cin}/catalog/movie/top.json` },
        { id: 'm_rating', title: 'Popular · Películas', lists: ['cat:movie:popular'], url: `${cin}/catalog/movie/imdbRating.json` },
        { id: 'm_action', title: 'Acción', lists: [`cat:movie:genre:${g.movie.action}`], url: `${cin}/catalog/movie/top/genre=Action.json` },
        { id: 'm_horror', title: 'Terror y suspenso', lists: [`cat:movie:genre:${g.movie.horror}`], url: `${cin}/catalog/movie/top/genre=Horror.json` },
        { id: 'm_scifi', title: 'Ciencia ficción', lists: [`cat:movie:genre:${g.movie.scifi}`], url: `${cin}/catalog/movie/top/genre=Sci-Fi.json` },
        { id: 'm_comedy', title: 'Comedia', lists: [`cat:movie:genre:${g.movie.comedy}`], url: `${cin}/catalog/movie/top/genre=Comedy.json` },
        { id: 'm_drama', title: 'Drama', lists: [`cat:movie:genre:${g.movie.drama}`], url: `${cin}/catalog/movie/top/genre=Drama.json` },
        ...pickDailyRows(rotating, 2, `rows:movies:${period}`),
      ];
    }
    case 'series': {
      const rotating: SectionRowSpec[] = [
        { id: 's_mini', title: 'Miniseries', lists: ['cat:tv:miniseries'], url: `${cin}/catalog/series/imdbRating.json` },
        { id: 's_spanish', title: 'Series en español', lists: ['cat:tv:spanish'], url: `${cin}/catalog/series/top/genre=Drama.json` },
        { id: 's_korean', title: 'Doramas y series coreanas', lists: ['cat:tv:korean'], url: `${cin}/catalog/series/top/genre=Drama.json` },
        { id: 's_doc', title: 'Docuseries', lists: ['cat:tv:doc'], url: `${cin}/catalog/series/top/genre=Documentary.json` },
        { id: 's_action', title: 'Acción y aventura', lists: [`cat:tv:genre:${g.tv.actionAdventure}`], url: `${cin}/catalog/series/top/genre=Action.json` },
        { id: 's_mystery', title: 'Misterio', lists: [`cat:tv:genre:${g.tv.mystery}`], url: `${cin}/catalog/series/top/genre=Mystery.json` },
        { id: 's_top_rated', title: 'Mejor valoradas', lists: ['cat:tv:top'], url: `${cin}/catalog/series/imdbRating.json` },
      ];
      return [
        { id: 's_top', title: 'Tendencias de la semana', lists: ['cat:tv:trending'], url: `${cin}/catalog/series/top.json` },
        { id: 's_rating', title: 'Popular · Series', lists: ['cat:tv:popular'], url: `${cin}/catalog/series/imdbRating.json` },
        { id: 's_drama', title: 'Drama', lists: [`cat:tv:genre:${g.tv.drama}`], url: `${cin}/catalog/series/top/genre=Drama.json` },
        { id: 's_crime', title: 'Crimen y misterio', lists: [`cat:tv:genre:${g.tv.crime}`], url: `${cin}/catalog/series/top/genre=Crime.json` },
        { id: 's_scifi', title: 'Ciencia ficción y fantasía', lists: [`cat:tv:genre:${g.tv.scifiFantasy}`], url: `${cin}/catalog/series/top/genre=Sci-Fi.json` },
        { id: 's_comedy', title: 'Comedia', lists: [`cat:tv:genre:${g.tv.comedy}`], url: `${cin}/catalog/series/top/genre=Comedy.json` },
        ...pickDailyRows(rotating, 2, `rows:series:${period}`),
      ];
    }
    case 'kids': {
      // Rule: Kids = all-ages ratings (MX "AA"/"A", US "G"/"PG" fallback; TV needs the Kids
      // genre) from TMDB; without a TMDB key, Cinemeta's Family genre (never general Animation).
      const rotating: SectionRowSpec[] = [
        { id: 'k_adventure', title: 'Aventuras en familia', lists: [KIDS_LISTS.moviesAdventure], fallbackTitle: 'Aventuras familiares', url: `${cin}/catalog/movie/top/genre=Family.json` },
        { id: 'k_comedy', title: 'Comedias para reír juntos', lists: [KIDS_LISTS.moviesComedy], fallbackTitle: 'Comedias familiares', url: `${cin}/catalog/movie/top/genre=Family.json` },
        { id: 'k_fantasy', title: 'Magia y fantasía', lists: [KIDS_LISTS.moviesFantasy], fallbackTitle: 'Fantasía familiar', url: `${cin}/catalog/movie/top/genre=Family.json` },
        { id: 'k_music', title: 'Musicales y canciones', lists: [KIDS_LISTS.moviesMusic], fallbackTitle: 'Musicales en familia', url: `${cin}/catalog/movie/imdbRating/genre=Family.json` },
        { id: 'k_short', title: 'Cortas · ≤ 90 min', lists: [KIDS_LISTS.moviesShort], fallbackTitle: 'Películas cortas', url: `${cin}/catalog/movie/top/genre=Family.json` },
        { id: 'k_tv_anim', title: 'Caricaturas y animación', lists: [KIDS_LISTS.tvAnimated], fallbackTitle: 'Series animadas familiares', url: `${cin}/catalog/series/top/genre=Family.json` },
      ];
      return [
        { id: 'k_movies', title: 'Películas para todos', lists: [KIDS_LISTS.moviesPopular], fallbackTitle: 'Películas familiares', url: `${cin}/catalog/movie/top/genre=Family.json` },
        { id: 'k_series', title: 'Series infantiles', lists: [KIDS_LISTS.tvPopular], fallbackTitle: 'Series para toda la familia', url: `${cin}/catalog/series/top/genre=Family.json` },
        { id: 'k_animated', title: 'Animadas para niños', lists: [KIDS_LISTS.moviesAnimated], fallbackTitle: 'Favoritas de la familia', url: `${cin}/catalog/movie/imdbRating/genre=Family.json` },
        { id: 'k_series_top', title: 'Las favoritas de los niños', lists: [KIDS_LISTS.tvTop], fallbackTitle: 'Series favoritas de la familia', url: `${cin}/catalog/series/imdbRating/genre=Family.json` },
        { id: 'k_classics', title: 'Clásicos familiares', lists: [KIDS_LISTS.moviesTop], fallbackTitle: 'Clásicos para todos', url: `${cin}/catalog/movie/imdbRating/genre=Family.json` },
        ...pickDailyRows(rotating, 2, `rows:kids:${period}`),
      ];
    }
    case 'anime': {
      // 100 % TMDB Japanese animation (Spanish titles, IMDb ids, exact movie/series types, zero Kitsu duplicates).
      const rotating: SectionRowSpec[] = [
        { id: 'a_action', title: 'Acción y aventura', lists: [ANIME_LISTS.action], url: '' },
        { id: 'a_classics', title: 'Clásicos del anime', lists: [ANIME_LISTS.classics], url: '' },
        { id: 'a_scifi', title: 'Fantasía y ciencia ficción', lists: [ANIME_LISTS.scifi], url: '' },
        { id: 'a_comedy', title: 'Comedia anime', lists: [ANIME_LISTS.comedy], url: '' },
        { id: 'a_drama', title: 'Drama anime', lists: [ANIME_LISTS.drama], url: '' },
        { id: 'a_romance', title: 'Romance anime', lists: [ANIME_LISTS.romance], url: '' },
        { id: 'a_mystery', title: 'Misterio y thriller anime', lists: [ANIME_LISTS.mystery], url: '' },
      ];
      return [
        { id: 'a_season', title: 'Tendencias de la temporada', lists: [ANIME_LISTS.season], url: '' },
        { id: 'a_airing', title: 'En emisión', lists: [ANIME_LISTS.airing], url: '' },
        { id: 'a_popular', title: 'Más populares', lists: [ANIME_LISTS.popular], url: '' },
        { id: 'a_rated', title: 'Mejor valorados', lists: [ANIME_LISTS.top], url: '' },
        ...pickDailyRows(rotating, 2, `rows:anime:${period}`),
        { id: 'a_movies', title: 'Películas de anime', lists: [ANIME_LISTS.movies], url: '' },
      ];
    }
    default:
      return [];
  }
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
}

function score(v: unknown): string {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n > 0 ? n.toFixed(1) : '';
}

/** One item of a Kids TMDB list (`kids-*`) -> catalog item; null without an IMDb id. */
export function kidsTmdbItem(raw: Record<string, unknown>): MediaItem | null {
  const imdb = str(raw.imdbId);
  const title = str(raw.title);
  if (!/^tt\d{5,}$/.test(imdb) || !title) return null;
  const original = str(raw.original);
  return {
    id: `stremio:${imdb}`,
    type: raw.kind === 'tv' ? 'series' : 'movie',
    title,
    originalTitle: original && original !== title ? original : undefined,
    year: str(raw.year).slice(0, 4),
    score: score(raw.rating),
    duration: '',
    genres: Array.isArray(raw.genres) ? raw.genres.map(String) : [],
    synopsis: str(raw.overview),
    poster: str(raw.poster),
    backdrop: str(raw.backdrop),
    isAnime: Boolean(raw.isAnime),
  };
}

/**
 * One item of any TMDB core list (`cat:*`, `kids-*`, `anime:*`, `find:`, related titles).
 * Anime keeps `tt…` ids (streams and episodes resolve by IMDb id) but is flagged as anime:
 * TV anime is typed `anime` (episodic, listed under Anime), anime films stay `movie`.
 */
export function tmdbListItem(raw: Record<string, unknown>, anime = false): MediaItem | null {
  const it = kidsTmdbItem(raw);
  if (!it || !anime) return it;
  return { ...it, type: it.type === 'series' ? 'anime' : 'movie', isAnime: true };
}

/** Maps one core list answer with the mapper that fits the list name. */
export function coreListItems(list: string, raw: Array<Record<string, unknown>>): MediaItem[] {
  const anime = list.startsWith('anime:');
  const map = list === ANIME_SEASON_LIST ? animeSeasonItem : (r: Record<string, unknown>) => tmdbListItem(r, anime);
  return raw.map(map).filter((x): x is MediaItem => x !== null);
}

/** One item of the Kitsu season list (`anime-season`) -> catalog item. */
export function animeSeasonItem(raw: Record<string, unknown>): MediaItem | null {
  const kitsuId = str(raw.kitsuId);
  const title = str(raw.title);
  if (!/^\d+$/.test(kitsuId) || !title) return null;
  const original = str(raw.original);
  return {
    id: `stremio:kitsu:${kitsuId}`,
    type: 'anime',
    title,
    originalTitle: original && original !== title ? original : undefined,
    year: str(raw.year).slice(0, 4),
    score: score(raw.rating),
    duration: '',
    genres: [],
    synopsis: str(raw.overview),
    poster: str(raw.poster),
    // No cover on Kitsu: leave it empty so the hero prefers titles with real artwork.
    backdrop: str(raw.backdrop),
    isAnime: true,
  };
}

/** Local calendar day ("2026-11-23"): the hero order changes once per day. */
export function localDayKey(date: Date = new Date()): string {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${m}-${d}`;
}

/** FNV-1a 32-bit hash: stable seed from a string. */
function hashSeed(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Deterministic LCG (Numerical Recipes constants), same sequence as the Kotlin port. */
function nextRand(state: number): number {
  return (Math.imul(state, 1664525) + 1013904223) >>> 0;
}

/**
 * Daily hero rotation: picks `pick` items with a backdrop among the first `pool` items of the
 * row (seeded by `seedKey`, e.g. "anime:2026-11-23") and moves them to the front; the rest
 * keeps its order. Same key -> same order, so the hero is stable during the day.
 */
export function dailyHeroOrder<T extends { backdrop: string }>(
  items: T[],
  seedKey: string,
  pool = 20,
  pick = 6,
): T[] {
  const candidates = items.slice(0, pool).filter((it) => it.backdrop);
  if (candidates.length <= 1) return items;
  let state = hashSeed(seedKey);
  const shuffled = candidates.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    state = nextRand(state);
    const j = state % (i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const chosen = shuffled.slice(0, pick);
  const chosenSet = new Set(chosen);
  return [...chosen, ...items.filter((it) => !chosenSet.has(it))];
}
