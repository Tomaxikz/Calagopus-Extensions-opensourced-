import { faDownload } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import Button from '@/elements/buttons/Button.tsx';
import { Modal } from '@/elements/modals/Modal.tsx';
import Text from '@/elements/typography/Text.tsx';
import type { AudioMetadata } from '../../../shared/lib/audioMetadata.ts';
import { fileBaseName, formatBytes, formatTime } from '../../../shared/lib/formats.ts';
import { useExtTranslations } from '../../../translations.ts';

interface MetadataModalProps {
  opened: boolean;
  onClose: () => void;
  metadata: AudioMetadata | null;
  coverUrl: string | null;
  fileName: string;
  size: number;
  duration: number;
  sampleRate: number | null;
  channels: number | null;
}

const tagFields = [
  'title',
  'artist',
  'album',
  'albumArtist',
  'year',
  'genre',
  'track',
  'disc',
  'composer',
  'comment',
] as const;

export default function MetadataModal({
  opened,
  onClose,
  metadata,
  coverUrl,
  fileName,
  size,
  duration,
  sampleRate,
  channels,
}: MetadataModalProps) {
  const { t } = useExtTranslations();

  const tags = tagFields
    .map((field) => [t(`audio.metadata.fields.${field}`, {}), metadata?.[field] ?? null] as const)
    .filter(([, value]) => value);

  const rate = metadata?.sampleRate ?? sampleRate;
  const channelCount = metadata?.channels ?? channels;
  const length = duration || metadata?.duration || 0;
  const bitrate = metadata?.bitrate ?? (length ? (size * 8) / length : null);

  const technical = [
    [t('audio.metadata.fields.format', {}), metadata?.format],
    [t('audio.metadata.fields.codec', {}), metadata?.codec],
    [t('audio.metadata.fields.duration', {}), length ? formatTime(length) : null],
    [t('audio.metadata.fields.sampleRate', {}), rate ? `${(rate / 1000).toFixed(1)} kHz` : null],
    [
      t('audio.metadata.fields.channels', {}),
      channelCount
        ? channelCount === 1
          ? t('audio.metadata.mono', {})
          : channelCount === 2
            ? t('audio.metadata.stereo', {})
            : String(channelCount)
        : null,
    ],
    [t('audio.metadata.fields.bitsPerSample', {}), metadata?.bitsPerSample ? `${metadata.bitsPerSample}-bit` : null],
    [t('audio.metadata.fields.bitrate', {}), bitrate ? `${Math.round(bitrate / 1000)} kbps` : null],
    [t('audio.metadata.fields.size', {}), formatBytes(size)],
  ].filter(([, value]) => value) as [string, string][];

  const coverExtension = metadata?.picture?.mime.split('/')[1]?.replace('jpeg', 'jpg') ?? 'jpg';

  return (
    <Modal opened={opened} onClose={onClose} title={t('audio.metadata.title', {})} size='lg'>
      <div className='ft-meta'>
        {coverUrl && (
          <div className='ft-meta-cover'>
            <img src={coverUrl} alt='' />
            <Button
              onClick={() => {
                const link = document.createElement('a');
                link.href = coverUrl;
                link.download = `${fileBaseName(fileName)}.${coverExtension}`;
                link.click();
              }}
              variant='default'
              size='xs'
              leftSection={<FontAwesomeIcon icon={faDownload} />}
            >
              {t('audio.metadata.downloadCover', {})}
            </Button>
          </div>
        )}
        <div className='ft-meta-tables'>
          <Text fw={600} mb={4}>
            {t('audio.metadata.tags', {})}
          </Text>
          {tags.length ? (
            <dl className='ft-meta-list'>
              {tags.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <Text size='sm' c='dimmed'>
              {t('audio.metadata.none', {})}
            </Text>
          )}
          <Text fw={600} mt='md' mb={4}>
            {t('audio.metadata.technical', {})}
          </Text>
          <dl className='ft-meta-list'>
            {technical.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </Modal>
  );
}
