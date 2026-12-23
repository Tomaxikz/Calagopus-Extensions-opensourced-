import type { ExtensionContext } from 'shared';
import { faCode, faSliders } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { useInRouterContext, useNavigate } from 'react-router';
import Button from '@/elements/buttons/Button.tsx';
import Menu from '@/elements/overlays/Menu.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import { readFileDraft } from '@/lib/files/fileDrafts.ts';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useServerStore } from '@/stores/server.ts';
import { FILE_EDITOR } from '../../../parts/fileTools.ts';
import { PartBoundary, useParts } from '../../../sdk/parts.tsx';
import { EditorScope, type Scope } from '../editorScope.tsx';
import { action, editorUrl, matchParts, matchingEditors } from '../providers.ts';
import { isTreeEditorHeader, switchTreeEditor } from '../treeSwitch.ts';

function Buttons({ ctx, scope, marker }: { ctx: ExtensionContext; scope: Scope; marker: HTMLSpanElement }) {
  const navigate = useNavigate();
  const server = useServerStore((state) => state.server);
  const canRead = useServerCan('files.read-content');
  const parts = useParts(ctx, FILE_EDITOR);
  const editors = matchParts(parts, scope.path);
  if (!server || !canRead || (!editors.length && scope.action !== action)) {
    return null;
  }

  function change(provider?: string) {
    if (scope.dirty || !marker.isConnected) {
      return;
    }

    if (provider && !matchingEditors(ctx, scope.path).some((editor) => editor.id === provider)) {
      return;
    }

    const { tree, path } = scope;
    const params = { ...scope.params };
    delete params.provider;
    if (tree && !tree.selection.file.editable && tree.selection.file.innerEditable) {
      params.compressed = 'true';
    }

    const fallback = () => navigate(editorUrl(server.uuidShort, path, params, provider));
    if (readFileDraft(server.uuid, path)) {
      navigate(editorUrl(server.uuidShort, path, params));
      return;
    }
    if (!tree) {
      return fallback();
    }

    switchTreeEditor({
      tree,
      marker,
      serverUuid: server.uuid,
      choice: { path, action: provider ? action : 'edit', params: provider ? { ...params, provider } : params },
      fallback,
    });
  }

  const showCodeEditor = scope.action === action;
  const chooseProvider = !showCodeEditor && editors.length > 1;
  const targetProvider = showCodeEditor ? undefined : editors[0];
  const label = chooseProvider ? 'Choose editor' : (targetProvider?.label ?? 'Code editor');
  const button = (
    <Button
      size={scope.tree ? 'compact-sm' : 'sm'}
      variant='default'
      disabled={scope.dirty}
      aria-label={label}
      onClick={chooseProvider ? undefined : () => change(targetProvider?.id)}
    >
      <FontAwesomeIcon icon={showCodeEditor ? faCode : faSliders} />
      <span className='ml-2 hidden max-w-32 truncate sm:inline'>{label}</span>
    </Button>
  );
  if (chooseProvider && !scope.dirty) {
    return (
      <Menu position='bottom-end'>
        <Menu.Target>{button}</Menu.Target>
        <Menu.Dropdown>
          {editors.map((editor) => (
            <Menu.Item key={editor.id} onClick={() => change(editor.id)}>
              {editor.label}
            </Menu.Item>
          ))}
        </Menu.Dropdown>
      </Menu>
    );
  }

  return (
    <Tooltip label={scope.dirty ? 'Save your changes first' : label}>
      <span tabIndex={scope.dirty ? 0 : undefined}>{button}</span>
    </Tooltip>
  );
}

function Located({ ctx, scope }: { ctx: ExtensionContext; scope: Scope }) {
  const marker = useRef<HTMLSpanElement>(null);
  const [header, setHeader] = useState<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const node = marker.current;
    setHeader(node && (!scope.tree || isTreeEditorHeader(node)) ? node : null);
  }, [scope.tree?.tabId]);

  return (
    <>
      <span ref={marker} hidden />
      {header && <Buttons ctx={ctx} scope={scope} marker={header} />}
    </>
  );
}

export function HeaderSwitch({ ctx }: { ctx: ExtensionContext }) {
  const scope = useContext(EditorScope);
  const routed = useInRouterContext();
  return routed && scope && (scope.action === action || scope.action === 'edit') ? (
    <PartBoundary fallback={null}>
      <Located ctx={ctx} scope={scope} />
    </PartBoundary>
  ) : null;
}
