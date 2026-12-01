import React, { memo, useCallback, useEffect, useRef } from 'react';

export function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

const clamp01 = (n: number) => (n > 1 ? 1 : n > 0 ? n : 0);

interface PlayerSeekBarProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** Start offset of an FFmpeg compat stream (its element time restarts at 0 from the seek point). */
  offsetRef: React.RefObject<number>;
  compatActive: boolean;
  duration: number;
  onSeek: (sec: number) => void;
  /** Filled by the bar: paints a position right away (e.g. a compat seek before the new stream loads). */
  syncRef: React.RefObject<((sec: number) => void) | null>;
}

/**
 * Bottom seek row (time · bar · duration). It owns its time display: video events are painted
 * straight into the DOM (transform: scaleX, textContent), so playback progress and hovering never
 * re-render the player tree.
 */
export const PlayerSeekBar = memo(function PlayerSeekBar({
  videoRef,
  offsetRef,
  compatActive,
  duration,
  onSeek,
  syncRef,
}: PlayerSeekBarProps) {
  const timeTextRef = useRef<HTMLSpanElement>(null);
  const playedRef = useRef<HTMLDivElement>(null);
  const bufferedRef = useRef<HTMLDivElement>(null);
  const hoverFillRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const draggingRef = useRef(false);
  const lastTextRef = useRef('0:00');
  const lastPlayedRef = useRef(-1);
  const lastBufferedRef = useRef(-1);
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const compatRef = useRef(compatActive);
  compatRef.current = compatActive;

  const paint = useCallback((sec: number, bufferedEnd: number | null) => {
    const d = durationRef.current;
    const text = formatTime(sec);
    if (text !== lastTextRef.current && timeTextRef.current) {
      lastTextRef.current = text;
      timeTextRef.current.textContent = text;
    }
    const played = d > 0 ? clamp01(sec / d) : 0;
    if (played !== lastPlayedRef.current && playedRef.current) {
      lastPlayedRef.current = played;
      playedRef.current.style.transform = `scaleX(${played})`;
    }
    if (bufferedEnd !== null) {
      const buffered = d > 0 ? clamp01(bufferedEnd / d) : 0;
      if (buffered !== lastBufferedRef.current && bufferedRef.current) {
        lastBufferedRef.current = buffered;
        bufferedRef.current.style.transform = `scaleX(${buffered})`;
      }
    }
    const input = inputRef.current;
    if (input && !draggingRef.current) input.value = String(sec);
  }, []);

  const readVideo = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    const off = compatRef.current ? offsetRef.current || 0 : 0;
    const buffered = v.buffered.length > 0 ? off + v.buffered.end(v.buffered.length - 1) : null;
    paint(off + (v.currentTime || 0), buffered);
  }, [offsetRef, paint, videoRef]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const events = ['timeupdate', 'seeking', 'progress', 'emptied', 'loadedmetadata'] as const;
    for (const ev of events) v.addEventListener(ev, readVideo);
    return () => {
      for (const ev of events) v.removeEventListener(ev, readVideo);
    };
  }, [readVideo, videoRef]);

  // Duration / compat changes alter the ratios: repaint from the element.
  useEffect(() => {
    readVideo();
  }, [compatActive, duration, readVideo]);

  useEffect(() => {
    syncRef.current = (sec: number) => paint(sec, null);
    return () => {
      syncRef.current = null;
    };
  }, [paint, syncRef]);

  const hideHover = () => {
    if (bubbleRef.current) bubbleRef.current.style.display = 'none';
    if (hoverFillRef.current) hoverFillRef.current.style.display = 'none';
  };

  return (
    <div className="flex items-center gap-4">
      <span ref={timeTextRef} className="w-14 text-right text-[13.5px] font-semibold tabular-nums text-white/90">
        0:00
      </span>

      <div
        onMouseMove={(e) => {
          const d = durationRef.current;
          if (!d) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const pct = clamp01((e.clientX - rect.left) / rect.width);
          const bubble = bubbleRef.current;
          if (bubble) {
            bubble.style.left = `${pct * 100}%`;
            bubble.textContent = formatTime(pct * d);
            bubble.style.display = '';
          }
          const fill = hoverFillRef.current;
          if (fill) {
            fill.style.transform = `scaleX(${pct})`;
            fill.style.display = '';
          }
        }}
        onMouseLeave={hideHover}
        className="group/seek relative flex h-7 flex-1 items-center"
      >
        <div
          ref={bubbleRef}
          style={{ display: 'none' }}
          className="pointer-events-none absolute -top-11 -translate-x-1/2 rounded-[10px] border border-white/15 bg-[#0e0e11]/94 px-3 py-1 text-[13.5px] font-bold tabular-nums text-white shadow-xl"
        />

        <div className="pointer-events-none absolute inset-x-0 h-[5px] overflow-hidden rounded-full bg-white/22 transition-[height] group-hover/seek:h-[8px]">
          <div ref={bufferedRef} style={{ transform: 'scaleX(0)' }} className="absolute inset-0 origin-left bg-white/32" />
          <div
            ref={hoverFillRef}
            style={{ display: 'none', transform: 'scaleX(0)' }}
            className="absolute inset-0 origin-left bg-white/22"
          />
          <div
            ref={playedRef}
            style={{ transform: 'scaleX(0)', backgroundColor: 'var(--ot-accent)' }}
            className="absolute inset-0 origin-left"
          />
        </div>

        <input
          ref={inputRef}
          type="range"
          min={0}
          max={duration || 1}
          step={0.5}
          defaultValue={0}
          onPointerDown={() => {
            draggingRef.current = true;
            const release = () => {
              draggingRef.current = false;
              window.removeEventListener('pointerup', release);
              window.removeEventListener('pointercancel', release);
            };
            window.addEventListener('pointerup', release);
            window.addEventListener('pointercancel', release);
          }}
          onChange={(e) => onSeek(Number(e.target.value))}
          className="ot-range relative z-10 w-full cursor-pointer opacity-0 hover:opacity-100"
        />
      </div>

      <span className="w-14 text-[13.5px] font-semibold tabular-nums text-white/60">{formatTime(duration)}</span>
    </div>
  );
});
