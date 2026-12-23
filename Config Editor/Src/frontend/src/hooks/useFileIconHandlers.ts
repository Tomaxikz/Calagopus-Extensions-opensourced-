import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { createFileManagerStore } from '@/stores/fileManager.ts';
import { useServerStore } from '@/stores/server.ts';
import type { ConfigFormat } from '../lib/types.ts';
import type { ConfigNodeProps } from '../types/configEditor.ts';
import { parentDirectory } from '../lib/configEditor.ts';

const MIME: Partial<Record<ConfigFormat, string>> = {
  yaml: 'application/yaml',
  json: 'application/json',
  toml: 'application/toml',
};

function fileMimeType(node: ConfigNodeProps): string {
  if (node.directory) {
    return 'inode/directory';
  }
  if (!node.format) {
    return 'text/plain';
  }

  return MIME[node.format] ?? 'text/plain';
}

export function useFileIconHandlers() {
  const server = useServerStore((state) => state.server);
  const queryClient = useQueryClient();

  const [store] = useState(() =>
    createFileManagerStore(
      {
        serverUuid: server.uuid,
        serverName: server.name,
        routeId: server.uuid,
        queryClient,
        directoryData: null,
      },
      { browsingDirectory: '/' },
    ),
  );

  return useCallback(
    (node: ConfigNodeProps, name: string): IconDefinition | null => {
      const handlers = window.extensionContext?.extensionRegistry?.pages?.server?.files?.fileIconHandlers ?? [];
      if (handlers.length === 0) {
        return null;
      }

      const now = new Date();
      const entry = {
        name,
        mode: node.directory ? 'drwxr-xr-x' : '-rw-r--r--',
        modeBits: node.directory ? '755' : '644',
        size: 0,
        sizePhysical: 0,
        editable: node.file,
        innerEditable: false,
        directory: node.directory,
        file: node.file,
        symlink: false,
        virtual: false,
        mime: fileMimeType(node),
        modified: now,
        created: now,
      };

      const context = { ...store.getState(), browsingDirectory: parentDirectory(node.path) };
      for (const handler of handlers) {
        try {
          const icon = handler(entry, context);
          if (icon && typeof icon === 'object' && 'prefix' in icon && 'iconName' in icon && !('$$typeof' in icon)) {
            return icon;
          }
        } catch {
          // A failing extension must not prevent the next icon handler or the built-in fallback.
          continue;
        }
      }

      return null;
    },
    [store],
  );
}
