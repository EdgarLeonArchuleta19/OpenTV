import { describe, expect, it, vi } from 'vitest';
import {
  MemoryPluginCodeStore,
  makePersistedSource,
  planEviction,
  pluginEntry,
  verifyPersistedSource,
} from './jsPluginCodeCache';
import { scheduleJsPluginWarmup } from './jsPluginWarmup';
import type { InstalledPlugin } from '../types/models';

const BASE = 'https://raw.githubusercontent.com/a/b/HEAD';

describe('jsPluginCodeCache', () => {
  it('picks a safe entry script', () => {
    expect(pluginEntry({ entry: 'dist/main.js' })).toBe('dist/main.js');
    expect(pluginEntry({ entry: '../evil.js' })).toBe('plugin.js');
    expect(pluginEntry({ entry: 'x.mjs' })).toBe('plugin.js');
    expect(pluginEntry({})).toBe('plugin.js');
  });

  it('verifies base, code URL and hash on read', async () => {
    const rec = await makePersistedSource(BASE, `${BASE}/plugin.js`, 'export function resolve(){}', { name: 'A' }, 1);
    expect(await verifyPersistedSource(rec, BASE)).toBe(true);
    expect(await verifyPersistedSource(rec, 'https://other')).toBe(false);
    expect(await verifyPersistedSource({ ...rec, code: 'tampered' }, BASE)).toBe(false);
    expect(await verifyPersistedSource({ ...rec, codeUrl: 'https://evil/plugin.js' }, BASE)).toBe(false);
    // The code URL must match the stored manifest's entry.
    expect(await verifyPersistedSource({ ...rec, manifest: { entry: 'other.js' } }, BASE)).toBe(false);
    expect(await verifyPersistedSource(null, BASE)).toBe(false);
  });

  it('evicts the oldest records beyond the cap, never the one being replaced', () => {
    const existing = [
      { base: 'a', size: 400, savedAt: 1 },
      { base: 'b', size: 400, savedAt: 3 },
      { base: 'c', size: 400, savedAt: 2 },
    ];
    expect(planEviction(existing, { base: 'd', size: 300 }, 1000)).toEqual(['a', 'c']);
    expect(planEviction(existing, { base: 'b', size: 500 }, 1000)).toEqual(['a']);
    expect(planEviction(existing, { base: 'd', size: 1 }, 5000)).toEqual([]);
  });

  it('memory store applies the cap', async () => {
    const store = new MemoryPluginCodeStore(10);
    await store.put(await makePersistedSource('x', 'x/plugin.js', '123456', {}, 1));
    await store.put(await makePersistedSource('y', 'y/plugin.js', '1234567', {}, 2));
    expect(await store.get('x')).toBeNull();
    expect((await store.get('y'))?.code).toBe('1234567');
  });
});

describe('scheduleJsPluginWarmup', () => {
  const plugin = { id: 'p', name: 'P', kind: 'kino-js', rawRepoBase: BASE } as InstalledPlugin;

  it('warms at idle and can be cancelled', async () => {
    let idle: (() => void) | null = null;
    const warm = vi.fn(async () => {});
    const win = { requestIdleCallback: (cb: () => void) => ((idle = cb), 1), cancelIdleCallback: vi.fn() };
    scheduleJsPluginWarmup([plugin], { win, capable: () => true, load: async () => ({ warm }) });
    expect(warm).not.toHaveBeenCalled();
    idle!();
    await new Promise((r) => setTimeout(r, 0));
    expect(warm).toHaveBeenCalledTimes(1);

    const cancel = scheduleJsPluginWarmup([plugin], { win, capable: () => true, load: async () => ({ warm }) });
    cancel();
    expect(win.cancelIdleCallback).toHaveBeenCalled();
  });

  it('skips modest PCs / lite mode and lists without JS plugins', async () => {
    const warm = vi.fn(async () => {});
    let idle: (() => void) | null = null;
    const win = { requestIdleCallback: (cb: () => void) => ((idle = cb), 1) };
    scheduleJsPluginWarmup([plugin], { win, capable: () => false, load: async () => ({ warm }) });
    idle!();
    await new Promise((r) => setTimeout(r, 0));
    expect(warm).not.toHaveBeenCalled();
    idle = null;
    scheduleJsPluginWarmup([{ ...plugin, disabled: true }], { win, load: async () => ({ warm }) });
    expect(idle).toBeNull();
  });
});
