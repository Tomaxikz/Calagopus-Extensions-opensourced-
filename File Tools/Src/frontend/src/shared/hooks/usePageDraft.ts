import type { FileEditorStringContentProps } from 'shared/src/registries/pages/server/files';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { type FileDraft, hashContent, readFileDraft, removeFileDraft, storeFileDraft } from '@/lib/files/fileDrafts.ts';

function sameDraft(current: FileDraft, own: FileDraft | null) {
  if (!own) {
    return false;
  }

  return (
    current.savedAt === own.savedAt && current.originalHash === own.originalHash && current.content === own.content
  );
}

export function usePageDraft(server: string, props: FileEditorStringContentProps, saving: boolean) {
  const { content, context, dirty, readOnly, setContent, setDirty } = props;
  const path = context?.surface === 'page' ? context.path : undefined;
  const baseline = useRef<{ content: string; hash?: string }>({ content });
  const submittedContent = useRef<string | null>(null);
  const ownedDraft = useRef<FileDraft | null>(null);
  const draft = path ? readFileDraft(server, path) : null;
  const pending = !!draft && !sameDraft(draft, ownedDraft.current);
  const changedDuringSave = submittedContent.current !== null && content !== submittedContent.current;
  const unsaved = dirty || changedDuringSave;

  useLayoutEffect(() => {
    if (!path || pending) {
      return;
    }

    if (saving && submittedContent.current === null) {
      submittedContent.current = content;
    }

    if (!dirty) {
      baseline.current = { content: submittedContent.current ?? content };
      if (changedDuringSave) {
        setDirty(true);
      }
    }

    if (!saving) {
      submittedContent.current = null;
    }

    if (!unsaved) {
      if (ownedDraft.current) {
        removeFileDraft(server, path);
        ownedDraft.current = null;
      }

      return;
    }
    if (readOnly) {
      return;
    }

    baseline.current.hash ??= hashContent(baseline.current.content);
    storeFileDraft(server, path, content, baseline.current.hash);
    ownedDraft.current = readFileDraft(server, path);
  }, [path, server, content, dirty, readOnly, pending, saving, changedDuringSave, unsaved, setDirty]);

  const edit = useCallback(
    (value: string) => {
      if (readOnly) {
        return;
      }

      setContent(value);
      if (path) {
        setDirty(saving || value !== baseline.current.content);
      }
    },
    [path, readOnly, saving, setContent, setDirty],
  );

  return { edit, pending, dirty: unsaved };
}
