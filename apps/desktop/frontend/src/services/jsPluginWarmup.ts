import type { InstalledPlugin } from '../types/models';
import { isCapablePc } from './deviceProfile';

/** What the warm-up needs from the runner module (loaded lazily, off the main bundle). */
export interface WarmupRunner {
  warm(plugins: InstalledPlugin[], isCancelled: () => boolean): Promise<void>;
}

function hasWarmable(plugins: InstalledPlugin[]): boolean {
  return plugins.some((p) => !p.disabled && p.kind === 'kino-js' && !!p.rawRepoBase);
}

const loadRunner = async (): Promise<WarmupRunner> => (await import('./jsPlugins')).jsPluginRunner;

/**
 * Pre-creates the enabled JS plugin sandboxes once the app is idle after start
 * (requestIdleCallback, with a timeout fallback), so the first search does not pay the cold
 * start. Skipped in lite mode / on modest PCs, where plugins keep loading on demand.
 * Returns a cancel function (for effect cleanup).
 */
export function scheduleJsPluginWarmup(
  plugins: InstalledPlugin[],
  opts: {
    load?: () => Promise<WarmupRunner>;
    capable?: () => boolean;
    win?: {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
  } = {},
): () => void {
  const win = opts.win ?? (typeof window !== 'undefined' ? (window as NonNullable<typeof opts.win>) : undefined);
  if (!win || !hasWarmable(plugins)) return () => {};
  const capable = opts.capable ?? (() => isCapablePc());
  const load = opts.load ?? loadRunner;
  let cancelled = false;
  const run = () => {
    if (cancelled || !capable()) return;
    void load()
      .then((runner) => (cancelled ? undefined : runner.warm(plugins, () => cancelled)))
      .catch(() => {});
  };
  if (typeof win.requestIdleCallback === 'function') {
    const id = win.requestIdleCallback(run, { timeout: 5_000 });
    return () => {
      cancelled = true;
      win.cancelIdleCallback?.(id);
    };
  }
  const timer = setTimeout(run, 2_500);
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}
