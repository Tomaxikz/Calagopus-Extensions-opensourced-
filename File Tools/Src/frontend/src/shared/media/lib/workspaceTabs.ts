import { join } from 'pathe';

interface StoredTab {
  directory?: string;
  file?: { name?: string };
  action?: string;
}

export function isEditorTabOpen(serverUuid: string, path: string, action: string) {
  try {
    const raw = localStorage.getItem(`file_tree_editor_workspace:${serverUuid}`);
    if (!raw) {
      return false;
    }

    const tabs = (JSON.parse(raw) as { tabs?: StoredTab[] }).tabs ?? [];
    return tabs.some((tab) => {
      const fileName = tab.file?.name;
      if (!tab.directory || !fileName) {
        return false;
      }

      return tab.action === action && join(tab.directory, fileName) === path;
    });
  } catch {
    return true;
  }
}
