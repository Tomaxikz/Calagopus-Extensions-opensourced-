import { useCallback, useEffect, useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import type { ModeProps } from '../components/FileEditor.tsx';
import { useExtTranslations } from '../translations.ts';
import { useSaveShortcut } from './useSaveShortcut.ts';

interface FileActionOptions<T> {
  saved: T | null;
  dirty: boolean;
  read: (serverUuid: string, file: string) => Promise<T>;
  onLoad: (result: T) => void;
  write: (saved: T) => Promise<void>;
}

export function useFileActions<T>(
  { serverUuid, header, active, onDirtyChange, confirmDiscard }: ModeProps,
  { saved, dirty, read, onLoad, write }: FileActionOptions<T>,
) {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const canUpdate = useServerCan('files.update');
  const file = header.file;
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const load = useCallback(async () => {
    const current = ++requestId.current;
    setLoading(true);
    setError(null);

    try {
      const result = await read(serverUuid, file);
      if (current === requestId.current) {
        onLoad(result);
      }
    } catch (err) {
      if (current === requestId.current) {
        setError(httpErrorToHuman(err));
      }
    } finally {
      if (current === requestId.current) {
        setLoading(false);
      }
    }
  }, [serverUuid, file, read, onLoad]);

  useEffect(() => {
    void load();
  }, [load]);

  const reload = () => confirmDiscard(dirty, () => void load());

  const save = async () => {
    if (saved === null || !canUpdate || !dirty || loading || saving) {
      return;
    }

    setSaving(true);
    setError(null);

    try {
      await write(saved);
      addToast(t('toast.saved', {}), 'success');
    } catch (err) {
      setError(httpErrorToHuman(err));
    } finally {
      setSaving(false);
    }
  };

  useSaveShortcut(active, save);

  return { canUpdate, dirty, loading, saving, error, reload, save };
}
