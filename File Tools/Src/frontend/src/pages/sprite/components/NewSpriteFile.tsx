import { faBorderAll } from '@fortawesome/free-solid-svg-icons';
import { useState } from 'react';
import { createSearchParams, useNavigate } from 'react-router';
import { create } from 'zustand';
import type { ContextMenuItem } from '@/elements/overlays/ContextMenu.tsx';
import { httpErrorToHuman } from '@/api/axios.ts';
import saveFileContent from '@/api/server/files/saveFileContent.ts';
import statFiles from '@/api/server/files/statFiles.ts';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useFileManagerApi } from '@/stores/fileManager.ts';
import { useServerStore } from '@/stores/server.ts';
import { useFeature } from '../../../shared/hooks/useFeature.ts';
import { useExtTranslations } from '../../../translations.ts';
import { joinPath } from '../../image/lib/imageFormats.ts';
import { rememberMode } from '../lib/editorMode.ts';
import { blankSprite, encodeSprite } from '../lib/spriteIO.ts';
import { NewSpriteFileModal, type NewSpriteFileResult } from './SpriteModals.tsx';

interface NewSpriteUi {
  opened: boolean;
  directory: string;
  refresh: (() => void) | null;
  open: (directory: string, refresh: () => void) => void;
  close: () => void;
}

const useNewSpriteUi = create<NewSpriteUi>((set) => ({
  opened: false,
  directory: '/',
  refresh: null,
  open: (directory, refresh) => set({ opened: true, directory, refresh }),
  close: () => set({ opened: false }),
}));

export function NewSpriteMenuItem({ items }: { items: ContextMenuItem[] }) {
  const { t } = useExtTranslations();
  const canCreate = useServerCan(['files.create', 'files.read-content'], false);
  const fileManager = useFileManagerApi();
  const spriteOn = useFeature('sprite');
  const imageOn = useFeature('image');
  const label = t('sprite.newFile.menu', {});
  if (canCreate && spriteOn && imageOn && !items.some((item) => item.type === 'action' && item.label === label)) {
    items.push({
      type: 'action',
      icon: faBorderAll,
      label,
      color: 'gray',
      onClick: () => {
        const { browsingDirectory, invalidateFilemanager } = fileManager.getState();
        useNewSpriteUi.getState().open(browsingDirectory, invalidateFilemanager);
      },
    });
  }

  return null;
}

export function NewSpriteFile() {
  const { t } = useExtTranslations();
  const navigate = useNavigate();
  const server = useServerStore((state) => state.server);
  const { opened, directory, refresh, close } = useNewSpriteUi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ name: string; message: string } | null>(null);

  const onClose = () => {
    if (busy) {
      return;
    }

    setError(null);
    close();
  };

  const onCreate = async ({ name, format, width, height }: NewSpriteFileResult) => {
    setBusy(true);
    setError(null);

    try {
      const existing = await statFiles(server.uuid, directory, [name]).catch(() => []);
      if (existing.some((entry) => entry.name === name)) {
        setError({ name, message: t('sprite.newFile.exists', {}) });
        return;
      }

      const sprite = blankSprite(width, height, t('sprite.layers.newName', { number: 1 }));
      const { blob } = await encodeSprite(sprite, format, {
        frame: 0,
        scale: 1,
        layout: 'horizontal',
        json: false,
        name,
        mcmeta: null,
      });
      const path = joinPath(directory, name);
      await saveFileContent(server.uuid, path, blob);
      rememberMode(`${server.uuid}:${path}`, 'sprite');
      refresh?.();
      close();
      navigate(`/server/${server.uuidShort}/files/ft-image?${createSearchParams({ directory, file: name })}`);
    } catch (caught) {
      setError({ name, message: httpErrorToHuman(caught) });
    } finally {
      setBusy(false);
    }
  };

  return <NewSpriteFileModal opened={opened} busy={busy} error={error} onClose={onClose} onCreate={onCreate} />;
}
