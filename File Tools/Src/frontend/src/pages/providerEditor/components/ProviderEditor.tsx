import type { ExtensionContext } from 'shared';
import type { FileEditorStringContentProps } from 'shared/src/registries/pages/server/files';
import { useContext, useState } from 'react';
import { Link, Navigate } from 'react-router';
import TextArea from '@/elements/input/TextArea.tsx';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useServerStore } from '@/stores/server.ts';
import { FILE_EDITOR } from '../../../parts/fileTools.ts';
import { type FileEditorPart, PartBoundary, useParts } from '../../../sdk/parts.tsx';
import { usePageDraft } from '../../../shared/hooks/usePageDraft.ts';
import { PageSaving } from '../editorScope.tsx';
import { editorUrl, matchParts } from '../providers.ts';

interface Props {
  ctx: ExtensionContext;
  editorProps: FileEditorStringContentProps;
}

export function ProviderEditor({ ctx, editorProps }: Props) {
  const server = useServerStore((state) => state.server);
  const canRead = useServerCan('files.read-content');
  const parts = useParts(ctx, FILE_EDITOR);
  const { context } = editorProps;
  if (!server || !canRead || !context) {
    return null;
  }

  const key = JSON.stringify([server.uuid, context.path, context.params.provider]);
  const fallback = editorUrl(server.uuidShort, context.path, context.params);
  const selected = matchParts(parts, context.path).find((editor) => editor.id === context.params.provider);

  return (
    <EditorSession
      key={key}
      selected={selected?.component}
      editorProps={editorProps}
      server={server.uuid}
      fallback={fallback}
    />
  );
}

interface SessionProps {
  editorProps: FileEditorStringContentProps;
  selected?: FileEditorPart['component'];
  server: string;
  fallback: string;
}

function EditorSession({ selected, editorProps: props, server, fallback }: SessionProps) {
  const saving = useContext(PageSaving);
  const { dirty, edit, pending } = usePageDraft(server, props, saving);
  const [session, setSession] = useState({ component: selected, revision: 0 });
  if ((!dirty || !session.component) && selected !== session.component) {
    setSession({ component: selected, revision: session.revision + 1 });
  }

  const Editor = session.component;
  if (!dirty && props.context?.surface === 'page' && (pending || !selected)) {
    return <Navigate to={fallback} replace />;
  }

  const recovery = dirty ? (
    <TextArea
      label='The editor is unavailable. Save your changes or copy the text.'
      value={props.content}
      readOnly
      rows={12}
    />
  ) : (
    <Link to={fallback}>Open in code editor</Link>
  );
  if (!Editor) {
    return recovery;
  }

  return (
    <PartBoundary key={session.revision} fallback={recovery}>
      <Editor {...props} dirty={dirty} setContent={edit} />
    </PartBoundary>
  );
}
