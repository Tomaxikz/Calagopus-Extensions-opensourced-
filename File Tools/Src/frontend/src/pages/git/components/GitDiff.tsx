import { useEffect, useRef } from 'react';
import { MonacoDiffEditor } from '@/elements/editors/MonacoEditor.tsx';
import { PierreDiffEditor } from '@/elements/editors/PierreEditor.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useFileManager } from '@/providers/FileManagerProvider.tsx';
import type { GitDiff } from '../api/api.ts';
import { useExtTranslations } from '../../../translations.ts';

interface Props {
  file: string | null;
  diff: GitDiff | null;
  loading: boolean;
  directoryEntry: boolean;
}

type DiffModel = { dispose: () => void };

export default function GitDiffView({ file, diff, loading, directoryEntry }: Props) {
  const { t } = useExtTranslations();
  const engine = useFileManager((state) => state.editorEngine);
  const wordWrap = useFileManager((state) => state.editorLineOverflow);
  const models = useRef<DiffModel[]>([]);

  useEffect(
    () => () => {
      models.current.forEach((model) => model.dispose());
      models.current = [];
    },
    [],
  );

  if (!file) {
    return <div className='ft-git-diff-empty'>{t('git.diff.select', {})}</div>;
  }
  if (directoryEntry) {
    return <div className='ft-git-diff-empty'>{t('git.diff.folder', {})}</div>;
  }
  if (loading || !diff) {
    return (
      <div className='ft-git-diff-empty'>
        <Spinner />
      </div>
    );
  }
  if (diff.binary) {
    return <div className='ft-git-diff-empty'>{t('git.diff.binary', {})}</div>;
  }
  if (diff.too_large) {
    return <div className='ft-git-diff-empty'>{t('git.diff.tooLarge', {})}</div>;
  }
  if (diff.original === diff.modified) {
    return (
      <div className='ft-git-diff-empty'>
        <Text size='sm' c='dimmed'>
          {t('git.diff.same', {})}
        </Text>
      </div>
    );
  }

  return (
    <div className='ft-git-diff'>
      {engine === 'pierre' ? (
        <PierreDiffEditor
          height='100%'
          width='100%'
          originalPath={`${file} (HEAD)`}
          originalValue={diff.original}
          modifiedPath={`${file} (working tree)`}
          modifiedValue={diff.modified}
          readOnly
          wordWrap={wordWrap}
        />
      ) : (
        <MonacoDiffEditor
          key={`${file}:${diff.original.length}:${diff.modified.length}`}
          height='100%'
          width='100%'
          options={{
            readOnly: true,
            minimap: { enabled: false },
            codeLens: false,
            scrollBeyondLastLine: false,
            originalEditable: false,
            renderSideBySide: false,
            automaticLayout: true,
          }}
          onMount={(editor, monaco) => {
            models.current.forEach((model) => model.dispose());
            const stamp = Date.now().toString(36);
            const original = monaco.editor.createModel(
              diff.original,
              undefined,
              monaco.Uri.parse(`inmemory://ft-git/${stamp}/original/${file}`),
            );

            const modified = monaco.editor.createModel(
              diff.modified,
              undefined,
              monaco.Uri.parse(`inmemory://ft-git/${stamp}/modified/${file}`),
            );
            models.current = [original, modified];
            editor.setModel({ original, modified });
          }}
        />
      )}
    </div>
  );
}
