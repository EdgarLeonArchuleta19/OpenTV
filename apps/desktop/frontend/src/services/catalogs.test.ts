import { describe, expect, it } from 'vitest';
import { BUILTIN_PLUGINS, isLiveTvPlugin, parseCommunityCatalog } from './catalogs';

describe('isLiveTvPlugin', () => {
  it('puts channel-only plugins under live TV', () => {
    expect(isLiveTvPlugin({ types: ['tv'] })).toBe(true);
    expect(isLiveTvPlugin({ types: ['channel', 'TV'] })).toBe(true);
  });

  it('keeps movie/series plugins (and untyped ones) under Películas y series', () => {
    expect(isLiveTvPlugin({ types: ['movie', 'series'] })).toBe(false);
    expect(isLiveTvPlugin({ types: ['movie', 'tv'] })).toBe(false);
    expect(isLiveTvPlugin({ types: [] })).toBe(false);
  });

  it('never classifies the bundled plugins as live TV', () => {
    expect(BUILTIN_PLUGINS.some(isLiveTvPlugin)).toBe(false);
  });
});

describe('parseCommunityCatalog', () => {
  it('keeps valid HTTPS sources and drops insecure, duplicate or malformed entries', () => {
    const parsed = parseCommunityCatalog({
      version: 1,
      sources: [
        { id: 'ok1', name: 'Fuente Buena', url: 'https://example.com/manifest.json', description: 'OK', category: 'directas', kind: 'stremio', recommendedRank: 1 },
        { id: 'ok1', name: 'Duplicada', url: 'https://example.com/dup.json', kind: 'stremio' },
        { id: 'bad_http', name: 'Insegura', url: 'http://example.com/manifest.json', kind: 'stremio' },
        { id: 'bad_kind', name: 'Rara', url: 'https://example.com/x.json', kind: 'exe' },
        { id: 'm3u1', name: 'TV', url: 'https://example.com/tv.m3u8', kind: 'm3u', logo: 'http://insecure.example/a.png' },
      ],
    });
    expect(parsed).toEqual([
      {
        id: 'ok1',
        name: 'Fuente Buena',
        url: 'https://example.com/manifest.json',
        description: 'OK',
        category: 'directas',
        kind: 'stremio',
        recommendedRank: 1,
      },
      {
        id: 'm3u1',
        name: 'TV',
        url: 'https://example.com/tv.m3u8',
        description: '',
        category: 'directas',
        kind: 'm3u',
      },
    ]);
  });
});
