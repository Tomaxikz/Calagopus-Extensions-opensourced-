import { join } from 'pathe';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { httpErrorToHuman } from '@/api/axios.ts';
import { FileManagerProvider } from '@/providers/FileManagerProvider.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import { useServerStore } from '@/stores/server.ts';
import type { ByteSource } from '../../../shared/lib/audioMetadata.ts';
import { openRemoteSource, streamUrl } from '../../../shared/api/stream.ts';
import FilePageLayout from '../../../shared/components/FilePageLayout.tsx';
import { useExtTranslations } from '../../../translations.ts';
import AudioPlayer from './AudioPlayer.tsx';

function AudioPageContent({ directory, file }: { directory: string; file: string }) {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const serverUuid = useServerStore((state) => state.server.uuid);
  const [source, setSource] = useState<ByteSource | null>(null);

  const path = join(directory, file);
  const url = streamUrl(serverUuid, path);
  const title = t('audio.title', { file });

  useEffect(() => {
    const controller = new AbortController();
    setSource(null);
    openRemoteSource(url, controller.signal)
      .then(setSource)
      .catch((error) => {
        if (!controller.signal.aborted) {
          addToast(httpErrorToHuman(error), 'error');
        }
      });

    return () => controller.abort();
  }, [url]);

  return (
    <FilePageLayout title={title} directory={directory} path={path}>
      <div className='ft-audio-page'>
        <AudioPlayer src={url} source={source} directory={directory} fileName={file} />
      </div>
    </FilePageLayout>
  );
}

export default function AudioPage() {
  const [searchParams] = useSearchParams();
  const serverUuid = useServerStore((state) => state.server.uuid);
  const directory = searchParams.get('directory') || '/';
  const file = searchParams.get('file') || '';

  return (
    <FileManagerProvider key={JSON.stringify([serverUuid, directory, file])}>
      <AudioPageContent directory={directory} file={file} />
    </FileManagerProvider>
  );
}
