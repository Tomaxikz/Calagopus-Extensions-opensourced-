import { faClosedCaptioning, faDownload } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { join } from 'pathe';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import Button from '@/elements/buttons/Button.tsx';
import { FileManagerProvider } from '@/providers/FileManagerProvider.tsx';
import { useServerStore } from '@/stores/server.ts';
import { streamUrl } from '../../../shared/api/stream.ts';
import FilePageLayout from '../../../shared/components/FilePageLayout.tsx';
import { formatTime } from '../../../shared/lib/formats.ts';
import { useExtTranslations } from '../../../translations.ts';
import { useSidecarSubtitles } from '../hooks/useSidecarSubtitles.ts';
import VideoPlayer from './VideoPlayer.tsx';

export function downloadStream(url: string, file: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = file;
  link.click();
}

function VideoPageContent({ directory, file }: { directory: string; file: string }) {
  const { t } = useExtTranslations();
  const serverUuid = useServerStore((state) => state.server.uuid);
  const serverUuidShort = useServerStore((state) => state.server.uuidShort);
  const [info, setInfo] = useState<{ width: number; height: number; duration: number } | null>(null);

  const path = join(directory, file);
  const url = streamUrl(serverUuid, path);
  const subtitles = useSidecarSubtitles(serverUuid, directory, file);
  const title = t('video.title', { file });

  const details = [
    info?.width ? `${info.width}×${info.height}` : null,
    info && Number.isFinite(info.duration) ? formatTime(info.duration) : null,
    subtitles.length ? t('video.subtitlesFound', { count: subtitles.length }) : null,
  ].filter(Boolean);

  return (
    <FilePageLayout
      title={title}
      directory={directory}
      path={path}
      action={
        <Button
          variant='default'
          leftSection={<FontAwesomeIcon icon={faDownload} />}
          onClick={() => downloadStream(url, file)}
        >
          {t('video.download', {})}
        </Button>
      }
    >
      <div className='ft-video-page'>
        <VideoPlayer
          src={url}
          subtitles={subtitles}
          onInfo={setInfo}
          info={{ title: file, serverUuidShort, directory, file, action: 'ft-video' }}
        />
        {details.length > 0 && (
          <p className='ft-video-details'>
            {subtitles.length > 0 && <FontAwesomeIcon icon={faClosedCaptioning} />}
            {details.join(' · ')}
          </p>
        )}
      </div>
    </FilePageLayout>
  );
}

export default function VideoPage() {
  const [searchParams] = useSearchParams();
  const serverUuid = useServerStore((state) => state.server.uuid);
  const directory = searchParams.get('directory') || '/';
  const file = searchParams.get('file') || '';

  return (
    <FileManagerProvider key={JSON.stringify([serverUuid, directory, file])}>
      <VideoPageContent directory={directory} file={file} />
    </FileManagerProvider>
  );
}
