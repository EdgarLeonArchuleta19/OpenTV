import { describe, expect, it } from 'vitest';
import { continueWatchingRow, isFinished, resumeEpisodeOf } from './continueWatching';
import type { WatchProgress } from '../types/models';

const ep = (itemId: string, season: number, episode: number, updatedAt: number, pos = 0.5): WatchProgress => ({
  itemId,
  type: 'series',
  title: itemId,
  poster: '',
  backdrop: '',
  season,
  episode,
  episodeTitle: '',
  positionMs: pos * 3_000_000,
  durationMs: 3_000_000,
  updatedAt,
});

describe('continueWatchingRow', () => {
  it('keeps only the most recently watched episode per series', () => {
    const row = continueWatchingRow([ep('a', 1, 3, 10), ep('a', 2, 1, 30), ep('b', 1, 1, 20), ep('a', 1, 5, 5)]);
    expect(row.map((e) => [e.itemId, e.season, e.episode])).toEqual([
      ['a', 2, 1],
      ['b', 1, 1],
    ]);
  });

  it('hides the title when its latest episode is finished and has no next one', () => {
    const row = continueWatchingRow([ep('a', 1, 2, 20, 0.99), ep('a', 1, 1, 10)]);
    expect(row).toEqual([]);
  });

  it('offers the next episode as an up-next card when the latest one was finished', () => {
    const done = { ...ep('a', 1, 3, 20, 0.97), nextSeason: 2, nextEpisode: 1, nextEpisodeTitle: 'Piloto' };
    const [card] = continueWatchingRow([done, ep('a', 1, 1, 10)]);
    expect(card).toMatchObject({ itemId: 'a', season: 2, episode: 1, episodeTitle: 'Piloto', positionMs: 0, upNext: true });
  });
});

describe('resumeEpisodeOf', () => {
  const eps = [
    { season: 1, number: 1 },
    { season: 1, number: 2 },
    { season: 1, number: 3 },
    { season: 2, number: 1 },
  ];

  it('picks the episode played last, even if an earlier one is unfinished', () => {
    const r = resumeEpisodeOf([ep('a', 1, 1, 10, 0.4), ep('a', 1, 2, 20, 0.05)], 'a', eps);
    expect(r).toEqual({ episode: { season: 1, number: 2 }, next: false });
  });

  it('offers the next episode (crossing seasons) when the last one was finished', () => {
    expect(resumeEpisodeOf([ep('a', 1, 2, 20, 0.95)], 'a', eps)).toEqual({ episode: { season: 1, number: 3 }, next: true });
    expect(resumeEpisodeOf([ep('a', 1, 3, 20, 0.99)], 'a', eps)).toEqual({ episode: { season: 2, number: 1 }, next: true });
  });

  it('returns null when nothing was played or the finale was finished', () => {
    expect(resumeEpisodeOf([], 'a', eps)).toBeNull();
    expect(resumeEpisodeOf([ep('a', 2, 1, 20, 0.99)], 'a', eps)).toBeNull();
  });

  it('counts 92 % as watched, like Android', () => {
    expect(isFinished({ positionMs: 920_000, durationMs: 1_000_000 })).toBe(true);
    expect(isFinished({ positionMs: 910_000, durationMs: 1_000_000 })).toBe(false);
  });
});
