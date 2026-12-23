import {
  faBackward,
  faClosedCaptioning,
  faCompress,
  faExpand,
  faForward,
  faPause,
  faPlay,
  faTriangleExclamation,
  faVolumeHigh,
  faVolumeLow,
  faVolumeXmark,
  faWindowRestore,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Slider } from '@mantine/core';
import classNames from 'classnames';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import { useFileManagerStore } from '@/stores/fileManager.ts';
import type { Subtitle } from '../hooks/useSidecarSubtitles.ts';
import { formatTime } from '../../../shared/lib/formats.ts';
import { isEditableTarget } from '../../../shared/lib/keyboard.ts';
import {
  acquireMedia,
  type MediaEntry,
  type MediaInfo,
  releaseMedia,
  setMediaInfo,
} from '../../../shared/media/lib/mediaRegistry.ts';
import { useExtTranslations } from '../../../translations.ts';
import { SpeedControl } from '../../audio/components/Controls.tsx';

interface VideoPlayerProps {
  src: string;
  subtitles: Subtitle[];
  active?: boolean;
  onInfo?: (info: { width: number; height: number; duration: number }) => void;
  info?: MediaInfo | null;
  keepAlive?: () => boolean;
}

const idleMs = 2500;

interface PitchAdjustableVideoElement extends HTMLVideoElement {
  mozPreservesPitch?: boolean;
  webkitPreservesPitch?: boolean;
}

function applyRate(video: PitchAdjustableVideoElement, rate: number) {
  video.preservesPitch = false;
  video.mozPreservesPitch = false;
  video.webkitPreservesPitch = false;
  video.playbackRate = rate;
}

function createVideoElement(src: string) {
  const element = document.createElement('video') as PitchAdjustableVideoElement;
  element.playsInline = true;
  element.preload = 'metadata';
  element.className = 'ft-video-element';
  element.preservesPitch = false;
  element.mozPreservesPitch = false;
  element.webkitPreservesPitch = false;
  element.src = src;

  return element;
}

export default function VideoPlayer({ src, subtitles, active = true, onInfo, info, keepAlive }: VideoPlayerProps) {
  const keepAliveRef = useRef(keepAlive);
  keepAliveRef.current = keepAlive;
  const { t } = useExtTranslations();
  const rootRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const entryRef = useRef<MediaEntry | null>(null);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const idleRef = useRef(0);
  const { volume, setVolume } = useFileManagerStore(
    useShallow((state) => ({ volume: state.audioPlayerVolume, setVolume: state.setAudioPlayerVolume })),
  );

  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [dragging, setDragging] = useState<number | null>(null);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [subtitle, setSubtitle] = useState(-1);
  const [fullscreen, setFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [failed, setFailed] = useState(false);

  const latestRef = useRef({ volume, rate, onInfo, showControls: () => undefined as void, setVolume });
  const infoKey = info ? JSON.stringify(info) : '';

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => undefined);
    } else {
      rootRef.current?.requestFullscreen().catch(() => undefined);
    }
  };

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }

    const entry = acquireMedia(src, 'video', () => createVideoElement(src));
    const element = entry.element as HTMLVideoElement;
    host.appendChild(element);
    videoRef.current = element;
    entryRef.current = entry;

    const sync = () => {
      setPlaying(!element.paused && !element.ended);
      setTime(element.currentTime);
      setDuration(Number.isFinite(element.duration) ? element.duration : 0);
      setMuted(element.muted);
    };

    const onPlay = () => {
      setPlaying(true);
      latestRef.current.showControls();
    };

    const onPause = () => {
      setPlaying(false);
      setControlsVisible(true);
    };
    const onTime = () => setTime(element.currentTime);
    const onDuration = () => setDuration(Number.isFinite(element.duration) ? element.duration : 0);
    const onMetadata = () => {
      const latest = latestRef.current;
      element.volume = Math.min(1, Math.max(0, latest.volume));
      applyRate(element, latest.rate);
      latest.onInfo?.({ width: element.videoWidth, height: element.videoHeight, duration: element.duration });
    };

    const onVolume = () => {
      setMuted(element.muted);
      if (!element.muted) {
        latestRef.current.setVolume(element.volume);
      }
    };
    const onError = () => setFailed(true);
    const onClick = () => {
      if (element.paused) {
        element.play().catch(() => undefined);
      } else {
        element.pause();
      }
    };

    const listeners: [string, EventListener][] = [
      ['play', onPlay],
      ['pause', onPause],
      ['ended', onPause],
      ['timeupdate', onTime],
      ['seeked', onTime],
      ['durationchange', onDuration],
      ['loadedmetadata', onMetadata],
      ['volumechange', onVolume],
      ['error', onError],
      ['click', onClick],
      ['dblclick', toggleFullscreen],
    ];
    listeners.forEach(([event, listener]) => element.addEventListener(event, listener));

    setFailed(!!element.error);
    sync();
    if (element.readyState >= 1) {
      onMetadata();
    }
    setVideo(element);

    return () => {
      listeners.forEach(([event, listener]) => element.removeEventListener(event, listener));
      videoRef.current = null;
      entryRef.current = null;
      setVideo(null);
      releaseMedia(entry, keepAliveRef.current);
    };
  }, [src]);

  useEffect(() => {
    if (entryRef.current && info) {
      setMediaInfo(entryRef.current, info);
    }
  }, [video, infoKey]);

  useEffect(() => {
    if (subtitles.length && subtitle === -1) {
      setSubtitle(0);
    }
    if (!subtitles.length) {
      setSubtitle(-1);
    }
  }, [subtitles.length]);

  useEffect(() => {
    if (!video) {
      return;
    }

    video.querySelectorAll('track[data-ft-track]').forEach((track) => track.remove());
    subtitles.forEach((subtitleTrack) => {
      const track = document.createElement('track');
      track.kind = 'subtitles';
      track.src = subtitleTrack.url;
      track.label = subtitleTrack.label;
      track.dataset.ftTrack = '';
      video.appendChild(track);
    });
  }, [video, subtitles]);

  useEffect(() => {
    if (!video) {
      return;
    }

    const apply = () =>
      Array.from(video.textTracks).forEach((track, index) => {
        track.mode = index === subtitle ? 'showing' : 'disabled';
      });
    apply();
    video.textTracks.addEventListener('addtrack', apply);

    return () => video.textTracks.removeEventListener('addtrack', apply);
  }, [video, subtitle, subtitles]);

  useEffect(() => {
    if (video) {
      video.volume = Math.min(1, Math.max(0, volume));
    }
  }, [volume, video]);

  useEffect(() => {
    if (video) {
      applyRate(video, rate);
    }
  }, [rate, video]);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', onChange);

    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const showControls = () => {
    setControlsVisible(true);
    window.clearTimeout(idleRef.current);
    idleRef.current = window.setTimeout(() => setControlsVisible(false), idleMs);
  };

  useEffect(() => () => window.clearTimeout(idleRef.current), []);

  latestRef.current = { volume, rate, onInfo, showControls, setVolume };

  const toggle = () => {
    const video = videoRef.current;
    if (!video) {
      return;
    }

    if (video.paused) {
      video.play().catch(() => undefined);
    } else {
      video.pause();
    }
  };

  const seek = (next: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(next)) {
      return;
    }

    video.currentTime = Math.min(Math.max(0, next), video.duration || next);
  };

  const skip = (delta: number) => seek((videoRef.current?.currentTime ?? 0) + delta);

  const toggleMute = () => {
    const video = videoRef.current;
    if (video) {
      video.muted = !video.muted;
    }
  };

  const togglePictureInPicture = () => {
    const video = videoRef.current;
    if (!video) {
      return;
    }

    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => undefined);
    } else {
      video.requestPictureInPicture?.().catch(() => undefined);
    }
  };

  const cycleSubtitle = () => setSubtitle((current) => (current + 1 >= subtitles.length ? -1 : current + 1));

  useEffect(() => {
    if (!active) {
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }
      if (!rootRef.current?.isConnected || !rootRef.current.offsetParent) {
        return;
      }

      switch (e.key) {
        case ' ':
        case 'k':
          toggle();
          break;
        case 'ArrowLeft':
          skip(-5);
          break;
        case 'ArrowRight':
          skip(5);
          break;
        case 'ArrowUp':
          setVolume(Math.min(1, volume + 0.05));
          break;
        case 'ArrowDown':
          setVolume(Math.max(0, volume - 0.05));
          break;
        case 'm':
          toggleMute();
          break;
        case 'f':
          toggleFullscreen();
          break;
        case 'c':
          if (subtitles.length) {
            cycleSubtitle();
          }
          break;
        default:
          return;
      }

      e.preventDefault();
      showControls();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, volume, subtitles.length]);

  const silent = muted || volume === 0;
  const audibleVolumeIcon = volume < 0.5 ? faVolumeLow : faVolumeHigh;
  const value = dragging ?? time;
  const visible = controlsVisible || !playing;

  return (
    <div
      ref={rootRef}
      className={classNames('ft-video', !visible && 'ft-video-idle')}
      onMouseMove={showControls}
      onMouseLeave={() => playing && setControlsVisible(false)}
    >
      <div ref={hostRef} className='ft-video-host' />

      {failed && (
        <div className='ft-video-error'>
          <FontAwesomeIcon icon={faTriangleExclamation} size='2x' />
          <p>{t('video.unsupported', {})}</p>
        </div>
      )}

      {!playing && !failed && (
        <button type='button' className='ft-video-center' onClick={toggle} aria-label={t('audio.play', {})}>
          <FontAwesomeIcon icon={faPlay} />
        </button>
      )}

      <div className='ft-video-controls'>
        <div className='ft-seek'>
          <span className='ft-seek-time'>{formatTime(value)}</span>
          <Slider
            className='ft-seek-slider'
            size='sm'
            min={0}
            max={duration || 1}
            step={0.01}
            value={duration ? Math.min(value, duration) : 0}
            disabled={!duration}
            label={formatTime}
            onChange={setDragging}
            onChangeEnd={(next) => {
              seek(next);
              setDragging(null);
            }}
          />
          <span className='ft-seek-time ft-seek-time-end'>{formatTime(duration)}</span>
        </div>

        <div className='ft-controls'>
          <div className='ft-controls-side'>
            <Tooltip label={muted ? t('audio.unmute', {}) : t('audio.mute', {})}>
              <ActionIcon variant='subtle' color='gray' size='lg' onClick={toggleMute}>
                <FontAwesomeIcon icon={silent ? faVolumeXmark : audibleVolumeIcon} />
              </ActionIcon>
            </Tooltip>
            <Slider
              className='ft-volume'
              size='xs'
              min={0}
              max={1}
              step={0.01}
              value={muted ? 0 : volume}
              label={(level) => `${Math.round(level * 100)}%`}
              aria-label={t('audio.volume', {})}
              onChange={(level) => {
                if (videoRef.current?.muted) {
                  videoRef.current.muted = false;
                }
                setVolume(level);
              }}
            />
          </div>

          <div className='ft-controls-center'>
            <Tooltip label={t('audio.back', { seconds: 10 })}>
              <ActionIcon variant='subtle' color='gray' size='lg' onClick={() => skip(-10)}>
                <FontAwesomeIcon icon={faBackward} />
              </ActionIcon>
            </Tooltip>
            <ActionIcon
              variant='filled'
              size='xl'
              onClick={toggle}
              aria-label={playing ? t('audio.pause', {}) : t('audio.play', {})}
            >
              <FontAwesomeIcon icon={playing ? faPause : faPlay} />
            </ActionIcon>
            <Tooltip label={t('audio.forward', { seconds: 10 })}>
              <ActionIcon variant='subtle' color='gray' size='lg' onClick={() => skip(10)}>
                <FontAwesomeIcon icon={faForward} />
              </ActionIcon>
            </Tooltip>
          </div>

          <div className='ft-controls-side ft-controls-end'>
            <SpeedControl rate={rate} setRate={setRate} />
            {subtitles.length > 0 && (
              <Tooltip
                label={
                  subtitle === -1
                    ? t('video.subtitlesOff', {})
                    : (subtitles[subtitle]?.label ?? t('video.subtitles', {}))
                }
              >
                <ActionIcon
                  variant={subtitle === -1 ? 'subtle' : 'light'}
                  color={subtitle === -1 ? 'gray' : undefined}
                  size='lg'
                  onClick={cycleSubtitle}
                >
                  <FontAwesomeIcon icon={faClosedCaptioning} />
                </ActionIcon>
              </Tooltip>
            )}
            {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
              <Tooltip label={t('video.pictureInPicture', {})}>
                <ActionIcon variant='subtle' color='gray' size='lg' onClick={togglePictureInPicture}>
                  <FontAwesomeIcon icon={faWindowRestore} />
                </ActionIcon>
              </Tooltip>
            )}
            <Tooltip label={fullscreen ? t('video.exitFullscreen', {}) : t('video.fullscreen', {})}>
              <ActionIcon variant='subtle' color='gray' size='lg' onClick={toggleFullscreen}>
                <FontAwesomeIcon icon={fullscreen ? faCompress : faExpand} />
              </ActionIcon>
            </Tooltip>
          </div>
        </div>
      </div>
    </div>
  );
}
