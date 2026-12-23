import {
  faBackward,
  faCircleInfo,
  faClosedCaptioning,
  faForward,
  faGaugeHigh,
  faPause,
  faPlay,
  faRepeat,
  faVolumeHigh,
  faVolumeLow,
  faVolumeXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Slider } from '@mantine/core';
import classNames from 'classnames';
import { useEffect, useRef, useState } from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Popover from '@/elements/overlays/Popover.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { formatTime } from '../../../shared/lib/formats.ts';
import { useExtTranslations } from '../../../translations.ts';
import { type AudioEngine, useAudioTime } from '../hooks/useAudioEngine.ts';
import MotionSettings from './MotionSettings.tsx';

const skipSeconds = 10;
const speedPresets = [0.5, 0.75, 1, 1.25, 1.5, 2];

interface ControlsProps {
  engine: AudioEngine;
  animate: boolean;
  volume: number;
  setVolume: (volume: number) => void;
  playbackRate: number;
  setPlaybackRate: (rate: number) => void;
  hasLyrics: boolean;
  lyricsVisible: boolean;
  onLyrics: () => void;
  onInfo: () => void;
}

const seekPrecision = (duration: number, width: number) =>
  Math.min(0.5, Math.max(0.05, duration / Math.min(1500, Math.max(200, width))));

function SeekBar({ engine, animate }: { engine: AudioEngine; animate: boolean }) {
  const barRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1500);
  useEffect(() => {
    const bar = barRef.current;
    if (!bar || typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width / 50) * 50));
    observer.observe(bar);

    return () => observer.disconnect();
  }, []);
  const time = useAudioTime(engine.audio, animate, seekPrecision(engine.duration, width), engine.timingRef);
  const [dragging, setDragging] = useState<number | null>(null);
  const max = engine.duration;
  const value = dragging ?? Math.min(time, max || time);

  return (
    <div ref={barRef} className='ft-seek'>
      <span className='ft-seek-time'>{formatTime(value)}</span>
      <Slider
        className='ft-seek-slider'
        size='sm'
        min={0}
        max={max || 1}
        step={0.01}
        value={max ? value : 0}
        disabled={!max}
        label={formatTime}
        onChange={setDragging}
        onChangeEnd={(next) => {
          engine.seek(next);
          setDragging(null);
        }}
      />
      <span className='ft-seek-time ft-seek-time-end'>{formatTime(max)}</span>
    </div>
  );
}

export function SpeedControl({ rate, setRate }: { rate: number; setRate: (rate: number) => void }) {
  const { t } = useExtTranslations();
  const label = `${Math.round(rate * 100) / 100}×`;

  return (
    <Popover position='top' withArrow shadow='md' width={240}>
      <Popover.Target>
        <Button
          variant={rate === 1 ? 'subtle' : 'light'}
          color={rate === 1 ? 'gray' : undefined}
          size='compact-md'
          leftSection={<FontAwesomeIcon icon={faGaugeHigh} />}
          className='ft-speed-button'
        >
          {label}
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <Text size='xs' c='dimmed' mb={6}>
          {t('audio.speed', {})} · {Math.round(rate * 100)}%
        </Text>
        <Slider
          size='sm'
          min={0.5}
          max={2}
          step={0.05}
          value={rate}
          label={(value) => `${Math.round(value * 100)}%`}
          onChange={setRate}
        />
        <div className='ft-speed-presets'>
          {speedPresets.map((preset) => (
            <Button
              key={preset}
              size='compact-xs'
              variant={preset === rate ? 'filled' : 'default'}
              onClick={() => setRate(preset)}
            >
              {preset}×
            </Button>
          ))}
        </div>
      </Popover.Dropdown>
    </Popover>
  );
}

export default function Controls({
  engine,
  animate,
  volume,
  setVolume,
  playbackRate,
  setPlaybackRate,
  hasLyrics,
  lyricsVisible,
  onLyrics,
  onInfo,
}: ControlsProps) {
  const { t } = useExtTranslations();
  const silent = engine.muted || volume === 0;

  return (
    <div className='ft-audio-dock'>
      <SeekBar engine={engine} animate={animate} />

      <div className='ft-controls'>
        <div className='ft-controls-side'>
          <Tooltip label={engine.muted ? t('audio.unmute', {}) : t('audio.mute', {})}>
            <ActionIcon variant='subtle' color='gray' size='lg' onClick={engine.toggleMute}>
              <FontAwesomeIcon icon={silent ? faVolumeXmark : volume < 0.5 ? faVolumeLow : faVolumeHigh} />
            </ActionIcon>
          </Tooltip>
          <Slider
            className='ft-volume'
            size='xs'
            min={0}
            max={1}
            step={0.01}
            value={engine.muted ? 0 : volume}
            label={(value) => `${Math.round(value * 100)}%`}
            aria-label={t('audio.volume', {})}
            onChange={(value) => {
              if (engine.muted && engine.audio) {
                engine.audio.muted = false;
              }
              setVolume(value);
            }}
          />
        </div>

        <div className='ft-controls-center'>
          <Tooltip label={t('audio.back', { seconds: skipSeconds })}>
            <ActionIcon variant='subtle' color='gray' size='lg' onClick={() => engine.skip(-skipSeconds)}>
              <FontAwesomeIcon icon={faBackward} />
            </ActionIcon>
          </Tooltip>
          <ActionIcon
            variant='filled'
            size='xl'
            onClick={engine.toggle}
            aria-label={engine.playing ? t('audio.pause', {}) : t('audio.play', {})}
          >
            <FontAwesomeIcon icon={engine.playing ? faPause : faPlay} />
          </ActionIcon>
          <Tooltip label={t('audio.forward', { seconds: skipSeconds })}>
            <ActionIcon variant='subtle' color='gray' size='lg' onClick={() => engine.skip(skipSeconds)}>
              <FontAwesomeIcon icon={faForward} />
            </ActionIcon>
          </Tooltip>
        </div>

        <div className='ft-controls-side ft-controls-end'>
          <MotionSettings />
          <SpeedControl rate={playbackRate} setRate={setPlaybackRate} />
          <Tooltip label={t('audio.loop', {})}>
            <ActionIcon
              variant={engine.loop ? 'light' : 'subtle'}
              color={engine.loop ? undefined : 'gray'}
              size='lg'
              onClick={() => engine.setLoop(!engine.loop)}
            >
              <FontAwesomeIcon icon={faRepeat} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t('audio.info', {})}>
            <ActionIcon variant='subtle' color='gray' size='lg' onClick={onInfo}>
              <FontAwesomeIcon icon={faCircleInfo} />
            </ActionIcon>
          </Tooltip>
          <Tooltip
            label={
              hasLyrics ? (lyricsVisible ? t('audio.hideLyrics', {}) : t('audio.lyrics', {})) : t('audio.addLyrics', {})
            }
          >
            <ActionIcon
              variant={lyricsVisible && hasLyrics ? 'light' : 'subtle'}
              color={lyricsVisible && hasLyrics ? undefined : 'gray'}
              size='lg'
              className={classNames(!hasLyrics && 'ft-lyrics-add')}
              onClick={onLyrics}
            >
              <FontAwesomeIcon icon={faClosedCaptioning} />
            </ActionIcon>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}
