import { describe, expect, it } from 'vitest';
import type { Episode, MediaItem, WatchProgress } from '../types/models';
import { collectTrackedShows, pickNewEpisode } from './newEpisodes';

const show: MediaItem = {
  id: 'stremio:tt1234567',
  type: 'anime',
  title: 'Frieren',
  year: '2023',
  score: '8.9',
  duration: '',
  genres: [],
  synopsis: '',
  poster: 'p.jpg',
  backdrop: 'b.jpg',
  isAnime: true,
};

const ep = (season: number, number: number, released: string): Episode => ({
  id: `tt1234567:${season}:${number}`,
  season,
  number,
  title: `Cap ${number}`,
  overview: '',
  thumbnail: 'still.jpg',
  released,
});

describe('newEpisodes', () => {
  it('picks the newest unseen episode aired within the last 21 days', () => {
    const eps = [
      ep(2, 1, '2026-10-01'),
      ep(2, 2, '2026-11-20'),
      ep(2, 3, '2026-11-28'),
      ep(2, 4, '2026-12-05'), // future
    ];
    const hit = pickNewEpisode(show, eps, [], '2026-11-30');
    expect(hit).toMatchObject({ season: 2, episode: 3, airDate: '2026-11-28' });
  });

  it('never flags the last watched/in-progress episode or any earlier episode as new', () => {
    const eps = [ep(2, 2, '2026-11-20'), ep(2, 3, '2026-11-28')];
    const progress: WatchProgress[] = [
      {
        itemId: show.id,
        type: 'anime',
        title: show.title,
        poster: show.poster,
        backdrop: show.backdrop,
        season: 2,
        episode: 3,
        episodeTitle: 'Cap 3',
        positionMs: 400_000,
        durationMs: 1_440_000,
        updatedAt: 100,
      },
    ];
    expect(pickNewEpisode(show, eps, progress, '2026-11-30')).toBeNull();
  });

  it('flags a newly aired episode strictly after the last watched episode', () => {
    const eps = [ep(2, 2, '2026-11-20'), ep(2, 3, '2026-11-28')];
    const progress: WatchProgress[] = [
      {
        itemId: show.id,
        type: 'anime',
        title: show.title,
        poster: show.poster,
        backdrop: show.backdrop,
        season: 2,
        episode: 2,
        episodeTitle: 'Cap 2',
        positionMs: 1_380_000,
        durationMs: 1_440_000,
        updatedAt: 100,
      },
    ];
    const hit = pickNewEpisode(show, eps, progress, '2026-11-30');
    expect(hit).toMatchObject({ season: 2, episode: 3, airDate: '2026-11-28' });
  });

  it('returns null when only old or future episodes exist', () => {
    const eps = [ep(1, 1, '2025-01-01'), ep(2, 1, '2026-12-10')];
    expect(pickNewEpisode(show, eps, [], '2026-11-30')).toBeNull();
  });

  it('collects unique IMDb series/anime from progress and myList, ignoring movies', () => {
    const movie: MediaItem = { ...show, id: 'stremio:tt9999999', type: 'movie', isAnime: false };
    const progress: WatchProgress[] = [
      {
        itemId: 'stremio:tt1234567',
        type: 'anime',
        title: 'Frieren',
        poster: '',
        backdrop: '',
        season: 1,
        episode: 1,
        episodeTitle: '',
        positionMs: 1000,
        durationMs: 100000,
        updatedAt: 50,
      },
    ];
    const tracked = collectTrackedShows(progress, [movie, show, { ...show, id: 'stremio:tt7654321', type: 'series', isAnime: false }]);
    expect(tracked.map((t) => t.id)).toEqual(['stremio:tt1234567', 'stremio:tt7654321']);
  });
});
