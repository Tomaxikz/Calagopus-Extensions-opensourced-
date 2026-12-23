import { faArrowUpRightFromSquare, faFilm, faMusic, faPause, faPlay, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { createSearchParams, useNavigate } from 'react-router';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Card from '@/elements/data-display/Card.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useExtTranslations } from '../../../translations.ts';
import { backgroundMedia, disposeMedia, type MediaEntry, useMediaRegistryStore } from '../lib/mediaRegistry.ts';

function BackgroundMediaItem({ entry }: { entry: MediaEntry }) {
  const { t } = useExtTranslations();
  const navigate = useNavigate();
  const paused = entry.element.paused;
  const info = entry.info;

  return (
    <Card className='ft-mini-player' padding='xs' radius='md' withBorder>
      <FontAwesomeIcon icon={entry.kind === 'video' ? faFilm : faMusic} className='ft-mini-player-icon' />
      <div className='ft-mini-player-text'>
        <Text size='xs' c='dimmed'>
          {paused ? t('media.paused', {}) : t('media.playingInBackground', {})}
        </Text>
        <Text size='sm' truncate='end' title={info?.title}>
          {info?.title ?? entry.key}
        </Text>
      </div>
      <Tooltip label={paused ? t('audio.play', {}) : t('audio.pause', {})}>
        <ActionIcon
          variant='subtle'
          color='gray'
          onClick={() => (paused ? entry.element.play().catch(() => undefined) : entry.element.pause())}
        >
          <FontAwesomeIcon icon={paused ? faPlay : faPause} />
        </ActionIcon>
      </Tooltip>
      {info && (
        <Tooltip label={t('media.open', {})}>
          <ActionIcon
            variant='subtle'
            color='gray'
            onClick={() =>
              navigate(
                `/server/${info.serverUuidShort}/files/${info.action}?${createSearchParams({
                  directory: info.directory,
                  file: info.file,
                })}`,
              )
            }
          >
            <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
          </ActionIcon>
        </Tooltip>
      )}
      <Tooltip label={t('media.stop', {})}>
        <ActionIcon variant='subtle' color='gray' onClick={() => disposeMedia(entry)}>
          <FontAwesomeIcon icon={faXmark} />
        </ActionIcon>
      </Tooltip>
    </Card>
  );
}

export default function BackgroundMediaPlayer() {
  useMediaRegistryStore((state) => state.version);
  const entries = backgroundMedia();
  if (!entries.length) {
    return null;
  }

  return (
    <div className='ft-mini-players'>
      {entries.map((entry) => (
        <BackgroundMediaItem key={entry.key} entry={entry} />
      ))}
    </div>
  );
}
