import { useCallback, useLayoutEffect, useRef } from 'react';

export function useEditorBlob(content: Blob, setContent: (blob: Blob) => void) {
  const saved = useRef<Blob | null>(null);
  const current = useRef<Blob | null>(null);

  useLayoutEffect(() => {
    current.current = content;
    return () => {
      current.current = null;
    };
  }, [content]);

  const onSaved = useCallback(
    (blob: Blob | null) => {
      if (!blob || current.current !== content) {
        return;
      }

      saved.current = blob;
      setContent(blob);
    },
    [content, setContent],
  );

  return { onSaved, fromEditor: content === saved.current };
}
