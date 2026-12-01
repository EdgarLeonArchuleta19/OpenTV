import React, { useState } from 'react';
import { OpenTvLogo } from './CommonComponents';

/**
 * Episode still with a generic OpenTV artwork when the episode has no image or it fails to
 * load (dead TMDB/Cinemeta URL, offline). Fills its parent (`absolute inset-0`).
 */
export const EpisodeThumb: React.FC<{
  src: string;
  /** Small caption on the generic artwork, e.g. "T1 · E3". */
  label?: string;
  imgClassName?: string;
}> = ({ src, label, imgClassName = '' }) => {
  const [failedSrc, setFailedSrc] = useState<string>('');
  if (src && failedSrc !== src) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        draggable={false}
        onError={() => setFailedSrc(src)}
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
