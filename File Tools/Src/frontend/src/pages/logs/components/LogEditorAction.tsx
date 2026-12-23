import type { FileEditorBlobContentProps } from 'shared/src/registries/pages/server/files';
import LogViewer from './LogViewer.tsx';

export default function LogEditorAction({ content, context }: FileEditorBlobContentProps) {
  if (!context) {
    return null;
  }

  return (
    <div className='ft-doc-host'>
      <LogViewer path={context.path} directory={context.directory} file={context.file} initial={content} />
    </div>
  );
}
