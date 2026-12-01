import React, { useState } from 'react';
import { OpenTvLogo } from './CommonComponents';

/**
 * Episode still that falls back to the series backdrop (`fallbackSrc`) when the episode
 * has no image or its URL fails to load, and only shows generic OpenTV artwork when both
 * are unavailable. Fills its parent (`absolute inset-0`).
 */
export const EpisodeThumb: React.FC<{
  src: string;
  /** Series backdrop (or poster) used when the episode has no still or it fails to load. */
  fallbackSrc?: string;
  /** Small caption on the generic artwork, e.g. "T1 · E3". */
  label?: string;
  imgClassName?: string;
}> = ({ src, fallbackSrc = '', label, imgClassName = '' }) => {
  const [failedSrc, setFailedSrc] = useState<string>('');
  const [failedFallback, setFailedFallback] = useState<string>('');

  const primaryOk = Boolean(src) && failedSrc !== src;
  const fallbackOk = Boolean(fallbackSrc) && fallbackSrc !== src && failedFallback !== fallbackSrc;
  const activeSrc = primaryOk ? src : fallbackOk ? fallbackSrc : '';

  if (activeSrc) {
    return (
      <img
        src={activeSrc}
        alt=""
        loading="lazy"
        draggable={false}
        onError={() => {
          if (activeSrc === src) setFailedSrc(src);
          else setFailedFallback(fallbackSrc);
        }}
        className={`pointer-events-none absolute inset-0 h-full w-full object-cover ${imgClassName}`}
      />
    );
  }
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-elev-hi via-elev to-surface"
    >
      <OpenTvLogo className="h-[30%] max-h-14 w-auto text-fg/25" />
      {label && <span className="text-[11px] font-bold tracking-[0.14em] text-fg/35 uppercase">{label}</span>}
    </div>
  );
};
