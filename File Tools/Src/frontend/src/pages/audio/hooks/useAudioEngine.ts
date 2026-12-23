import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import {
  acquireMedia,
  ensureMediaGraph,
  type MediaEntry,
  type MediaInfo,
  releaseMedia,
  setMediaInfo,
} from '../../../shared/media/lib/mediaRegistry.ts';

interface PitchAdjustableAudioElement extends HTMLAudioElement {
  mozPreservesPitch?: boolean;
  webkitPreservesPitch?: boolean;
}

function createAudioElement(src: string) {
  const element = new Audio() as PitchAdjustableAudioElement;
  element.preload = 'auto';
  element.preservesPitch = false;
  element.mozPreservesPitch = false;
  element.webkitPreservesPitch = false;
  element.src = src;

  return element;
}

export interface SongTiming {
  read: () => number;
  aim: (time: number) => number;
}

export function useAudioEngine(
  src: string | null,
  volume: number,
  playbackRate: number,
  info?: MediaInfo | null,
  keepAlive?: () => boolean,
) {
  const keepAliveRef = useRef(keepAlive);
  keepAliveRef.current = keepAlive;
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const entryRef = useRef<MediaEntry | null>(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [knownDuration, setKnownDuration] = useState(0);
  const timingRef = useRef<SongTiming | null>(null);
  const [muted, setMuted] = useState(false);
  const [loop, setLoop] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!src) {
      return;
    }

    const entry = acquireMedia(src, 'audio', () => createAudioElement(src));
    const element = entry.element as HTMLAudioElement;
    entryRef.current = entry;

    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onDuration = () => setDuration(Number.isFinite(element.duration) ? element.duration : 0);
    const onVolume = () => setMuted(element.muted);
    const onError = () => setError(element.error?.message || 'error');

    element.addEventListener('play', onPlay);
    element.addEventListener('pause', onPause);
    element.addEventListener('ended', onPause);
    element.addEventListener('loadedmetadata', onDuration);
    element.addEventListener('durationchange', onDuration);
    element.addEventListener('volumechange', onVolume);
    element.addEventListener('error', onError);

    setError(null);
    setKnownDuration(0);
    timingRef.current = null;
    setPlaying(!element.paused && !element.ended);
    onDuration();
    setMuted(element.muted);
    setLoop(element.loop);
    setAnalyser(entry.graph?.analyser ?? null);
    setAudio(element);

    return () => {
      element.removeEventListener('play', onPlay);
      element.removeEventListener('pause', onPause);
      element.removeEventListener('ended', onPause);
      element.removeEventListener('loadedmetadata', onDuration);
      element.removeEventListener('durationchange', onDuration);
      element.removeEventListener('volumechange', onVolume);
      element.removeEventListener('error', onError);
      entryRef.current = null;
      releaseMedia(entry, keepAliveRef.current);
      setAnalyser(null);
      setAudio(null);
    };
  }, [src]);

  const infoKey = info ? JSON.stringify(info) : '';
  useEffect(() => {
    if (entryRef.current && info) {
      setMediaInfo(entryRef.current, info);
    }
  }, [audio, infoKey]);

  useEffect(() => {
    if (audio) {
      audio.volume = Math.min(1, Math.max(0, volume));
    }
  }, [audio, volume]);

  useEffect(() => {
    if (audio) {
      audio.playbackRate = playbackRate;
    }
  }, [audio, playbackRate]);

  useEffect(() => {
    if (audio) {
      audio.loop = loop;
    }
  }, [audio, loop]);

  const ensureGraph = useCallback(() => {
    const entry = entryRef.current;
    if (!entry) {
      return null;
    }

    const graph = ensureMediaGraph(entry);
    if (graph) {
      setAnalyser(graph.analyser);
    }

    return graph;
  }, [audio]);

  const play = useCallback(async () => {
    if (!audio) {
      return;
    }

    const graph = ensureGraph();
    if (graph?.context.state === 'suspended') {
      await graph.context.resume().catch(() => undefined);
    }
    await audio.play().catch((e: Error) => {
      if (e.name !== 'AbortError') {
        setError(e.message);
      }
    });
  }, [audio, ensureGraph]);

  const pause = useCallback(() => audio?.pause(), [audio]);

  const toggle = useCallback(() => {
    if (!audio) {
      return;
    }

    if (audio.paused) {
      play();
    } else {
      audio.pause();
    }
  }, [audio, play]);

  const seek = useCallback(
    (time: number) => {
      if (!audio) {
        return;
      }

      const aimed = timingRef.current ? timingRef.current.aim(time) : time;
      const max = Number.isFinite(audio.duration) ? audio.duration : aimed;
      audio.currentTime = Math.min(Math.max(0, aimed), max);
    },
    [audio],
  );

  const skip = useCallback(
    (delta: number) => audio && seek((timingRef.current ? timingRef.current.read() : audio.currentTime) + delta),
    [audio, seek],
  );

  const toggleMute = useCallback(() => {
    if (audio) {
      audio.muted = !audio.muted;
    }
  }, [audio]);

  return {
    audio,
    analyser,
    playing,
    duration: knownDuration || duration,
    timingRef,
    setKnownDuration,
    muted,
    loop,
    error,
    play,
    pause,
    toggle,
    seek,
    skip,
    toggleMute,
    setLoop,
  };
}

export type AudioEngine = ReturnType<typeof useAudioEngine>;

export function useAudioTime(
  audio: HTMLAudioElement | null,
  playing: boolean,
  precision = 0.05,
  timingRef?: RefObject<SongTiming | null>,
) {
  const [time, setTime] = useState(0);

  useEffect(() => {
    if (!audio) {
      setTime(0);
      return;
    }

    let last = -1;
    const read = () => timingRef?.current?.read() ?? audio.currentTime;
    const update = () => {
      const current = read();
      if (Math.abs(current - last) >= precision) {
        last = current;
        setTime(current);
      }
    };

    const force = () => {
      last = read();
      setTime(last);
    };

    force();
    audio.addEventListener('timeupdate', update);
    audio.addEventListener('seeked', force);
    audio.addEventListener('seeking', force);

    let frame = 0;
    if (playing) {
      const tick = () => {
        update();
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }

    return () => {
      cancelAnimationFrame(frame);
      audio.removeEventListener('timeupdate', update);
      audio.removeEventListener('seeked', force);
      audio.removeEventListener('seeking', force);
    };
  }, [audio, playing, precision, timingRef]);

  return time;
}
