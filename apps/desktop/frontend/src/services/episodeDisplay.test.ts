import { describe, expect, it } from 'vitest';
import { EPISODE_NO_OVERVIEW, episodeOverview, episodeTitle, sanitizeEpisode } from './episodeDisplay';
import type { Episode } from '../types/models';

describe('episode display fallbacks', () => {
  it('names an untitled episode by its number', () => {
    expect(episodeTitle({ number: 4, title: '  ' })).toBe('Episodio 4');
    expect(episodeTitle({ title: 'Piloto', number: 1 })).toBe('Piloto');
    expect(episodeTitle(undefined)).toBe('Episodio');
  });

  it('labels a missing synopsis', () => {
    expect(episodeOverview({ overview: '' })).toBe(EPISODE_NO_OVERVIEW);
    expect(episodeOverview({ overview: 'Algo pasa.' })).toBe('Algo pasa.');
  });

  it('turns a broken episode into a renderable one', () => {
    const raw = { season: 'x', number: null, title: undefined, overview: 42, thumbnail: null } as unknown as Partial<Episode>;
    expect(sanitizeEpisode(raw, 2)).toEqual({
      id: 'ep:1:3',
      season: 1,
      number: 3,
      title: 'Episodio 3',
      overview: '42',
      thumbnail: '',
      released: '',
    });
  });
});
