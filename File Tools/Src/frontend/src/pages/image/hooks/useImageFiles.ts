import { useEffect, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import { useServerStore } from '@/stores/server.ts';
import { useExtTranslations } from '../../../translations.ts';
import { joinPath } from '../lib/imageFormats.ts';

export interface ImageFileProps {
  fileName: string;
  directory: string;
  path: string;
  readOnly?: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: (blob: Blob | null) => void;
}

interface SaveRequest<T> {
  snapshot: T;
  saveAsName?: string;
  write: (serverUuid: string, target: string) => Promise<Blob | null>;
  message: string;
}

export function useImageFiles<T extends object>(
  { directory, path, readOnly, onDirtyChange, onSaved }: ImageFileProps,
  current: T,
  isNew = false,
) {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const serverUuid = useServerStore((state) => state.server.uuid);
  const canUpdate = useServerCan('files.update');
  const canCreate = useServerCan('files.create');
  const canSave = !readOnly && canUpdate && !!path;
  const canSaveAs = !readOnly && canCreate;

  const [saved, setSaved] = useState<T | null>(isNew ? null : current);
  const [busy, setBusy] = useState(false);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const dirty = current !== saved;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  async function save({ snapshot, saveAsName, write, message }: SaveRequest<T>) {
    const saveAs = saveAsName !== undefined;
    const allowed = saveAs ? canSaveAs : canSave;
    if (!allowed || busy) {
      return;
    }

    const target = saveAs ? joinPath(directory, saveAsName) : path;
    if (target === path && !canUpdate) {
      addToast(t('saveAsNewFile', {}), 'error');
      return;
    }

    setBusy(true);

    try {
      const blob = await write(serverUuid, target);
      if (target === path) {
        setSaved(snapshot);
        onSaved(blob);
      }

      if (saveAs) {
        setSaveAsOpen(false);
      }

      addToast(message, 'success');
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function download(name: string, encode: () => Promise<Blob>) {
    setBusy(true);

    try {
      const blob = await encode();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = name;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  return { busy, dirty, canSave, canSaveAs, saveAsOpen, setSaveAsOpen, save, download };
}
