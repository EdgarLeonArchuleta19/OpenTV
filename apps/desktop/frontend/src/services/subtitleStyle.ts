import type { CSSProperties } from 'react';
import type { SubtitlePreset, SubtitleStylePrefs } from '../types/models';

export const DEFAULT_SUBTITLE_PRESET: SubtitlePreset = 'cine';

export const SUBTITLE_PRESETS: Array<{ id: SubtitlePreset; label: string; hint: string }> = [
  { id: 'cine', label: 'Cine', hint: 'Letra limpia con sombra suave, sin recuadro' },
  { id: 'clasico', label: 'Con fondo', hint: 'Recuadro oscuro detrás de cada línea' },
  { id: 'contorno', label: 'Contorno', hint: 'Borde negro marcado, se lee sobre escenas claras' },
  { id: 'amarillo', label: 'Amarillo', hint: 'Letra amarilla con sombra, como en DVD' },
];

/** Sizes offered in Settings and in the player (px at a 720p-tall reference, scaling up in fullscreen). */
export const SUBTITLE_SIZES: Array<{ px: number; label: string }> = [
  { px: 28, label: 'Pequeño' },
  { px: 36, label: 'Normal' },
  { px: 46, label: 'Grande' },
];

export function subtitleSizeIndex(px: number): number {
  return px <= 31 ? 0 : px >= 41 ? 2 : 1;
}

export function subtitlePresetOf(prefs: Pick<SubtitleStylePrefs, 'preset'>): SubtitlePreset {
  return SUBTITLE_PRESETS.some((p) => p.id === prefs.preset) ? (prefs.preset as SubtitlePreset) : DEFAULT_SUBTITLE_PRESET;
}

const FONT_STACK = '"Segoe UI Variable Display", "Segoe UI", system-ui, -apple-system, sans-serif';

/** Soft layered shadow: readable on any frame without a box (cinema / streaming look). */
const CINEMA_SHADOW =
  '0 0 1px rgba(0,0,0,0.95), 0 1px 2px rgba(0,0,0,0.9), 0 2px 6px rgba(0,0,0,0.7), 0 0 18px rgba(0,0,0,0.38)';

/**
 * Inline style of the subtitle text for the chosen preset. The size follows the window height
 * (`sizePx` is the size at ~720 px tall, growing up to fullscreen), so fullscreen looks like a
 * cinema subtitle instead of a fixed small caption. `preview` uses fixed pixels for samples.
 */
export function subtitleTextStyle(prefs: SubtitleStylePrefs, preview = false): CSSProperties {
  const px = prefs.sizePx || 36;
  const base: CSSProperties = {
    fontFamily: FONT_STACK,
    fontSize: preview ? `${Math.round(px * 0.72)}px` : `clamp(${px}px, ${(px * 0.142).toFixed(2)}vh, ${px * 2.4}px)`,
    lineHeight: 1.28,
    letterSpacing: '0.005em',
    whiteSpace: 'pre-line',
  };
  switch (subtitlePresetOf(prefs)) {
    case 'clasico':
      return {
        ...base,
        color: '#ffffff',
        fontWeight: 600,
        backgroundColor: 'rgba(8, 8, 10, 0.78)',
        padding: '0.08em 0.42em',
        borderRadius: '0.22em',
        // One box per line, like broadcast captions.
        WebkitBoxDecorationBreak: 'clone',
        boxDecorationBreak: 'clone',
      };
    case 'contorno':
      return {
        ...base,
        color: '#ffffff',
        fontWeight: 700,
        WebkitTextStroke: '0.16em #000000',
        paintOrder: 'stroke fill',
        textShadow: '0 2px 4px rgba(0,0,0,0.6)',
      };
    case 'amarillo':
      return { ...base, color: '#ffe14d', fontWeight: 600, textShadow: CINEMA_SHADOW };
    case 'cine':
    default:
      return { ...base, color: '#fbfbfb', fontWeight: 600, textShadow: CINEMA_SHADOW };
  }
}
