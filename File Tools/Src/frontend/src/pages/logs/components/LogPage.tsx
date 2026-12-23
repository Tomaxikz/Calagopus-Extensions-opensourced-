import { join } from 'pathe';
import { useSearchParams } from 'react-router';
import { FileManagerProvider } from '@/providers/FileManagerProvider.tsx';
import { useServerStore } from '@/stores/server.ts';
import FilePageLayout from '../../../shared/components/FilePageLayout.tsx';
import { useExtTranslations } from '../../../translations.ts';
import LogViewer from './LogViewer.tsx';

function LogPageContent({ directory, file, line }: { directory: string; file: string; line?: number }) {
  const { t } = useExtTranslations();
  const path = join(directory, file);
  const title = t('logs.title', { file });

  return (
    <FilePageLayout title={title} directory={directory} path={path}>
      <div className='ft-log-page'>
        <LogViewer path={path} directory={directory} file={file} initialLine={line} />
      </div>
    </FilePageLayout>
  );
}

export default function LogPage() {
  const [searchParams] = useSearchParams();
  const serverUuid = useServerStore((state) => state.server.uuid);
  const directory = searchParams.get('directory') || '/';
  const file = searchParams.get('file') || '';
  const line = Number(searchParams.get('line')) || undefined;

  return (
    <FileManagerProvider key={JSON.stringify([serverUuid, directory, file])}>
      <LogPageContent directory={directory} file={file} line={line} />
    </FileManagerProvider>
  );
}
