import { useEffect, useEffectEvent } from 'react';

export function useSaveShortcut(active: boolean, save: () => void) {
  const onSave = useEffectEvent(save);

  useEffect(() => {
    if (!active) {
      return;
    }

    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') {
        return;
      }

      event.preventDefault();
      if (!event.repeat) {
        onSave();
      }
    };
    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, [active]);
}
