import type { ExtensionContext } from 'shared';
import type { FileEditorActionContext } from 'shared/src/registries/pages/server/files';
import { join } from 'pathe';
import { Children, cloneElement, type ComponentProps, createContext, isValidElement, type ReactNode } from 'react';
import Card from '@/elements/data-display/Card.tsx';
import FileEditorContent from '@/pages/server/files/editor/FileEditorContent.tsx';
import FileEditorHeader from '@/pages/server/files/editor/FileEditorHeader.tsx';
import { getFileTreeEditorTabId } from '@/pages/server/files/tree/fileTreeEditor.ts';
import FileTreeEditorTabContent from '@/pages/server/files/tree/FileTreeEditorTabContent.tsx';
import FileTreeEditorTabs from '@/pages/server/files/tree/FileTreeEditorTabs.tsx';
import { action, dirtyFile } from './providers.ts';

type Tab = ComponentProps<typeof FileTreeEditorTabContent>;

export interface Scope {
  action: string;
  path: string;
  params: FileEditorActionContext['params'];
  dirty: boolean;
  tree?: Pick<Tab, 'selection' | 'tabId' | 'paneId' | 'onClose'>;
}

export const EditorScope = createContext<Scope | null>(null);
export const PageSaving = createContext(false);

function pageContent(children: ReactNode): ComponentProps<typeof FileEditorContent> | undefined {
  for (const child of Children.toArray(children)) {
    if (!isValidElement(child)) {
      continue;
    }
    if (child.type === FileEditorContent) {
      return child.props as ComponentProps<typeof FileEditorContent>;
    }

    if (child.type === 'div' && isValidElement<{ children?: ReactNode }>(child)) {
      const found = pageContent(child.props.children);
      if (found) {
        return found;
      }
    }
  }
}

function treeEditorScope(
  { selection, tabId, paneId, visible, onClose }: Tab,
  activeTabId: ComponentProps<typeof FileTreeEditorTabs>['activeTabId'],
  dirtyTabIds: ReadonlySet<string>,
): Scope | null {
  if (!visible || activeTabId !== tabId) {
    return null;
  }
  if (typeof selection?.file?.name !== 'string' || typeof selection.directory !== 'string') {
    return null;
  }
  if (!selection.params || typeof onClose !== 'function' || getFileTreeEditorTabId(selection) !== tabId) {
    return null;
  }

  const path = join(selection.directory, selection.file.name);
  return {
    path,
    action: selection.action,
    params: selection.params,
    dirty: dirtyFile(dirtyTabIds, path),
    tree: { selection, tabId, paneId, onClose },
  };
}

function pageEditorScope(content: ComponentProps<typeof FileEditorContent> | undefined): Scope | null {
  if (!content?.context) {
    return null;
  }

  const { action, context, dirty, fileName } = content;
  if (context.surface !== 'page' || !fileName || typeof dirty !== 'boolean') {
    return null;
  }

  return { action, path: context.path, params: context.params, dirty };
}

export function registerEditorScope(ctx: ExtensionContext) {
  ctx.extensionRegistry.pages.server.files.enterEditorContainer((registry) =>
    registry.addPropsInterceptor((props) => {
      const scope = pageEditorScope(pageContent(props.children));
      if (!scope) {
        return props;
      }

      let saving = false;
      const children = Children.map(props.children, (child) => {
        if (!isValidElement<ComponentProps<typeof FileEditorHeader>>(child) || child.type !== FileEditorHeader) {
          return child;
        }

        saving = child.props.saving;
        return <EditorScope.Provider value={scope}>{child}</EditorScope.Provider>;
      });

      return {
        ...props,
        children:
          scope.action === action ? <PageSaving.Provider value={saving}>{children}</PageSaving.Provider> : children,
      };
    }),
  );

  Card.addRenderInterceptor((element) => {
    if (!('data-file-manager-editor' in element.props)) {
      return element;
    }

    const children = element.props.children;
    const strip = Children.toArray(children).find(
      (child) => isValidElement(child) && child.type === FileTreeEditorTabs,
    );
    if (
      !isValidElement<ComponentProps<typeof FileTreeEditorTabs>>(strip) ||
      typeof strip.props.dirtyTabIds?.[Symbol.iterator] !== 'function'
    ) {
      return element;
    }

    const { activeTabId, dirtyTabIds } = strip.props;
    return cloneElement(
      element,
      undefined,
      Children.map(children, (child) => {
        if (!isValidElement<Tab>(child) || child.type !== FileTreeEditorTabContent) {
          return child;
        }

        const scope = treeEditorScope(child.props, activeTabId, dirtyTabIds);
        return <EditorScope.Provider value={scope}>{child}</EditorScope.Provider>;
      }),
    );
  });
}
