import type { FileEditorBlobContentProps } from 'shared/src/registries/pages/server/files';
import { faFilePdf, faLayerGroup } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import getFileContent from '@/api/server/files/getFileContent.ts';
import Button from '@/elements/buttons/Button.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import { useServerStore } from '@/stores/server.ts';
import { useExtTranslations } from '../../../translations.ts';
import { getSheet, getWord, saveSheet, saveWord } from '../api/api.ts';
import { useDocumentTools } from '../stores/store.ts';
import SheetEditor from './SheetEditor.tsx';
import WordEditor from './WordEditor.tsx';

type Loaded<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready' | 'saving'; data: T };

interface BackendDocumentProps<T, Changes> {
  editor: FileEditorBlobContentProps;
  load: (server: string, path: string, signal: AbortSignal) => Promise<T>;
  save: (server: string, path: string, changes: Changes) => Promise<unknown>;
  children: (
    data: T,
    props: {
      readOnly: boolean;
      saving: boolean;
      onDirtyChange: (dirty: boolean) => void;
      onSave: (changes: Changes) => void;
    },
  ) => ReactNode;
}

function BackendDocument<T, Changes>({ editor, load, save, children }: BackendDocumentProps<T, Changes>) {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const server = useServerStore((state) => state.server.uuid);
  const canSave = useServerCan('files.update');
  const path = editor.context?.path;
  const readOnly = !!editor.readOnly || !canSave;
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const current = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!path) {
      return;
    }

    const controller = new AbortController();
    current.current = controller;
    setState({ status: 'loading' });
    load(server, path, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setState({ status: 'ready', data });
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setState({ status: 'error', message: httpErrorToHuman(error) });
        }
      });

    return () => controller.abort();
  }, [load, server, path, reload]);

  const refresh = () => {
    setState({ status: 'loading' });
    setReload((count) => count + 1);
  };

  const onSave = async (changes: Changes) => {
    const signal = current.current?.signal;
    if (!path || readOnly || state.status !== 'ready' || !signal || signal.aborted) {
      return;
    }

    setState({ status: 'saving', data: state.data });

    try {
      await save(server, path, changes);
      if (signal.aborted) {
        return;
      }

      editor.setDirty(false);
      addToast(t('documents.savedToast', {}), 'success');
      refresh();
    } catch (error) {
      if (!signal.aborted) {
        setState(state);
        addToast(httpErrorToHuman(error), 'error');
      }
    }
  };

  const saving = state.status === 'saving';
  return (
    <div className='ft-doc-host' inert={saving} aria-busy={saving || state.status === 'loading'}>
      {state.status === 'loading' && <Spinner.Centered />}
      {state.status === 'error' && (
        <div className='ft-doc-message'>
          <Text c='red'>{t('documents.loadFailed', {})}</Text>
          <Text size='sm' c='dimmed'>
            {state.message}
          </Text>
          <Button size='xs' variant='default' onClick={refresh}>
            {t('documents.retry', {})}
          </Button>
        </div>
      )}
      {(state.status === 'ready' || state.status === 'saving') &&
        children(state.data, { readOnly, saving, onSave, onDirtyChange: editor.setDirty })}
    </div>
  );
}

export function SheetEditorAction(editor: FileEditorBlobContentProps) {
  return (
    <BackendDocument editor={editor} load={getSheet} save={saveSheet}>
      {(book, props) => <SheetEditor book={book} {...props} />}
    </BackendDocument>
  );
}

export function WordEditorAction(editor: FileEditorBlobContentProps) {
  return (
    <BackendDocument editor={editor} load={getWord} save={saveWord}>
      {(document, props) => <WordEditor document={document} {...props} />}
    </BackendDocument>
  );
}

export function PdfViewerAction({ content, setContent, readOnly, context }: FileEditorBlobContentProps) {
  const { t } = useExtTranslations();
  const server = useServerStore((state) => state.server.uuid);
  const { addToast } = useToast();
  const canCreate = useServerCan('files.create');
  const open = useDocumentTools((state) => state.open);
  const path = context?.path ?? '';
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!content.size) {
      setUrl(null);
      return;
    }

    const next = URL.createObjectURL(new Blob([content], { type: 'application/pdf' }));
    setUrl(next);

    return () => URL.revokeObjectURL(next);
  }, [content]);

  const refresh = (written: string) => {
    if (written === path) {
      getFileContent(server, path)
        .then(setContent)
        .catch((error) => addToast(httpErrorToHuman(error), 'error'));
    }
  };

  return (
    <div className='ft-doc-host'>
      {!readOnly && canCreate && path && (
        <div className='ft-pdf-toolbar'>
          <Button
            size='xs'
            variant='default'
            leftSection={<FontAwesomeIcon icon={faLayerGroup} />}
            onClick={() => open({ kind: 'pages', file: path }, refresh)}
          >
            {t('documents.pdf.editPages', {})}
          </Button>
        </div>
      )}
      {url ? (
        <iframe className='ft-pdf-frame' src={url} title={context?.file ?? 'PDF'} />
      ) : (
        <div className='ft-doc-message'>
          <FontAwesomeIcon icon={faFilePdf} size='2x' />
          <Text c='dimmed'>{content.size ? t('documents.loading', {}) : t('documents.pdf.empty', {})}</Text>
        </div>
      )}
    </div>
  );
}
