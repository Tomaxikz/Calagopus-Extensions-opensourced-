import { faMusic } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import classNames from 'classnames';
import { join } from 'pathe';
import { CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { httpErrorToHuman } from '@/api/axios.ts';
import getFileContent from '@/api/server/files/getFileContent.ts';
import saveFileContent from '@/api/server/files/saveFileContent.ts';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import { useFileManagerStore } from '@/stores/fileManager.ts';
import { useServerStore } from '@/stores/server.ts';
import {
  type AudioMetadata,
  type ByteSource,
  parseAudioMetadata,
  pictureToObjectUrl,
  releaseDate,
} from '../../../shared/lib/audioMetadata.ts';
import { fileBaseName, fileExtension, titleFromFileName } from '../../../shared/lib/formats.ts';
import { isEditableTarget } from '../../../shared/lib/keyboard.ts';
import { songForSearch } from '../../../shared/lib/songTitle.ts';
import { useExtTranslations } from '../../../translations.ts';
import { findLyrics } from '../api/lrclib.ts';
import { useAudioEngine } from '../hooks/useAudioEngine.ts';
import { useAudioVisualizer } from '../hooks/useAudioVisualizer.ts';
import { lyricsToLrc, useAutoSync } from '../hooks/useAutoSync.ts';
import { useSongMap } from '../hooks/useSongMap.ts';
import { needsWordMatch, readWordMatching, saveWordMatching, useWordMatch } from '../hooks/useWordMatch.ts';
import { hasLyrics, parseLyrics } from '../lib/lrc.ts';
import { aimSeek, seekTableTrusted } from '../lib/seekTable.ts';
import Controls from './Controls.tsx';
import LyricsEditorModal from './LyricsEditorModal.tsx';
import LyricsPanel from './LyricsPanel.tsx';
import MetadataModal from './MetadataModal.tsx';

export interface AudioPlayerProps {
  src: string | null;
  source: Blob | ByteSource | null;
  directory: string;
  fileName: string;
  readOnly?: boolean;
  active?: boolean;
  keepAlive?: () => boolean;
}

export default function AudioPlayer({
  src,
  source,
  directory,
  fileName,
  readOnly,
  active = true,
  keepAlive,
}: AudioPlayerProps) {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const serverUuid = useServerStore((state) => state.server.uuid);
  const canCreate = useServerCan('files.create');
  const canUpdate = useServerCan('files.update');
  const { volume, setVolume, playbackRate, setPlaybackRate } = useFileManagerStore(
    useShallow((state) => ({
      volume: state.audioPlayerVolume,
      setVolume: state.setAudioPlayerVolume,
      playbackRate: state.audioPlayerPlaybackRate,
      setPlaybackRate: state.setAudioPlayerPlaybackRate,
    })),
  );

  const lrcName = `${fileBaseName(fileName)}.lrc`;
  const lrcPath = fileName ? join(directory, lrcName) : null;

  const serverUuidShort = useServerStore((state) => state.server.uuidShort);
  const engine = useAudioEngine(
    src,
    volume,
    playbackRate,
    {
      title: titleFromFileName(fileName).title,
      serverUuidShort,
      directory,
      file: fileName,
      action: 'ft-audio',
    },
    keepAlive,
  );

  const [metadata, setMetadata] = useState<AudioMetadata | null>(null);
  const [sidecarLyrics, setSidecarLyrics] = useState<string | null>(null);
  const [customLyrics, setCustomLyrics] = useState<string | null>(null);
  const [lyricsVisible, setLyricsVisible] = useState(true);
  const [editorOpen, setEditorOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const notesLayerRef = useRef<HTMLDivElement>(null);

  const [introRun, setIntroRun] = useState(0);
  const introduced = useRef(false);
  const wasPlaying = useRef(false);

  useEffect(() => {
    introduced.current = false;
    setIntroRun(0);
  }, [src]);

  useEffect(() => {
    if (engine.playing && !wasPlaying.current && (!introduced.current || (engine.audio?.currentTime ?? 0) < 1)) {
      introduced.current = true;
      setIntroRun((run) => run + 1);
    }

    wasPlaying.current = engine.playing;
  }, [engine.playing]);

  const coverUrl = useMemo(() => (metadata?.picture ? pictureToObjectUrl(metadata.picture) : null), [metadata]);

  useEffect(() => () => void (coverUrl && URL.revokeObjectURL(coverUrl)), [coverUrl]);

  const [onScreen, setOnScreen] = useState(true);
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting));
    observer.observe(root);

    return () => observer.disconnect();
  }, []);
  const animate = engine.playing && active && onScreen;

  useEffect(() => {
    if (!source?.size) {
      return;
    }

    let cancelled = false;
    setMetadata(null);
    parseAudioMetadata(source, fileName).then((parsed) => !cancelled && setMetadata(parsed));

    return () => {
      cancelled = true;
    };
  }, [source]);

  const [played, setPlayed] = useState(false);
  useEffect(() => {
    if (engine.playing) {
      setPlayed(true);
    }
  }, [engine.playing]);
  const songMap = useSongMap(played ? src : null, source);

  const { waveformPalette, backdrop, songTime } = useAudioVisualizer({
    audio: engine.audio,
    analyser: engine.analyser,
    playing: animate,
    artworkUrl: coverUrl,
    canvasRef,
    stageRef,
    notesLayerRef,
    songMap,
  });

  const { audio: engineAudio, timingRef, setKnownDuration } = engine;
  useEffect(() => {
    if (!engineAudio || !songMap) {
      return;
    }

    const table = songMap.seekTable;
    timingRef.current = {
      read: songTime,
      aim: (time) => (table && seekTableTrusted(table) ? aimSeek(table, time, engineAudio.duration) : time),
    };
    if (Math.abs(engineAudio.duration - songMap.duration) > 0.5) {
      setKnownDuration(songMap.duration);
    }

    return () => {
      timingRef.current = null;
    };
  }, [engineAudio, songMap, songTime, timingRef, setKnownDuration]);

  useEffect(() => {
    setSidecarLyrics(null);
    if (!lrcPath || fileExtension(fileName) === 'lrc') {
      return;
    }

    let cancelled = false;
    getFileContent(serverUuid, lrcPath)
      .then((blob) => blob.text())
      .then((text) => !cancelled && setSidecarLyrics(text))
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [serverUuid, lrcPath]);

  useEffect(() => {
    if (!engine.error) {
      return;
    }

    const message = t('audio.loadFailed', { file: fileName });
    addToast(engine.error === 'error' ? message : `${message} ${engine.error}`, 'error');
  }, [engine.error]);

  const lyricsSource = customLyrics ?? sidecarLyrics ?? metadata?.lyrics ?? null;
  const lyrics = useMemo(() => (lyricsSource ? parseLyrics(lyricsSource) : null), [lyricsSource]);
  const lyricsAvailable = hasLyrics(lyrics);
  const showLyrics = lyricsAvailable && lyricsVisible;
  const autoSync = useAutoSync(lyrics, source, src, showLyrics);
  const [wordMatching, setWordMatching] = useState(readWordMatching);
  const wordMatch = useWordMatch(lyrics, source, src, showLyrics && wordMatching);
  const shownLyrics = autoSync.lyrics ?? wordMatch.lyrics ?? lyrics;
  const [editorInitial, setEditorInitial] = useState<string | null>(null);
  const canSave = !readOnly && !!lrcPath && (sidecarLyrics !== null ? canUpdate : canCreate);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (editorOpen || infoOpen || !active || isEditableTarget(e.target)) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }
      if (!rootRef.current?.isConnected || !rootRef.current.offsetParent) {
        return;
      }

      switch (e.key) {
        case ' ':
        case 'k':
          engine.toggle();
          break;
        case 'ArrowLeft':
          engine.skip(-5);
          break;
        case 'ArrowRight':
          engine.skip(5);
          break;
        case 'ArrowUp':
          setVolume(Math.min(1, volume + 0.05));
          break;
        case 'ArrowDown':
          setVolume(Math.max(0, volume - 0.05));
          break;
        case 'm':
          engine.toggleMute();
          break;
        default:
          return;
      }

      e.preventDefault();
    };

    window.addEventListener('keydown', onKeyDown);

    return () => window.removeEventListener('keydown', onKeyDown);
  }, [engine, editorOpen, infoOpen, volume, active]);

  const [searchingLyrics, setSearchingLyrics] = useState(false);

  const searchLyricsOnline = async (): Promise<string | null> => {
    const song = songForSearch(metadata?.title, metadata?.artist || metadata?.albumArtist, titleFromFileName(fileName));
    setSearchingLyrics(true);

    try {
      const record = await findLyrics({
        title: song.title,
        artist: song.artist,
        album: metadata?.album,
        duration: engine.duration || metadata?.duration,
      });
      const text = record?.syncedLyrics?.trim() || record?.plainLyrics?.trim() || null;
      if (!text) {
        addToast(t('audio.lyricsOnlineNotFound', {}), 'warning');
      }

      return text;
    } catch {
      addToast(t('audio.lyricsOnlineFailed', {}), 'error');
      return null;
    } finally {
      setSearchingLyrics(false);
    }
  };

  const applyLyricsOnline = async () => {
    const text = await searchLyricsOnline();
    if (!text) {
      return;
    }

    setCustomLyrics(text);
    setLyricsVisible(true);
    addToast(t('audio.lyricsOnlineFound', {}), 'success');
  };

  const saveLyrics = async (text: string) => {
    if (!lrcPath) {
      return;
    }

    try {
      await saveFileContent(serverUuid, lrcPath, text);
      setSidecarLyrics(text);
      setCustomLyrics(null);
      setLyricsVisible(true);
      addToast(t('audio.lyricsEditor.saved', { file: lrcName }), 'success');
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
      throw error;
    }
  };

  const fallback = titleFromFileName(fileName);
  const title = metadata?.title || fallback.title;
  const artist = metadata?.artist || metadata?.albumArtist || fallback.artist;
  const released = metadata ? releaseDate(metadata) : null;

  const style = {
    '--ft-accent': waveformPalette?.default ?? 'var(--mantine-primary-color-filled)',
  } as CSSProperties;

  return (
    <div
      ref={rootRef}
      className={classNames('ft-audio', engine.playing && 'ft-audio-playing', showLyrics && 'ft-audio-with-lyrics')}
      style={style}
    >
      {backdrop ? (
        <div className='ft-audio-backdrop' style={{ backgroundImage: `url(${backdrop})` }} />
      ) : (
        <div className='ft-audio-backdrop ft-audio-backdrop-empty' />
      )}

      <div className='ft-audio-main'>
        <canvas ref={canvasRef} className='ft-audio-visualizer' />
        {introRun > 0 && (
          <div key={introRun} className='ft-audio-intro' onAnimationEnd={() => setIntroRun(0)}>
            <p className='ft-audio-intro-title'>{title}</p>
            {artist && <p className='ft-audio-intro-detail'>{artist}</p>}
            {released && <p className='ft-audio-intro-detail'>{released}</p>}
          </div>
        )}
        <div className='ft-audio-stage'>
          <div ref={stageRef} className='ft-audio-now'>
            <div ref={notesLayerRef} className='ft-beat-notes' />
            <div className='ft-audio-art'>
              <div className='ft-audio-disc' />
              {coverUrl ? (
                <img className='ft-audio-cover' src={coverUrl} alt='' />
              ) : (
                <div className='ft-audio-cover ft-audio-cover-empty'>
                  <FontAwesomeIcon icon={faMusic} size='2x' />
                </div>
              )}
            </div>
            <div className='ft-audio-text'>
              <p className='ft-audio-title' title={title}>
                {title}
              </p>
            </div>
          </div>

          {showLyrics && shownLyrics && (
            <LyricsPanel
              lyrics={shownLyrics}
              estimated={!!autoSync.lyrics}
              onFindOnline={applyLyricsOnline}
              findingOnline={searchingLyrics}
              estimating={autoSync.status === 'working'}
              matchingWords={wordMatch.status === 'working'}
              wordsMatched={needsWordMatch(lyrics) ? wordMatching : null}
              onMatchWords={() => {
                saveWordMatching(!wordMatching);
                setWordMatching(!wordMatching);
              }}
              onSaveTimings={
                autoSync.lyrics
                  ? () => {
                      setEditorInitial(lyricsToLrc(autoSync.lyrics!));
                      setEditorOpen(true);
                    }
                  : null
              }
              audio={engine.audio}
              playing={animate}
              songTime={songTime}
              onSeek={engine.seek}
              onEdit={() => {
                setEditorInitial(null);
                setEditorOpen(true);
              }}
              onClose={() => setLyricsVisible(false)}
            />
          )}
        </div>
      </div>

      <Controls
        animate={animate}
        engine={engine}
        volume={volume}
        setVolume={setVolume}
        playbackRate={playbackRate}
        setPlaybackRate={setPlaybackRate}
        hasLyrics={lyricsAvailable}
        lyricsVisible={showLyrics}
        onLyrics={() => (lyricsAvailable ? setLyricsVisible(!showLyrics) : setEditorOpen(true))}
        onInfo={() => setInfoOpen(true)}
      />

      <LyricsEditorModal
        opened={editorOpen}
        onClose={() => setEditorOpen(false)}
        initial={editorInitial ?? lyricsSource ?? ''}
        engine={engine}
        songTime={songTime}
        saveFileName={canSave ? lrcName : null}
        onApply={(text) => {
          setCustomLyrics(text);
          setLyricsVisible(true);
        }}
        onSave={saveLyrics}
        onSearchOnline={searchLyricsOnline}
        searchingOnline={searchingLyrics}
      />

      <MetadataModal
        opened={infoOpen}
        onClose={() => setInfoOpen(false)}
        metadata={metadata}
        coverUrl={coverUrl}
        fileName={fileName}
        size={source?.size ?? 0}
        duration={engine.duration}
        sampleRate={null}
        channels={null}
      />
    </div>
  );
}
