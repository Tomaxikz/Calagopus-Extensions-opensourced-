import type { FileEditorBlobContentProps } from 'shared/src/registries/pages/server/files';
import { useEffect, useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import getFileContent from '@/api/server/files/getFileContent.ts';
import Button from '@/elements/buttons/Button.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useServerStore } from '@/stores/server.ts';
import { useEditorBlob } from '../../../shared/hooks/useEditorBlob.ts';
import { useExtTranslations } from '../../../translations.ts';
import { fileExtensionOf } from '../../image/lib/imageFormats.ts';
import { AsepriteError } from '../lib/aseprite.ts';
import { MAX_SPRITE_SIZE, type Sprite } from '../lib/model.ts';
import { blankSprite, loadSprite, SpriteLoadError } from '../lib/spriteIO.ts';
import SpriteEditor from './SpriteEditor.tsx';
import { NewSpriteModal } from './SpriteModals.tsx';

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string; tooLarge: boolean }
  | { status: 'new' }
  | { status: 'ready'; sprite: Sprite; mcmeta: Record<string, unknown> | null; id: number; isNew: boolean };

export default function SpriteEditorHost({
  content,
  setContent,
  setDirty,
  readOnly,
  context,
  onSwitchToPhoto,
}: FileEditorBlobContentProps & { onSwitchToPhoto?: () => void }) {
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
    const layerName = t('sprite.layers.newName', { number: 1 });
    loadSprite(content, extension, layerName, async () => {
      if (!/\/textures\//.test(path)) {
        return null;
      }

      try {
        return await (await getFileContent(serverUuid, `${path}.mcmeta`)).text();
      } catch {
        return null;
      }
    })
      .then((loaded) => {
        if (cancelled) {
          return;
        }
        if (!loaded) {
          setState({ status: 'new' });
          return;
        }

        loadId.current += 1;
        setState({ status: 'ready', sprite: loaded.sprite, mcmeta: loaded.mcmeta, id: loadId.current, isNew: false });
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }

        const tooLarge = error instanceof SpriteLoadError && error.problem === 'too-large';
        const message = tooLarge
          ? t('sprite.messages.tooLarge', { max: MAX_SPRITE_SIZE })
          : error instanceof AsepriteError
            ? t(`sprite.messages.aseprite.${error.problem}`, {})
            : httpErrorToHuman(error);
        setState({ status: 'error', message, tooLarge });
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
          <Text c='red'>{t('sprite.messages.openFailed', {})}</Text>
          <Text size='sm' c='dimmed'>
            {state.message}
          </Text>
          {onSwitchToPhoto && (
            <Button mt='sm' variant='default' onClick={onSwitchToPhoto}>
              {t('sprite.menu.photo', {})}
            </Button>
          )}
        </div>
      )}
      {state.status === 'new' && (
        <NewSpriteModal
          opened
          onCreate={(width, height) => {
            loadId.current += 1;
            const sprite = blankSprite(width, height, t('sprite.layers.newName', { number: 1 }));
            setState({ status: 'ready', sprite, mcmeta: null, id: loadId.current, isNew: true });
          }}
        />
      )}
      {state.status === 'ready' && (
        <SpriteEditor
          key={state.id}
          initial={state.sprite}
          mcmeta={state.mcmeta}
          fileName={fileName}
          directory={context?.directory ?? '/'}
          path={path}
          readOnly={readOnly}
          active={active}
          onDirtyChange={setDirty}
          onSaved={onSaved}
          onSwitchToPhoto={onSwitchToPhoto}
          isNew={state.isNew}
        />
      )}
    </div>
  );
}
