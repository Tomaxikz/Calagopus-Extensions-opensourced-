import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { sampleArtwork } from '../lib/artworkPalette.ts';
import { analyzeBeats, type BeatDetectorState, createBeatDetector, resetBeatDetector } from '../lib/beatDetector.ts';
import { type BeatNotes, createBeatNotes } from '../lib/beatNotes.ts';
import { createHitState, type HitState, measureHits, pickHit } from '../lib/hitStrength.ts';
import { analyzeMotion, createMotionState, type MotionState } from '../lib/motion.ts';
import {
  createRenderState,
  dropShake,
  type MotionCenter,
  type RenderState,
  renderMotion,
} from '../lib/motionRender.ts';
import { useMotionSettings } from '../lib/motionSettings.ts';
import { noteSeekResult, predictSeekError, seekTableTrusted } from '../lib/seekTable.ts';
import { createSongHitState, readSongHit, type SongHitState } from '../lib/songHits.ts';
import {
  CUE_CATCH_UP_SECONDS,
  createPlaybackClock,
  createSongCueState,
  type PlaybackClock,
  readPlaybackClock,
  readSongCues,
  type SongCueState,
  type SongCues,
  type SongMap,
} from '../lib/songMap.ts';
import { blockLevel, createSongSync, feedSongSync, resetSongSync, type SongSync } from '../lib/songSync.ts';
import { createSpectrumDelay, delaySpectrum } from '../lib/spectrumDelay.ts';
import {
  BEAT_ZOOM_RANGE,
  type CanvasSurface,
  createWaveformState,
  drawVisualizer,
  observeCanvasSize,
  prepareSurface,
  type SpectrumSource,
  type WaveformPalette,
  type WaveformState,
} from '../lib/visualizer.ts';

interface UseAudioVisualizerOptions {
  audio: HTMLAudioElement | null;
  analyser: AnalyserNode | null;
  playing: boolean;
  artworkUrl: string | null;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  stageRef: RefObject<HTMLElement | null>;
  notesLayerRef: RefObject<HTMLElement | null>;
  songMap?: SongMap | null;
}

const MAX_OUTPUT_LATENCY_SECONDS = 0.25;
const STAGE_ZOOM = 0.1;
const NATURAL_LAG_SECONDS = 0.05;
const HIT_LEAD_SECONDS = 0.025;

const outputLatency = (context: BaseAudioContext) => {
  const live = context as AudioContext;
  const latency = (live.outputLatency || 0) + (live.baseLatency || 0);
  return Math.min(MAX_OUTPUT_LATENCY_SECONDS, Math.max(0, latency));
};

const resetScale = (element: HTMLElement | null) => {
  if (element && element.style.transform !== 'scale(1)') {
    element.style.transform = 'scale(1)';
  }
};

const readThemeStyle = (canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) => {
  const style = getComputedStyle(canvas);
  context.fillStyle = '#4dabf7';
  context.fillStyle = style.color;
  const radius = parseFloat(style.outlineOffset);
  return { color: String(context.fillStyle), radius: Number.isFinite(radius) ? radius : 0 };
};

export const useAudioVisualizer = ({
  audio,
  analyser,
  playing,
  artworkUrl,
  canvasRef,
  stageRef,
  notesLayerRef,
  songMap = null,
}: UseAudioVisualizerOptions) => {
  const stateRef = useRef<WaveformState>(createWaveformState());
  const motionRef = useRef<MotionState>(createMotionState());
  const beatsRef = useRef<BeatDetectorState>(createBeatDetector());
  const hitsRef = useRef<HitState>(createHitState());
  const renderRef = useRef<RenderState>(createRenderState());
  const centerRef = useRef<MotionCenter>({ x: 0, y: 0, radius: 60 });
  const motionOptions = useMotionSettings((store) => store.options);
  const optionsRef = useRef(motionOptions);
  optionsRef.current = motionOptions;
  const themeRef = useRef({ color: '#4dabf7', radius: 0 });
  const paletteRef = useRef<WaveformPalette | null>(null);
  const notesRef = useRef<BeatNotes | null>(null);
  const lastBeatEffectRef = useRef(0);
  const songMapRef = useRef(songMap);
  songMapRef.current = songMap;
  const clockRef = useRef<PlaybackClock>(createPlaybackClock());
  const cuesRef = useRef<SongCueState>(createSongCueState());
  const syncRef = useRef<SongSync>(createSongSync());
  const songHitRef = useRef<SongHitState>(createSongHitState());

  const [backdrop, setBackdrop] = useState<string | null>(null);
  const [waveformPalette, setWaveformPalette] = useState<WaveformPalette | null>(null);

  useEffect(() => {
    stateRef.current = createWaveformState();
    motionRef.current = createMotionState();
    beatsRef.current = createBeatDetector();
    hitsRef.current = createHitState();
    renderRef.current = createRenderState();
    clockRef.current = createPlaybackClock();
    cuesRef.current = createSongCueState();
    syncRef.current = createSongSync(!!audio && audio.currentTime < 1);
    songHitRef.current = createSongHitState();
    resetScale(stageRef.current);
    if (!audio) {
      return;
    }

    const reset = () => {
      resetBeatDetector(beatsRef.current);
      hitsRef.current = createHitState();
      clockRef.current = createPlaybackClock();
      cuesRef.current.previous = Number.NaN;
      songHitRef.current.previous = Number.NaN;
    };

    const onSeeking = () => {
      reset();
      cuesRef.current.fired = Number.NaN;
      const table = songMapRef.current?.seekTable;
      resetSongSync(
        syncRef.current,
        table ? predictSeekError(table, audio.currentTime, audio.duration) : null,
        !!table && seekTableTrusted(table),
      );
    };
    audio.addEventListener('seeking', onSeeking);
    audio.addEventListener('play', reset);

    return () => {
      audio.removeEventListener('seeking', onSeeking);
      audio.removeEventListener('play', reset);
    };
  }, [audio]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) {
      return;
    }

    themeRef.current = readThemeStyle(canvas, context);
    const cleanup = observeCanvasSize(canvas, () => {
      themeRef.current = readThemeStyle(canvas, context);
    });

    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    const refreshTheme = () => {
      themeRef.current = readThemeStyle(canvas, context);
    };
    const themeObserver = new MutationObserver(refreshTheme);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-mantine-color-scheme', 'style', 'class'],
    });
    scheme.addEventListener('change', refreshTheme);

    return () => {
      cleanup();
      themeObserver.disconnect();
      scheme.removeEventListener('change', refreshTheme);
    };
  }, [canvasRef]);

  useEffect(() => {
    const layer = notesLayerRef.current;
    if (!layer) {
      return;
    }

    notesRef.current = createBeatNotes(layer);

    return () => {
      notesRef.current?.dispose();
      notesRef.current = null;
    };
  }, [notesLayerRef]);

  useEffect(() => {
    let active = true;
    const apply = (image: string | null, palette: WaveformPalette | null) => {
      paletteRef.current = palette;
      setBackdrop(image);
      setWaveformPalette(palette);
    };

    if (!artworkUrl) {
      apply(null, null);
      return;
    }

    sampleArtwork(artworkUrl).then((sample) => {
      if (active) {
        apply(sample?.backdrop ?? null, sample?.palette ?? null);
      }
    });

    return () => {
      active = false;
    };
  }, [artworkUrl]);

  useEffect(() => {
    if (!playing || !analyser) {
      resetScale(stageRef.current);
      resetScale(canvasRef.current);
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const handleBeat = (strength: number) => {
      const now = performance.now();
      if (now - lastBeatEffectRef.current < 140) {
        return;
      }

      lastBeatEffectRef.current = now;

      if (optionsRef.current.beatNotes) {
        notesRef.current?.emit(strength, paletteRef.current?.default || themeRef.current.color);
      }
    };

    let frameZoom = 1;
    let frameBeat: number | null = null;
    let frameCount = 0;

    const onFrameBeat = (strength: number) => {
      frameBeat = strength;
      handleBeat(strength);
    };

    const handleBeatZoomChange = (zoom: number) => {
      frameZoom = zoom;
    };

    const measureCenter = () => {
      const art = stageRef.current?.querySelector<HTMLElement>('.ft-audio-art');
      const canvasRect = canvas.getBoundingClientRect();
      if (!art || !canvasRect.width) {
        centerRef.current = { x: canvasRect.width / 2, y: canvasRect.height / 2, radius: 60 };
        return;
      }

      const rect = art.getBoundingClientRect();
      centerRef.current = {
        x: rect.left + rect.width / 2 - canvasRect.left,
        y: rect.top + rect.height / 2 - canvasRect.top,
        radius: Math.max(24, Math.min(rect.width, rect.height) / 2),
      };
    };

    const writeStageTransform = (shakeX: number, shakeY: number) => {
      const stage = stageRef.current;
      if (!stage) {
        return;
      }

      const pulse = optionsRef.current.beatZoom ? Math.max(0, frameZoom - 1) / BEAT_ZOOM_RANGE : 0;
      const zoom = Math.min(0.15, STAGE_ZOOM * optionsRef.current.intensity);
      const scale = pulse > 0.004 ? Math.round((1 + pulse * zoom) * 10000) / 10000 : 1;
      const transform =
        shakeX || shakeY
          ? `translate(${shakeX.toFixed(1)}px, ${shakeY.toFixed(1)}px) scale(${scale})`
          : `scale(${scale})`;
      if (stage.style.transform !== transform) {
        stage.style.transform = transform;
      }
    };

    clockRef.current = createPlaybackClock();
    cuesRef.current.previous = Number.NaN;
    songHitRef.current.previous = Number.NaN;

    const frameSpectrum = new Float32Array(analyser.frequencyBinCount);
    const spectrumDelay = createSpectrumDelay(analyser.frequencyBinCount);
    const frameWave = new Float32Array(analyser.fftSize);
    const blockLag = analyser.fftSize / 2 / analyser.context.sampleRate;
    const frameSource: SpectrumSource = {
      frequencyBinCount: analyser.frequencyBinCount,
      minDecibels: analyser.minDecibels,
      maxDecibels: analyser.maxDecibels,
      context: analyser.context,
      getFloatFrequencyData: (target) => target.set(frameSpectrum),
    };
    let frame = 0;
    let last = performance.now();

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const dtMs = Math.min(100, Math.max(1, now - last));
      last = now;

      const surface: CanvasSurface | null = prepareSurface(canvas);
      if (!surface) {
        return;
      }

      const options = optionsRef.current;
      const color = paletteRef.current?.default || themeRef.current.color;
      frameBeat = null;
      if (frameCount++ % 20 === 0) {
        measureCenter();
      }
      analyser.getFloatFrequencyData(frameSpectrum);
      const waitMs = (outputLatency(analyser.context) - NATURAL_LAG_SECONDS) * 1000;
      if (waitMs > 5) {
        delaySpectrum(spectrumDelay, frameSpectrum, now, waitMs);
      }
      const onsets = analyzeBeats(beatsRef.current, frameSpectrum, analyser.context.sampleRate, now);
      let hit = -1;

      const map = songMapRef.current;
      let cues: SongCues | null = null;
      if (map && audio) {
        const rate = audio.playbackRate || 1;
        const media = readPlaybackClock(clockRef.current, audio.currentTime, rate, now);
        const sync = syncRef.current;
        analyser.getFloatTimeDomainData(frameWave);
        const matched = feedSongSync(
          sync,
          map.levels,
          map.duration,
          media - blockLag * rate,
          blockLevel(frameWave),
          now,
        );
        if (sync.verdict && map.seekTable) {
          noteSeekResult(map.seekTable, sync.verdict.predicted, sync.verdict.found);
        }
        sync.verdict = null;
        const heard = media + sync.offset - outputLatency(analyser.context) * rate;
        if (matched) {
          cuesRef.current.previous = heard - CUE_CATCH_UP_SECONDS;
        }
        cues = readSongCues(map, cuesRef.current, heard, !sync.settled);
        const songHit = readSongHit(map.hits, songHitRef.current, heard + HIT_LEAD_SECONDS * rate);
        if (sync.matched) {
          hit = songHit;
        }
      }
      if (hit < 0) {
        hit = pickHit(
          hitsRef.current,
          measureHits(hitsRef.current, frameSpectrum, analyser.context.sampleRate, dtMs),
          now,
        );
      }

      drawVisualizer({
        surface,
        analyser: frameSource,
        state: stateRef.current,
        color,
        colors: paletteRef.current?.stops,
        radius: themeRef.current.radius,
        now,
        dtMs,
        intensity: audio?.muted ? 0 : (audio?.volume ?? 1),
        drawBars: options.mode === 'bars',
        beat: onsets.kick || null,
        hit,
        onBeat: onFrameBeat,
        onBeatZoomChange: handleBeatZoomChange,
      });

      const spectrum = stateRef.current.spectrum;
      const bars = stateRef.current.bars;
      if (!spectrum || !bars) {
        return;
      }

      const features = analyzeMotion(motionRef.current, spectrum, analyser.context.sampleRate, now, dtMs, onsets, cues);
      renderMotion(renderRef.current, {
        ctx: surface.context,
        width: surface.width,
        height: surface.height,
        bars,
        features,
        beat: frameBeat,
        options,
        center: centerRef.current,
        color,
        palette: paletteRef.current?.stops,
        dtMs,
      });
      const [shakeX, shakeY] = dropShake(features, options, now);
      writeStageTransform(shakeX, shakeY);
    };

    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      resetScale(stageRef.current);
      resetScale(canvasRef.current);
    };
  }, [playing, analyser, audio]);

  const songTime = useCallback(() => {
    if (!audio) {
      return 0;
    }

    const latency = analyser && !audio.paused ? outputLatency(analyser.context) * (audio.playbackRate || 1) : 0;
    return Math.max(0, audio.currentTime + syncRef.current.offset - latency);
  }, [audio, analyser]);

  return { backdrop, waveformPalette, songTime };
};
