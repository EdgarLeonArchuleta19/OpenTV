import React, { useEffect, useMemo, useState } from 'react';
import type { CatalogRow, HomeTabId, InstalledPlugin, MediaItem, WatchProgress } from '../types/models';
import { loadCatalogSection } from '../services/stremio';
import { continueWatchingRow } from '../services/continueWatching';
import { loadNewEpisodes, type NewEpisodeAlert } from '../services/newEpisodes';
import { ContinueCard, PosterCard, ScrollRow } from '../components/CommonComponents';
import { HomeHero } from '../components/HomeHero';
import { whenIdle } from '../services/progressive';

/** Last complete rows per tab (module scope: survives tab switches and screen changes). */
const lastRowsByTab = new Map<HomeTabId, CatalogRow[]>();
let prefetched = false;
// Dev-only timing log (`[perf]` in the console of `npm run dev`).
const PERF_LOG = (import.meta as { env?: { DEV?: boolean } }).env?.DEV === true;

/** Warms the catalog cache of the other menus and the lazy screen chunks, once per session. */
function prefetchOtherTabs(current: HomeTabId, plugins: InstalledPlugin[]): void {
  if (prefetched) return;
  prefetched = true;
  const tabs: HomeTabId[] = current === 'kids' ? [] : ['movies', 'series', 'anime', 'kids', 'home'];
  for (const t of tabs) {
    if (t !== current) void loadCatalogSection(t, plugins);
  }
  // Screen chunks the user is most likely to open next (Vite dedupes with App's lazy imports).
  void import('./DetailScreen');
  void import('./SearchScreen');
  void import('./LiveTvScreen');
  setTimeout(() => void import('./PlayerScreen'), 1500);
}

interface HomeScreenProps {
  tab: HomeTabId;
  plugins: InstalledPlugin[];
  continueWatching: WatchProgress[];
  myList?: MediaItem[];
  myListIds: Set<string>;
  compact: boolean;
  liteMode: boolean;
  onScrolledChange: (scrolled: boolean) => void;
  onPlayItem: (item: MediaItem) => void;
  onResumeEntry: (entry: WatchProgress) => void;
  onRemoveContinue: (itemId: string) => void;
  onOpenDetail: (item: MediaItem) => void;
  onOpenEpisode?: (item: MediaItem, season: number, episode: number) => void;
  onToggleMyList: (item: MediaItem) => void;
}

const GRID_TITLES: Partial<Record<HomeTabId, string>> = {
  movies: 'Todas las películas',
  series: 'Todas las series',
  kids: 'Todo para niños',
  anime: 'Todo el anime',
};

/**
 * Exact 1:1 replica of OpenTV v1 Home (`docs/screenshots/inicio.jpg`, `peliculas.jpg`, `anime.jpg`):
 * - Full-bleed Hero (`HomeHero`) behind TopNavBar with `.ot-hero-mask` bottom fade (zero hard edge!)
 *   scrolling cleanly with the page so the first row peeks right into the bottom ~30% of viewport
 * - Authentic large posters (~6 across), Seguir viendo with titles below, Tendencias de la semana first,
 *   full 6-column catalog grid at end of sections.
 * The hero owns its rotation state; the rows below are one memoized element so a slide change
 * never re-renders them.
 */
const HomeScreenView: React.FC<HomeScreenProps> = ({
  tab,
  plugins,
  continueWatching,
  myList = [],
  myListIds,
  compact,
  liteMode,
  onScrolledChange,
  onPlayItem,
  onResumeEntry,
  onRemoveContinue,
  onOpenDetail,
  onOpenEpisode,
  onToggleMyList,
}) => {
  // Seeded from the last rows shown for this tab, so revisiting a tab paints instantly.
  const [rows, setRows] = useState<CatalogRow[]>(() => lastRowsByTab.get(tab) || []);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const seeded = lastRowsByTab.get(tab);
    setRows(seeded || []);
    setLoading(true);

    const t0 = performance.now();
    let firstPaintLogged = false;
    // Rows stream in top-down; a seeded tab keeps its rows until the fresh set is complete.
    void loadCatalogSection(tab, plugins, (partial, done) => {
      if (!alive) return;
      if (PERF_LOG && !firstPaintLogged && partial.length > 0) {
        firstPaintLogged = true;
        console.debug(`[perf] ${tab}: first row ${Math.round(performance.now() - t0)} ms`);
      }
      if (done) {
        lastRowsByTab.set(tab, partial);
        setRows(partial);
        setLoading(false);
        if (PERF_LOG) console.debug(`[perf] ${tab}: all rows ${Math.round(performance.now() - t0)} ms`);
      } else if (!seeded) {
        setRows(partial);
      }
    });
    return () => {
      alive = false;
    };
  }, [tab, plugins]);

  // Once this tab is on screen, warm the other menus (catalog JSON + screen chunks) while idle.
  useEffect(() => {
    if (loading || liteMode) return;
    return whenIdle(() => prefetchOtherTabs(tab, plugins), 3000);
  }, [loading, liteMode, tab, plugins]);

  // Hero items: up to 6 items with landscape/backdrop artwork (mixed movies & series on Inicio)
  const heroItems = useMemo(() => {
    const seen = new Set<string>();
    const list: MediaItem[] = [];
    const maxPerRow = tab === 'home' ? 3 : 6;
    for (const r of rows.slice(0, 2)) {
      let taken = 0;
      for (const it of r.items) {
        if ((it.backdrop || it.poster) && !seen.has(it.id)) {
          seen.add(it.id);
          list.push(it);
          taken++;
          if (taken >= maxPerRow || list.length >= 6) break;
        }
      }
      if (list.length >= 6) break;
    }
    return list;
  }, [rows, tab]);

  const [newAlerts, setNewAlerts] = useState<NewEpisodeAlert[]>([]);
  useEffect(() => {
    if (tab === 'kids' || tab === 'movies') {
      setNewAlerts([]);
      return;
    }
    let alive = true;
    const cancel = whenIdle(() => {
      void loadNewEpisodes(continueWatching, myList).then((list) => {
        if (alive) setNewAlerts(list);
      });
    }, 1200);
    return () => {
      alive = false;
      cancel();
    };
  }, [continueWatching, myList, tab]);

  const filteredNewAlerts = useMemo(
    () =>
      newAlerts.filter((a) => {
        if (tab === 'anime') return a.item.isAnime || a.item.type === 'anime';
        if (tab === 'series') return !a.item.isAnime && a.item.type !== 'anime';
        return tab === 'home';
      }),
    [newAlerts, tab],
  );

  const filteredContinue = useMemo(
    () =>
      continueWatchingRow(continueWatching).filter((e) => {
          if (tab === 'movies') return e.type === 'movie';
          if (tab === 'series') return e.type === 'series';
          if (tab === 'anime') return e.type === 'anime';
          return tab === 'home';
        }),
    [continueWatching, tab],
  );

  // Merge newly aired unseen episodes into the front of "Seguir viendo" (no extra row, no duplicates).
  const continueItems = useMemo(() => {
    const newById = new Map(filteredNewAlerts.map((a) => [a.item.id, a]));
    const merged: Array<{ entry: WatchProgress; alert?: NewEpisodeAlert }> = [];
    const seen = new Set<string>();
    for (const a of filteredNewAlerts) {
      seen.add(a.item.id);
      merged.push({
        alert: a,
        entry: {
          itemId: a.item.id,
          type: a.item.type,
          title: a.item.title,
          poster: a.item.poster,
          backdrop: a.still,
          season: a.season,
          episode: a.episode,
          episodeTitle: a.episodeTitle,
          positionMs: 0,
          durationMs: 0,
          updatedAt: Date.now(),
        },
      });
    }
    for (const entry of filteredContinue) {
      if (seen.has(entry.itemId)) continue;
      merged.push({ entry, alert: newById.get(entry.itemId) });
    }
    return merged;
  }, [filteredContinue, filteredNewAlerts]);

  // Deduplicated catalog grid items for bottom of Movies / Series / Kids / Anime
  const allGridItems = useMemo(() => {
    if (tab === 'home') return [];
    const seen = new Set<string>();
    const out: MediaItem[] = [];
    for (const r of rows) {
      for (const it of r.items) {
        if (!seen.has(it.id)) {
          seen.add(it.id);
          out.push(it);
        }
      }
    }
    return out;
  }, [rows, tab]);

  const hasHero = heroItems.length > 0;

  // One memoized element for everything under the hero: hero rotation, its Spanish titles and
  // Mi lista changes re-render only the hero. Cards get App's stable item-taking callbacks, so a
  // new row set re-renders only the cards whose data changed.
  const pageContent = useMemo(
    () =>
      loading && rows.length === 0 ? (
        <div className="flex h-[55vh] flex-col items-center justify-center gap-3 pt-20">
          <div
            style={{ borderTopColor: 'var(--ot-accent)' }}
            className="h-9 w-9 animate-spin rounded-full border-2 border-fg/15"
          />
          <span className="text-[14px] text-fg/50 light:text-muted">Cargando catálogo…</span>
        </div>
      ) : (
        <div className={`space-y-8 ${hasHero ? 'pt-1' : 'pt-24'}`}>
          {/* Seguir viendo (includes newly aired episodes at the front with a "Nuevo" badge) */}
          {continueItems.length > 0 && (
            <ScrollRow title="Seguir viendo">
              {continueItems.map(({ entry, alert }) => (
                <ContinueCard
                  key={`${alert ? 'new_' : ''}${entry.itemId}_${entry.season}_${entry.episode}`}
                  entry={entry}
                  badge={alert ? 'Nuevo' : undefined}
                  compact={compact}
                  onResume={(e) =>
                    alert && onOpenEpisode
                      ? onOpenEpisode(alert.item, alert.season, alert.episode)
                      : onResumeEntry(e)
                  }
                  onRemove={onRemoveContinue}
                />
              ))}
            </ScrollRow>
          )}

          {/* Catalog / Trending Rows (no Top 10 rows, hover title shadow on each poster) */}
          {rows.map((row) => (
            <ScrollRow key={row.id} title={row.title}>
              {row.items.map((it) => (
                <PosterCard key={it.id} item={it} compact={compact} onSelect={onOpenDetail} />
              ))}
            </ScrollRow>
          ))}

          {/* Full responsive catalog grid at end of Movies / Series / Kids / Anime (`catalog-pages.js`) */}
          {allGridItems.length > 0 && GRID_TITLES[tab] && (
            <section
              style={{ paddingLeft: 'var(--ot-gutter)', paddingRight: 'var(--ot-gutter)' }}
              className="space-y-4 pt-3"
            >
              <h2 className="font-display text-[clamp(18px,1.4vw,24px)] font-semibold tracking-[-0.015em] text-fg">
                {GRID_TITLES[tab]}
              </h2>
              <div
                className={`grid gap-4 lg:gap-5 ${
                  compact
                    ? 'grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-8'
                    : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7'
                }`}
              >
                {allGridItems.slice(0, 48).map((it) => (
                  <PosterCard key={`grid_${it.id}`} item={it} fluid onSelect={onOpenDetail} />
                ))}
              </div>
            </section>
          )}
        </div>
      ),
    [allGridItems, compact, continueItems, hasHero, loading, onOpenDetail, onOpenEpisode, onRemoveContinue, onResumeEntry, rows, tab],
  );

  return (
    <HomeHero
      heroItems={heroItems}
      resetKey={tab}
      liteMode={liteMode}
      myListIds={myListIds}
      onScrolledChange={onScrolledChange}
      onPlayItem={onPlayItem}
      onOpenDetail={onOpenDetail}
      onToggleMyList={onToggleMyList}
    >
      {pageContent}
    </HomeHero>
  );
};

export const HomeScreen = React.memo(HomeScreenView);
