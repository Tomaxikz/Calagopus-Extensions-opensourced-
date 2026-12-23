import type { FileEditorStringContentProps } from 'shared/src/registries/pages/server/files';
import { useMemo } from 'react';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useGlobalStore } from '@/stores/global.ts';
import { useServerStore } from '@/stores/server.ts';
import { matchesIni } from '../lib/ini.ts';
import BufferForm from './BufferForm.tsx';
import IniForm from './IniForm.tsx';

// The form shown when another extension's file editor opens a file with the Config Editor.
// The host owns the text, saving and drafts; the form only rewrites the text it is given.
export default function EmbeddedConfigEditor(props: FileEditorStringContentProps) {
  const canRead = useServerCan(['files.read', 'files.read-content'], false);
  const serverUuid = useServerStore((state) => state.server.uuid);
  const panelLimit = useGlobalStore((state) => state.settings.server.maxFileManagerViewSize);
  // Avoid building thousands of controls or uploading enormous buffers on every edit.
  const limit = Math.min(panelLimit, 1024 * 1024);
  const tooLarge = useMemo(
    () => props.content.length > limit || new Blob([props.content]).size > limit,
    [props.content, limit],
  );

  const path = props.context?.path;
  if (!canRead || !path) {
    return null;
  }

  if (tooLarge) {
    return <p>This file is too large for form editing. Open it in the text editor.</p>;
  }

  const Form = matchesIni(path) ? IniForm : BufferForm;

  return <Form key={JSON.stringify([serverUuid, path])} {...props} />;
}
