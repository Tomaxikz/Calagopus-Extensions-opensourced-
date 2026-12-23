import {
  faAlignCenter,
  faArrowsRotate,
  faCloudArrowDown,
  faFloppyDisk,
  faListUl,
  faMicrophoneLines,
  faPen,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import classNames from 'classnames';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import { useExtTranslations } from '../../../translations.ts';
import type { Lyrics } from '../lib/lrc.ts';
import {
  BREAK_DOTS,
  buildRows,
  type LyricPosition,
  type LyricRow,
  lyricPosition,
  NO_POSITION,
  samePosition,
} from '../lib/lyricRows.ts';
import LyricsShowcase from './LyricsShowcase.tsx';

interface LyricsPanelProps {
  lyrics: Lyrics;
  audio: HTMLAudioElement | null;
  playing: boolean;
  songTime: () => number;
  onSeek: (time: number) => void;
  onEdit: (() => void) | null;
  onClose: () => void;
  estimated?: boolean;
  estimating?: boolean;
  matchingWords?: boolean;
  wordsMatched?: boolean | null;
  onMatchWords?: () => void;
  onSaveTimings?: (() => void) | null;
  onFindOnline?: () => void;
  findingOnline?: boolean;
}

const followPauseMs = 4000;

type LyricsView = 'list' | 'line';
const VIEW_KEY = 'dev.tomaxikz.filetools:lyrics-view';

const readView = (): LyricsView => {
  try {
    return localStorage.getItem(VIEW_KEY) === 'line' ? 'line' : 'list';
  } catch {
    return 'list';
  }
};

type RowState = 'plain' | 'active' | 'next' | 'upcoming' | 'past';

function useLyricPosition(audio: HTMLAudioElement | null, playing: boolean, rows: LyricRow[], songTime: () => number) {
  const [position, setPosition] = useState<LyricPosition>(NO_POSITION);

  useEffect(() => {
    if (!audio) {
      setPosition(NO_POSITION);
      return;
    }

    let last: LyricPosition | null = null;
    const update = () => {
      const next = lyricPosition(rows, songTime());
      if (last && samePosition(last, next)) {
        return;
      }

      last = next;
      setPosition(next);
    };
    update();
    audio.addEventListener('timeupdate', update);
    audio.addEventListener('seeked', update);
    audio.addEventListener('seeking', update);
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
      audio.removeEventListener('seeked', update);
      audio.removeEventListener('seeking', update);
    };
  }, [audio, playing, rows, songTime]);

  return position;
}

const LyricRowView = memo(function LyricRowView({
  row,
  index,
  state,
  sung,
  dots,
  onSeek,
}: {
  row: LyricRow;
  index: number;
  state: RowState;
  sung: number;
  dots: number;
  onSeek: (time: number) => void;
}) {
  if (row.kind === 'section') {
    return (
      <p data-row={index} className='ft-lyrics-section'>
        {row.label}
      </p>
    );
  }
  if (row.kind === 'break') {
    return (
      <div data-row={index} className={classNames('ft-lyrics-row', 'ft-lyrics-break', `ft-lyrics-${state}`)}>
        {BREAK_DOTS.map((at, dotIndex) => (
          <span key={at} className={classNames('ft-lyrics-dot', dotIndex < dots && 'ft-lyrics-dot-lit')} />
        ))}
      </div>
    );
  }

  const seekable = row.start !== null;
  return (
    <p
      data-row={index}
      className={classNames('ft-lyrics-row', `ft-lyrics-${state}`, seekable && 'ft-lyrics-seekable')}
      onClick={seekable ? () => onSeek(row.start!) : undefined}
    >
      {row.words.length
        ? row.words.map((word, wordIndex) => (
            <span
              key={wordIndex}
              className={classNames(
                'ft-lyrics-word',
                word.backing && 'ft-lyrics-backing',
                wordIndex < sung && 'ft-lyrics-sung',
              )}
            >
              {word.text}
            </span>
          ))
        : '\u00a0'}
    </p>
  );
});

export default function LyricsPanel({
  lyrics,
  audio,
  playing,
  songTime,
  onSeek,
  onEdit,
  onClose,
  estimated = false,
  estimating = false,
  matchingWords = false,
  wordsMatched = null,
  onMatchWords,
  onSaveTimings,
  onFindOnline,
  findingOnline = false,
}: LyricsPanelProps) {
  const { t } = useExtTranslations();
  const rows = useMemo(() => buildRows(lyrics, { breaks: !estimated }), [lyrics, estimated]);
  const position = useLyricPosition(audio, playing, rows, songTime);
  const active = position.active;
  const nextRow = rows.findIndex((row, index) => index > active && row.kind !== 'section');
  const scrollRef = useRef<HTMLDivElement>(null);
  const programmaticRef = useRef(false);
  const pauseTimerRef = useRef(0);
  const [following, setFollowing] = useState(true);
  const [view, setViewState] = useState<LyricsView>(readView);
  const oneLine = lyrics.synced && view === 'line';

  const setView = (next: LyricsView) => {
    setViewState(next);

    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      void 0;
    }
  };

  const scrollToLine = (index: number, behavior: ScrollBehavior) => {
    const container = scrollRef.current;
    const line = container?.querySelector<HTMLElement>(`[data-row='${index}']`);
    if (!container || !line) {
      return;
    }

    programmaticRef.current = true;
    container.scrollTo({ top: line.offsetTop - container.clientHeight * 0.33, behavior });
    window.setTimeout(() => {
      programmaticRef.current = false;
    }, 600);
  };

  const placedRef = useRef(false);
  useEffect(() => {
    if (!lyrics.synced || !following || active < 0) {
      return;
    }

    scrollToLine(active, placedRef.current ? 'smooth' : 'instant');
    placedRef.current = true;
  }, [active, following, rows]);

  useEffect(() => () => window.clearTimeout(pauseTimerRef.current), []);

  const pauseFollowing = () => {
    if (!lyrics.synced || programmaticRef.current) {
      return;
    }

    setFollowing(false);
    window.clearTimeout(pauseTimerRef.current);
    pauseTimerRef.current = window.setTimeout(() => setFollowing(true), followPauseMs);
  };

  const resumeFollowing = () => {
    window.clearTimeout(pauseTimerRef.current);
    setFollowing(true);
    if (active >= 0) {
      scrollToLine(active, 'smooth');
    }
  };

  return (
    <div className={classNames('ft-lyrics', lyrics.synced ? 'ft-lyrics-synced' : 'ft-lyrics-plain')}>
      <div className='ft-lyrics-actions'>
        {estimating ? (
          <span className='ft-lyrics-note'>{t('audio.lyricsEstimating', {})}</span>
        ) : matchingWords ? (
          <span className='ft-lyrics-note'>{t('audio.lyricsMatching', {})}</span>
        ) : estimated ? (
          <span className='ft-lyrics-note'>{t('audio.lyricsEstimated', {})}</span>
        ) : (
          !lyrics.synced && <span className='ft-lyrics-note'>{t('audio.lyricsNotSynced', {})}</span>
        )}
        {(!lyrics.synced || estimated) && onFindOnline && (
          <Tooltip label={t('audio.lyricsFindOnline', {})}>
            <ActionIcon variant='subtle' color='gray' loading={findingOnline} onClick={onFindOnline}>
              <FontAwesomeIcon icon={faCloudArrowDown} />
            </ActionIcon>
          </Tooltip>
        )}
        {estimated && onSaveTimings && (
          <Tooltip label={t('audio.lyricsSaveTimings', {})}>
            <ActionIcon variant='subtle' color='gray' onClick={onSaveTimings}>
              <FontAwesomeIcon icon={faFloppyDisk} />
            </ActionIcon>
          </Tooltip>
        )}
        {wordsMatched !== null && onMatchWords && (
          <Tooltip label={wordsMatched ? t('audio.lyricsSpreadWords', {}) : t('audio.lyricsMatchWords', {})}>
            <ActionIcon
              variant='subtle'
              color={wordsMatched ? undefined : 'gray'}
              aria-pressed={wordsMatched}
              onClick={onMatchWords}
            >
              <FontAwesomeIcon icon={faMicrophoneLines} />
            </ActionIcon>
          </Tooltip>
        )}
        {lyrics.synced && (
          <Tooltip label={oneLine ? t('audio.lyricsAsList', {}) : t('audio.lyricsOneLine', {})}>
            <ActionIcon variant='subtle' color='gray' onClick={() => setView(oneLine ? 'list' : 'line')}>
              <FontAwesomeIcon icon={oneLine ? faListUl : faAlignCenter} />
            </ActionIcon>
          </Tooltip>
        )}
        {onEdit && (
          <Tooltip label={t('audio.editLyrics', {})}>
            <ActionIcon variant='subtle' color='gray' onClick={onEdit}>
              <FontAwesomeIcon icon={faPen} />
            </ActionIcon>
          </Tooltip>
        )}
        <Tooltip label={t('audio.hideLyrics', {})}>
          <ActionIcon variant='subtle' color='gray' onClick={onClose}>
            <FontAwesomeIcon icon={faXmark} />
          </ActionIcon>
        </Tooltip>
      </div>

      {oneLine ? (
        <LyricsShowcase rows={rows} position={position} />
      ) : (
        <div ref={scrollRef} className='ft-lyrics-scroll' onWheel={pauseFollowing} onTouchMove={pauseFollowing}>
          {rows.map((row, index) => {
            const state: RowState = !lyrics.synced
              ? 'plain'
              : index === active
                ? 'active'
                : index < active
                  ? 'past'
                  : index === nextRow
                    ? 'next'
                    : 'upcoming';
            return (
              <LyricRowView
                key={index}
                row={row}
                index={index}
                state={state}
                sung={state === 'active' ? position.sung : 0}
                dots={state === 'active' ? position.dots : 0}
                onSeek={onSeek}
              />
            );
          })}
        </div>
      )}

      {lyrics.synced && !following && !oneLine && (
        <Button
          className='ft-lyrics-resync'
          size='compact-sm'
          variant='default'
          leftSection={<FontAwesomeIcon icon={faArrowsRotate} />}
          onClick={resumeFollowing}
        >
          {t('audio.lyricsSync', {})}
        </Button>
      )}
    </div>
  );
}
