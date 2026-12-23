import type { FileEditorBlobContentProps } from 'shared/src/registries/pages/server/files';
import { useEffect, useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useServerStore } from '@/stores/server.ts';
import { STREAM_PLACEHOLDER_TYPE } from '../../../overrides/getFileContent.ts';
import { useEditorBlob } from '../../../shared/hooks/useEditorBlob.ts';
import { useExtTranslations } from '../../../translations.ts';
import SpriteEditorHost from '../../sprite/components/SpriteEditorHost.tsx';
import { chooseMode, type ImageEditorMode, rememberMode } from '../../sprite/lib/editorMode.ts';
import { SPRITE_EXTENSIONS } from '../../sprite/lib/spriteIO.ts';
import { fetchDecodedPng } from '../api/image.ts';
import { createDoc, type EditorDoc } from '../lib/editorState.ts';
import { fileExtensionOf, isBrowserDecodable } from '../lib/imageFormats.ts';
import { PsdError } from '../lib/psd.ts';
import { psdToDoc } from '../lib/psdDoc.ts';
import { bitmapToCanvas, decodeImageBitmap } from '../lib/raster.ts';
import ImageEditor from './ImageEditor.tsx';

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; doc: EditorDoc; id: number };

export default function ImageEditorAction(props: FileEditorBlobContentProps) {
  const serverUuid = useServerStore((state) => state.server.uuid);
  const path = props.context?.path ?? '';
  const fileName = props.context?.file ?? path.split('/').pop() ?? '';
  const extension = fileExtensionOf(fileName);
  const key = `${serverUuid}:${path}`;
  const [mode, setMode] = useState<{ key: string; mode: ImageEditorMode } | null>(null);
  const contentRef = useRef(props.content);
  contentRef.current = props.content;

  useEffect(() => {
    let cancelled = false;
    chooseMode(key, path, extension, contentRef.current)
      .catch((): ImageEditorMode => 'photo')
      .then((chosen) => {
        if (!cancelled) {
          setMode({ key, mode: chosen });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [key, path, extension]);

  const switchTo = (next: ImageEditorMode) => {
    rememberMode(key, next);
    setMode({ key, mode: next });
  };

  if (!mode || mode.key !== key) {
    return (
      <div className='ft-image-host'>
        <Spinner.Centered />
      </div>
    );
  }
  if (mode.mode === 'sprite') {
    return (
      <SpriteEditorHost
        {...props}
        onSwitchToPhoto={SPRITE_EXTENSIONS.has(extension) ? undefined : () => switchTo('photo')}
      />
    );
  }

  return <PhotoEditorHost {...props} onSwitchToSprite={() => switchTo('sprite')} />;
}

function PhotoEditorHost({
  content,
  setContent,
  setDirty,
  readOnly,
  context,
  onSwitchToSprite,
}: FileEditorBlobContentProps & { onSwitchToSprite: () => void }) {
  const { t } = useExtTranslations();
  const serverUuid = useServerStore((state) => state.server.uuid);
  const path = context?.path ?? '';
  const fileName = context?.file ?? path.split('/').pop() ?? '';
  const extension = fileExtensionOf(fileName);
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const { onSaved, fromEditor } = useEditorBlob(content, setContent);
  const loadId = useRef(0);

  useEffect(() => {
    if (fromEditor) {
      return;
    }

    let cancelled = false;
    setState({ status: 'loading' });

    const background = t('image.layers.background', {});
    const load = async (): Promise<EditorDoc> => {
      if (extension === 'psd') {
        return psdToDoc(new Uint8Array(await content.arrayBuffer()), background);
      }

      let bitmap: ImageBitmap | null = null;
      if (isBrowserDecodable(extension) && content.size > 0 && content.type !== STREAM_PLACEHOLDER_TYPE) {
        bitmap = await decodeImageBitmap(content).catch(() => null);
      }
      if (!bitmap) {
        if (!path) {
          throw new Error('The file path is missing.');
        }

        bitmap = await createImageBitmap(await fetchDecodedPng(serverUuid, path));
      }

      return createDoc(bitmapToCanvas(bitmap), background);
    };

    load()
      .then((doc) => {
        if (cancelled) {
          return;
        }

        loadId.current += 1;
        setState({ status: 'ready', doc, id: loadId.current });
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }

        const message =
          error instanceof PsdError ? t(`image.messages.psd.${error.problem}`, {}) : httpErrorToHuman(error);
        setState({ status: 'error', message });
      });

    return () => {
      cancelled = true;
    };
  }, [content, fromEditor, extension, path, serverUuid]);

  const active = !context?.workspace || context.workspace.active;

  return (
    <div className='ft-image-host'>
      {state.status === 'loading' && <Spinner.Centered />}
      {state.status === 'error' && (
        <div className='ft-image-message'>
          <Text c='red'>{t('image.messages.decodeFailed', {})}</Text>
          <Text size='sm' c='dimmed'>
            {state.message}
          </Text>
        </div>
      )}
      {state.status === 'ready' && (
        <ImageEditor
          key={state.id}
          initial={state.doc}
          fileName={fileName}
          directory={context?.directory ?? '/'}
          path={path}
          readOnly={readOnly}
          active={active}
          onDirtyChange={setDirty}
          onSaved={onSaved}
          onSwitchToSprite={onSwitchToSprite}
        />
      )}
    </div>
  );
}
