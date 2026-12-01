import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookmarkPlus, Check, Info, Play } from 'lucide-react';
import type { MediaItem } from '../types/models';
import { formatHeroMeta, localizedGenres } from '../services/locales';
import { localizeItem, peekLocalized } from '../services/localize';
import { resizedImageUrl } from '../services/tauri';

const HERO_INTERVAL_MS = 9000;
const SCROLLED_AT_PX = 120;
// Dash indicators (`07-inicio-hero-perfiles.css:118-120`): 16 px dots, 40 px active, 8 px gap.
const DOT_W = 16;
const DOT_ACTIVE_W = 40;
const DOT_GAP = 8;

/** Height of the hero artwork layer; mirrors `h-[clamp(440px,80vh,860px)]` without a layout read. */
function heroArtHeight(): number {
  return Math.min(860, Math.max(440, window.innerHeight * 0.8));
}

interface HomeHeroProps {
  heroItems: MediaItem[];
  /** Changing it (the tab) scrolls back to the top and shows the first slide again. */
  resetKey: string;
  liteMode: boolean;
  myListIds: Set<string>;
  onScrolledChange: (scrolled: boolean) => void;
  onPlayItem: (item: MediaItem) => void;
  onOpenDetail: (item: MediaItem) => void;
  onToggleMyList: (item: MediaItem) => void;
  /** Page content under the hero. Pass a memoized element: hero rotation never re-renders it. */
  children: React.ReactNode;
}

/**
 * Home page shell: full-bleed hero artwork behind the TopNavBar, the scrolling page layer with the
 * hero text/buttons, and `children` (the rows) below. The hero's rotation state lives here, so
 * every 9 s slide change re-renders only the hero, never the catalog rows.
 */
const HomeHeroView: React.FC<HomeHeroProps> = ({
  heroItems,
  resetKey,
  liteMode,
  myListIds,
  onScrolledChange,
  onPlayItem,
  onOpenDetail,
  onToggleMyList,
  children,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const heroBgRef = useRef<HTMLDivElement>(null);
  const heroHoverAtRef = useRef<number>(0);
  const scrolledRef = useRef(false);
  const scrollRafRef = useRef(0);

  const [heroIdx, setHeroIdx] = useState(0);
  const [swapping, setSwapping] = useState(false);

  /** Hero layer follows the page (once per frame); off-screen it is hidden and Ken Burns pauses. */
  const applyScroll = useCallback(() => {
    scrollRafRef.current = 0;
    const el = scrollRef.current;
    if (!el) return;
    const y = el.scrollTop;
    const scrolled = y > SCROLLED_AT_PX;
    if (scrolled !== scrolledRef.current) {
      scrolledRef.current = scrolled;
      onScrolledChange(scrolled);
    }
    const bg = heroBgRef.current;
    if (!bg) return;
    const visible = y < heroArtHeight();
    bg.style.transform = visible ? `translate3d(0, ${-y}px, 0)` : '';
    bg.style.willChange = visible ? 'transform' : '';
    bg.style.visibility = visible ? '' : 'hidden';
    bg.classList.toggle('ot-kenburns-paused', !visible);
  }, [onScrolledChange]);

  const onScroll = useCallback(() => {
    if (!scrollRafRef.current) scrollRafRef.current = requestAnimationFrame(applyScroll);
  }, [applyScroll]);

  useEffect(() => () => cancelAnimationFrame(scrollRafRef.current), []);

  // New tab: back to the top and the first slide.
  useEffect(() => {
    setHeroIdx(0);
    scrolledRef.current = false;
    onScrolledChange(false);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    applyScroll();
  }, [resetKey, onScrolledChange, applyScroll]);

  const switchHero = useCallback((nextIdx: number) => {
    setSwapping(true);
    setTimeout(() => {
      setHeroIdx(nextIdx);
      setSwapping(false);
    }, 180);
  }, []);

  // Rotate hero every 9 seconds (exact `HERO_INTERVAL_MS = 9000`), pausing on hover or deep scroll
  useEffect(() => {
    if (heroItems.length <= 1) return;
    const t = setInterval(() => {
      if (Date.now() - heroHoverAtRef.current < 5000) return;
      if (scrollRef.current && scrollRef.current.scrollTop > 350) return;
      switchHero((heroIdx + 1) % heroItems.length);
    }, HERO_INTERVAL_MS);
    return () => clearInterval(t);
  }, [heroIdx, heroItems.length, switchHero]);

  // Spanish title/synopsis for the hero slides (TMDB, cached); re-render as each one arrives.
  const [esTick, setEsTick] = useState(0);
  useEffect(() => {
    let alive = true;
    for (const it of heroItems) {
      void localizeItem(it).then((loc) => {
        if (alive && loc !== it) setEsTick((t) => t + 1);
      });
    }
    return () => {
      alive = false;
    };
  }, [heroItems]);

  const heroRaw = heroItems[heroIdx] || heroItems[0] || null;
  const hero = useMemo(() => (heroRaw ? peekLocalized(heroRaw) : null), [heroRaw, esTick]);
  // Lite mode: the hero keeps its text and buttons but skips the big artwork.
  const heroArt = useMemo(
    () => (hero && !liteMode ? resizedImageUrl(hero.backdrop || hero.poster, 1600) : ''),
    [hero, liteMode],
  );
  const heroTitleClass = useMemo(() => {
    const len = hero?.title.length || 0;
    if (len > 80) return 'text-[clamp(26px,2.4vw,34px)] leading-[1.12]';
    if (len > 52) return 'text-[clamp(30px,2.9vw,42px)] leading-[1.08]';
    if (len > 30) return 'text-[clamp(34px,3.5vw,50px)] leading-[1.05]';
    return 'text-[clamp(40px,4.4vw,62px)] leading-[1.02]';
  }, [hero?.title]);

  const heroGenres = useMemo(() => (hero ? localizedGenres(hero.genres, 3) : []), [hero]);
  const heroInList = hero ? myListIds.has(hero.id) : false;
  const activeDot = heroItems[heroIdx] ? heroIdx : 0;

  return (
    <div className="relative h-full w-full overflow-hidden">
      {/* Full-bleed Hero Artwork Layer behind TopNavBar & Rows (`07-inicio-hero-perfiles.css:61-81`) */}
      {hero && (
        <div
          ref={heroBgRef}
          className="ot-hero-mask pointer-events-none absolute top-0 right-0 left-0 z-0 h-[clamp(440px,80vh,860px)] overflow-hidden [contain:paint]"
        >
          {heroArt && (
            <img
              key={hero.id}
              src={heroArt}
              alt=""
              fetchPriority="high"
              decoding="async"
              className={`absolute inset-0 h-full w-full object-cover object-[center_20%] transition-opacity duration-700 ${
                liteMode ? '' : 'ot-kenburns'
              }`}
            />
          )}
          <div
            className="absolute inset-0"
            style={{
              background:
                // Scrims in the page colour (`--ot-bg-rgb`) so the artwork fades into either theme.
                'linear-gradient(90deg, rgba(var(--ot-bg-rgb),0.94) 0%, rgba(var(--ot-bg-rgb),0.70) 28%, rgba(var(--ot-bg-rgb),0.15) 58%, rgba(var(--ot-bg-rgb),0) 75%), linear-gradient(0deg, rgb(var(--ot-bg-rgb)) 0%, rgba(var(--ot-bg-rgb),0.85) 14%, rgba(var(--ot-bg-rgb),0) 45%)',
            }}
          />
        </div>
      )}

      {/* Scrollable Page Layer */}
      <div ref={scrollRef} onScroll={onScroll} className="ot-home-scroll relative z-10 h-full w-full overflow-y-auto pb-16">
        {/* Hero Text + Buttons Block (`inicio.jpg` — scales fluidly from 720p laptops to 4K!) */}
        {hero && (
          <section
            onMouseMove={() => {
              heroHoverAtRef.current = Date.now();
            }}
            style={{ paddingLeft: 'var(--ot-gutter)', paddingRight: 'var(--ot-gutter)' }}
            className="flex min-h-[clamp(380px,65vh,680px)] flex-col justify-end pt-[84px] pb-6"
          >
            <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
              <div
                className={`max-w-[min(680px,68vw)] space-y-2.5 transition-[opacity,translate] duration-200 ${
                  swapping ? 'translate-y-2 opacity-0' : 'translate-y-0 opacity-100'
                }`}
              >
                <div className="text-[12.5px] font-bold tracking-[0.22em] text-fg/70 uppercase">
                  {hero.type === 'movie' ? 'PELÍCULA' : 'SERIE'}
                </div>

                <h1
                  className={`font-display font-extrabold tracking-[-0.02em] text-fg drop-shadow-[0_4px_30px_rgba(0,0,0,0.45)] light:drop-shadow-none ${heroTitleClass}`}
                >
                  {hero.title}
                </h1>

                <div className="text-[15.5px] font-semibold text-fg/90">{formatHeroMeta(hero)}</div>

                {heroGenres.length > 0 && (
                  <div className="text-[14px] text-fg/65">{heroGenres.join('  •  ')}</div>
                )}

                {hero.synopsis && (
                  <p className="line-clamp-3 max-w-[620px] text-[15px] leading-[1.48] text-fg/82">
                    {hero.synopsis}
                  </p>
                )}

                {/* Exact Hero Buttons (`inicio.jpg`) */}
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => onPlayItem(hero)}
                    style={{ backgroundColor: 'var(--ot-accent)', color: 'var(--ot-accent-ink)' }}
                    className="flex h-[50px] items-center gap-2.5 rounded-[10px] px-7 text-[16.5px] font-bold transition duration-150 hover:-translate-y-0.5 hover:brightness-90 cursor-pointer"
                  >
                    <Play className="h-5 w-5 fill-current" />
                    <span>Reproducir</span>
                  </button>

                  {/* Solid fill of the old translucent grey (no backdrop blur over the moving artwork). */}
                  <button
                    type="button"
                    onClick={() => onOpenDetail(hero)}
                    className="flex h-[50px] items-center gap-2.5 rounded-[10px] bg-[rgba(66,66,71,0.93)] px-6 text-[16.5px] font-bold text-fg transition duration-150 hover:-translate-y-0.5 hover:bg-[rgba(90,90,95,0.95)] light:bg-fg/[0.08] light:hover:bg-fg/15 cursor-pointer"
                  >
                    <Info className="h-5 w-5" />
                    <span>Más información</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleMyList(hero)}
                    title={heroInList ? 'Quitar de Mi lista' : 'Añadir a Mi lista'}
                    className="flex h-[50px] w-[50px] items-center justify-center rounded-full bg-surface/50 text-fg shadow-[inset_0_0_0_1.5px_rgba(255,255,255,0.55)] transition duration-150 hover:-translate-y-0.5 hover:shadow-[inset_0_0_0_2px_#fff] light:shadow-[inset_0_0_0_1.5px_rgba(0,0,0,0.35)] light:hover:shadow-[inset_0_0_0_2px_#111114] cursor-pointer"
                  >
                    {heroInList ? <Check className="h-5 w-5" /> : <BookmarkPlus className="h-5 w-5" />}
                  </button>
                </div>
              </div>

              {/* Exact 6 Horizontal Dash Indicators: moved/stretched with transforms only (no width animation). */}
              {heroItems.length > 1 && (
                <div className="shrink-0 pb-2">
                  <div
                    className="relative h-[4px]"
                    style={{ width: heroItems.length * (DOT_W + DOT_GAP) - DOT_GAP + (DOT_ACTIVE_W - DOT_W) }}
                  >
                    {heroItems.map((it, i) => {
                      const active = i === activeDot;
                      const x = i * (DOT_W + DOT_GAP) + (i > activeDot ? DOT_ACTIVE_W - DOT_W : 0);
                      return (
                        <button
                          key={it.id}
                          type="button"
                          aria-label={it.title}
                          onClick={() => switchHero(i)}
                          style={{
                            width: DOT_ACTIVE_W,
                            transform: `translateX(${x}px) scaleX(${active ? 1 : DOT_W / DOT_ACTIVE_W})`,
                            ...(active ? { backgroundColor: 'var(--ot-accent)' } : null),
                          }}
                          className={`absolute top-0 left-0 h-[4px] origin-left rounded-full transition-[transform,background-color] duration-300 cursor-pointer ${
                            active ? '' : 'bg-fg/30 hover:bg-fg/60'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {children}
      </div>
    </div>
  );
};

export const HomeHero = React.memo(HomeHeroView);
