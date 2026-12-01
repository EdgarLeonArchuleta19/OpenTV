/**
 * Night Mode ("voces claras") Web Audio chain for the PC HTML5 <video> player.
 * Lazily attaches an AudioContext only the first time Night Mode is enabled, so default playback
 * incurs zero Web Audio overhead. When toggled off, bypasses straight to destination.
 *
 * Chain when enabled:
 *   source -> highpass (110 Hz, trims explosion rumble)
 *          -> peaking (2.6 kHz, +4.5 dB, lifts speech clarity)
 *          -> compressor (-28 dB threshold, 8:1 ratio, gentle attack/release)
 *          -> makeup gain (1.42x) -> destination
 */

interface NightModeGraph {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  highpass: BiquadFilterNode;
  voiceBoost: BiquadFilterNode;
  compressor: DynamicsCompressorNode;
  makeup: GainNode;
  active: boolean;
}

const graphs = new WeakMap<HTMLMediaElement, NightModeGraph>();

function ensureGraph(media: HTMLMediaElement): NightModeGraph | null {
  const existing = graphs.get(media);
  if (existing) return existing;

  const AudioCtx =
    typeof window !== 'undefined'
      ? (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
      : undefined;
  if (!AudioCtx) return null;

  try {
    const ctx = new AudioCtx();
    const source = ctx.createMediaElementSource(media);

    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 110;
    highpass.Q.value = 0.7;

    const voiceBoost = ctx.createBiquadFilter();
    voiceBoost.type = 'peaking';
    voiceBoost.frequency.value = 2600;
    voiceBoost.Q.value = 1.0;
    voiceBoost.gain.value = 4.5;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -28;
    compressor.knee.value = 24;
    compressor.ratio.value = 8;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.25;

    const makeup = ctx.createGain();
    makeup.gain.value = 1.42;

    highpass.connect(voiceBoost);
    voiceBoost.connect(compressor);
    compressor.connect(makeup);
    makeup.connect(ctx.destination);

    source.connect(ctx.destination);

    const graph: NightModeGraph = {
      ctx,
      source,
      highpass,
      voiceBoost,
      compressor,
      makeup,
      active: false,
    };
    graphs.set(media, graph);
    return graph;
  } catch {
    return null;
  }
}

/**
 * Enables or disables Night Mode on a <video> element. Returns true when the requested state is
 * active (or cleanly bypassed when disabling).
 */
export function applyNightModeAudio(media: HTMLMediaElement | null, enabled: boolean): boolean {
  if (!media) return false;
  if (!enabled) {
    const g = graphs.get(media);
    if (!g) return true;
    if (g.active) {
      try {
        g.source.disconnect();
        g.source.connect(g.ctx.destination);
        g.active = false;
      } catch {
        return false;
      }
    }
    return true;
  }

  const g = ensureGraph(media);
  if (!g) return false;
  try {
    if (g.ctx.state === 'suspended') {
      void g.ctx.resume().catch(() => {});
    }
    if (!g.active) {
      g.source.disconnect();
      g.source.connect(g.highpass);
      g.active = true;
    }
    return true;
  } catch {
    return false;
  }
}

/** Releases the AudioContext associated with a <video> element on unmount. */
export function disposeNightModeAudio(media: HTMLMediaElement | null): void {
  if (!media) return;
  const g = graphs.get(media);
  if (!g) return;
  graphs.delete(media);
  try {
    g.source.disconnect();
    void g.ctx.close().catch(() => {});
  } catch {
    // ignore
  }
}
