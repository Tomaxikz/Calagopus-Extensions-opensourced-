import type { ExtensionContext } from 'shared';
import { basename, dirname } from 'pathe';
import { FILE_EDITOR, hasPartLabel } from '../../parts/fileTools.ts';
import { getParts, type FileEditorPart, type Provided } from '../../sdk/parts.tsx';

export const action = 'ft-provider-editor';

export function editorUrl(server: string, path: string, params: Record<string, string>, provider?: string) {
  const search = new URLSearchParams({ ...params, directory: dirname(path), file: basename(path) });
  if (provider) {
    search.set('provider', provider);
  } else {
    search.delete('provider');
  }

  return `/server/${server}/files/${provider ? action : 'edit'}?${search}`;
}

export function matchParts(parts: Provided<FileEditorPart>[], path: string) {
  return parts.flatMap((part) => {
    try {
      if (!hasPartLabel(part)) {
        return [];
      }

      const { id, label, value } = part;
      if (value.matches(path) !== true) {
        return [];
      }

      return [{ id, label, component: value.component }];
    } catch {
      return [];
    }
  });
}

export function matchingEditors(ctx: ExtensionContext, path: string) {
  return matchParts(getParts(ctx, FILE_EDITOR), path);
}

export interface ForcedOpen {
  path: string;
  action: string;
  params: Record<string, string>;
}

let forced: ForcedOpen | undefined;

export function forcedOpen(path: string) {
  return forced?.path === path ? forced : undefined;
}

export function withForcedOpen(choice: ForcedOpen, run: () => void) {
  const previous = forced;
  forced = choice;

  try {
    run();
  } finally {
    forced = previous;
  }
}

export function dirtyFile(tabIds: ReadonlySet<string>, path: string) {
  for (const id of tabIds) {
    try {
      const tab = JSON.parse(id);
      if (!Array.isArray(tab) || typeof tab[0] !== 'string' || tab[0] === path) {
        return true;
      }
    } catch {
      return true;
    }
  }

  return false;
}

export function switchTab(
  sourceId: string,
  targetId: string,
  activeId: () => string | undefined,
  dirty: () => boolean,
  open: () => void,
  closeSource: () => void,
  fallback: () => void,
) {
  if (activeId() !== sourceId || dirty()) {
    return;
  }

  try {
    open();
  } catch {
    if (!dirty()) {
      fallback();
    }

    return;
  }

  const active = activeId();
  if (dirty()) {
    return;
  }

  if (active === targetId) {
    closeSource();
    return;
  }

  fallback();
}
