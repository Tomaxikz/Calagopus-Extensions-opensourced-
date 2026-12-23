import { useEffect } from 'react';
import type { FileEditorActionContext } from 'shared/src/registries/pages/server/files';

const PIN_RESET_MS = 50;

export function usePinEditorTab(context: FileEditorActionContext | undefined, setDirty: (dirty: boolean) => void) {
  const inline = context?.surface === 'inline';
  const path = context?.path;

  useEffect(() => {
    if (!inline || !path) {
      return;
    }

    let pending = true;
    setDirty(true);
    const timer = window.setTimeout(() => {
      pending = false;
      setDirty(false);
    }, PIN_RESET_MS);

    return () => {
      window.clearTimeout(timer);
      if (pending) {
        setDirty(false);
      }
    };
  }, [inline, path]);
}
