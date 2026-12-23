import type { FileEditorBlobContentProps } from 'shared/src/registries/pages/server/files';
import { faFloppyDisk, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import saveFileContent from '@/api/server/files/saveFileContent.ts';
import Button from '@/elements/buttons/Button.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import { useServerStore } from '@/stores/server.ts';
import { fileExtension } from '../../../shared/lib/formats.ts';
import { useExtTranslations } from '../../../translations.ts';
import { decodeNbt, encodeNbt, type NbtDocument, NbtError, type NbtTag } from '../lib/nbt.ts';
import { parseRegion, type RegionChunks } from '../lib/region.ts';
import NbtTree from './NbtTree.tsx';
import RegionEditor from './RegionEditor.tsx';

const REGION_EXTENSIONS = new Set(['mca', 'mcr']);
const WORLD_EXTENSIONS = new Set(['dat', 'dat_old', 'mca', 'mcr', 'mcc']);

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'nbt'; document: NbtDocument; id: number }
  | { status: 'region'; chunks: RegionChunks; id: number };

export default function NbtEditorAction({
  content,
  dirty,
  setDirty,
  readOnly: locked,
  context,
}: FileEditorBlobContentProps) {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const server = useServerStore((state) => state.server.uuid);
  const canWrite = useServerCan('files.create');
  const path = context?.path;
  const readOnly = locked || !canWrite || !path;
  const serverState = useServerStore((state) => state.state);
  const fileName = context?.file ?? context?.path.split('/').pop() ?? '';
  const extension = fileExtension(fileName);
  const region = REGION_EXTENSIONS.has(extension);
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [saving, setSaving] = useState(false);
  const loadId = useRef(0);
  const encode = useRef<(() => Promise<Uint8Array>) | null>(null);

  useEffect(() => {
    const id = ++loadId.current;
    encode.current = null;
    setSaving(false);
    setState({ status: 'loading' });
    content
      .arrayBuffer()
      .then(async (buffer): Promise<LoadState> => {
        const data = new Uint8Array(buffer);
        if (region) {
          return { status: 'region', chunks: parseRegion(data), id };
        }

        return { status: 'nbt', document: await decodeNbt(data), id };
      })
      .then((loaded) => id === loadId.current && setState(loaded))
      .catch((error) => {
        if (id === loadId.current) {
          setState({ status: 'error', message: error instanceof Error ? error.message : String(error) });
        }
      });

    return () => {
      loadId.current++;
    };
  }, [content, region, server, path]);

  const onChange = (produce: () => Promise<Uint8Array>) => {
    encode.current = produce;
    setDirty(true);
  };

  const save = async () => {
    const snapshot = encode.current;
    if (readOnly || !path || saving || !dirty || !snapshot) {
      return;
    }

    const id = loadId.current;
    setSaving(true);

    try {
      const bytes = await snapshot();
      if (id !== loadId.current) {
        return;
      }

      const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' });
      await saveFileContent(server, path, blob);
      if (id !== loadId.current) {
        return;
      }

      if (encode.current === snapshot) {
        setDirty(false);
      }
      addToast(t('documents.savedToast', {}), 'success');
    } catch (error) {
      if (id === loadId.current) {
        const tooLarge = error instanceof NbtError && error.message === 'tooLarge';
        addToast(tooLarge ? t('nbt.region.tooLarge', {}) : httpErrorToHuman(error), 'error');
      }
    } finally {
      if (id === loadId.current) {
        setSaving(false);
      }
    }
  };

  const saveButton = !readOnly && (
    <Button
      size='compact-sm'
      leftSection={<FontAwesomeIcon icon={faFloppyDisk} />}
      disabled={!dirty}
      loading={saving}
      onClick={save}
    >
      {t('documents.save', {})}
    </Button>
  );

  const editDocument = (document: NbtDocument, root: NbtTag) => {
    const next = { ...document, root };
    setState((current) => (current.status === 'nbt' ? { ...current, document: next } : current));
    onChange(() => encodeNbt(next));
  };

  const warn = !readOnly && serverState !== 'offline' && WORLD_EXTENSIONS.has(extension);

  return (
    <div className='ft-nbt-host'>
      {warn && state.status !== 'error' && (
        <Alert color='yellow' icon={<FontAwesomeIcon icon={faTriangleExclamation} />} className='ft-nbt-warning'>
          {t('nbt.runningWarning', {})}
        </Alert>
      )}
      {state.status === 'loading' && <Spinner.Centered />}
      {state.status === 'error' && (
        <div className='ft-nbt-message'>
          <Text c='red'>{t('nbt.loadFailed', {})}</Text>
          <Text size='sm' c='dimmed'>
            {state.message}
          </Text>
        </div>
      )}
      {state.status === 'nbt' && (
        <NbtTree
          key={state.id}
          rootName={state.document.name}
          root={state.document.root}
          readOnly={readOnly}
          saveButton={saveButton}
          status={
            <span>
              {t(state.document.format.endian === 'little' ? 'nbt.bedrock' : 'nbt.java', {})},{' '}
              {t(`nbt.${state.document.format.compression}`, {})}
            </span>
          }
          onChange={(root) => editDocument(state.document, root)}
        />
      )}
      {state.status === 'region' && (
        <RegionEditor
          key={state.id}
          fileName={fileName}
          chunks={state.chunks}
          readOnly={readOnly}
          saveButton={saveButton}
          onChange={onChange}
        />
      )}
    </div>
  );
}
