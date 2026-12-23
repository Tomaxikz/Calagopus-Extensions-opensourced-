import { flushSync } from 'react-dom';
import { readFileDraft } from '@/lib/files/fileDrafts.ts';
import { getFileTreeEditorTabId, setFileTreeEditorDragData } from '@/pages/server/files/tree/fileTreeEditor.ts';
import type { Scope } from './editorScope.tsx';
import { type ForcedOpen, switchTab, withForcedOpen } from './providers.ts';

type Tree = NonNullable<Scope['tree']>;

interface TreeSwitch {
  tree: Tree;
  marker: HTMLElement;
  serverUuid: string;
  choice: ForcedOpen;
  fallback: () => void;
}

const tabSelector = '[data-file-manager-editor-tab]';
const paneSelector = '[data-file-manager-editor-pane]';
const selectButton = 'button[role="tab"]';

export function isTreeEditorHeader(marker: HTMLElement) {
  return !!marker.closest('[data-file-manager-editor-header]')?.closest(paneSelector);
}

function selectInOtherPane(tab: HTMLElement, fallback: () => void) {
  const button = tab.querySelector<HTMLButtonElement>(selectButton);
  if (!button) {
    return fallback();
  }

  flushSync(() => button.click());
  if (!tab.hasAttribute('data-active') || !tab.closest(paneSelector)?.hasAttribute('data-active')) {
    fallback();
  }
}

function dropEditor(source: HTMLElement, selection: Tree['selection'], choice: ForcedOpen) {
  const data = new DataTransfer();
  const { directory, file, primary, writable } = selection;
  setFileTreeEditorDragData(data, [
    {
      item: { path: choice.path, parent: directory, entry: file, expandable: false },
      capabilities: { primary, writable, fast: false },
    },
  ]);

  const event = new DragEvent('drop', {
    bubbles: true,
    cancelable: true,
    dataTransfer: data,
    clientX: source.getBoundingClientRect().right,
  });
  withForcedOpen(choice, () => source.dispatchEvent(event));
}

export function switchTreeEditor({ tree, marker, serverUuid, choice, fallback }: TreeSwitch) {
  const pane = marker.closest(paneSelector);
  const workspace = pane?.closest('[data-file-manager-workspace]');
  if (!pane || !workspace) {
    return;
  }

  const activeTab = () => pane.querySelector<HTMLElement>(tabSelector + '[data-active]');
  const source = activeTab();
  if (!source || source.dataset.tabId !== tree.tabId || source.hasAttribute('data-dirty')) {
    return;
  }

  const targetId = getFileTreeEditorTabId({ ...tree.selection, action: choice.action, params: choice.params });
  const existing = Array.from(workspace.querySelectorAll<HTMLElement>(tabSelector)).find(
    (tab) => tab.dataset.tabId === targetId,
  );
  if (existing && existing.closest(paneSelector) !== pane) {
    return selectInOtherPane(existing, fallback);
  }

  const dirty = () =>
    source.hasAttribute('data-dirty') ||
    !!existing?.hasAttribute('data-dirty') ||
    !!readFileDraft(serverUuid, choice.path);

  const open = () => {
    flushSync(() => {
      if (existing) {
        existing.querySelector<HTMLButtonElement>(selectButton)?.click();
        return;
      }

      dropEditor(source, tree.selection, choice);
    });
  };

  const closeSource = () => {
    if (pane.contains(source) && source.dataset.tabId === tree.tabId) {
      tree.onClose(tree.paneId, tree.tabId);
    }
  };

  switchTab(tree.tabId, targetId, () => activeTab()?.dataset.tabId, dirty, open, closeSource, fallback);
}
