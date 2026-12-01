import { describe, expect, it } from 'vitest';
import { liveChannelId } from './liveTv';

describe('liveChannelId', () => {
  it('matches the FNV-1a reference values shared with Rust and Android', () => {
    expect(liveChannelId('p', '')).toBe('p_811c9dc5');
    expect(liveChannelId('p', 'a')).toBe('p_e40c292c');
  });

  it('depends on the stream URL, not its position', () => {
    const a = liveChannelId('web', 'https://cdn.example/a.m3u8');
    const b = liveChannelId('web', 'https://cdn.example/b.m3u8');
    expect(a).not.toBe(b);
    expect(liveChannelId('web', 'https://cdn.example/a.m3u8')).toBe(a);
  });
});
