import { faArrowDown, faArrowUp, faCodeBranch } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { ContextMenuItem } from '@/elements/overlays/ContextMenu.tsx';
import Button from '@/elements/buttons/Button.tsx';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useFileManager } from '@/providers/FileManagerProvider.tsx';
import { useFileManagerApi } from '@/stores/fileManager.ts';
import { useServerStore } from '@/stores/server.ts';
import { useFileToolsStore } from '../../../shared/stores/settings.ts';
import { useExtTranslations } from '../../../translations.ts';
import { type GitStatus, gitStatus } from '../api/api.ts';
import { useGitUi } from '../stores/store.ts';

export function GitToolbarButton() {
  const { t } = useExtTranslations();
  const server = useServerStore((state) => state.server.uuid);
  const enabled = useFileToolsStore((state) => state.settings.git.enabled);
  const canRead = useServerCan('files.read-content');
  const { directory, entries, invalidate } = useFileManager(
    useShallow((state) => ({
      directory: state.browsingDirectory,
      entries: state.browsingEntries.data,
      invalidate: state.invalidateFilemanager,
    })),
  );
  const opened = useGitUi((state) => state.opened);
  const [status, setStatus] = useState<GitStatus | null>(null);
  const hasGit = entries.some((entry) => entry.name === '.git');

  useEffect(() => {
    if (!enabled || !canRead || !hasGit || opened) {
      if (!hasGit) {
        setStatus(null);
      }

      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      gitStatus(server, directory, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) {
            setStatus(result.repo ? result : null);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setStatus(null);
          }
        });
    }, 400);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, canRead, hasGit, opened, server, directory]);

  if (!enabled || !canRead) {
    return null;
  }

  return (
    <Button
      variant='default'
      className='ft-git-button'
      leftSection={<FontAwesomeIcon icon={faCodeBranch} />}
      onClick={() => useGitUi.getState().open({ tab: status ? 'changes' : 'clone', directory, refresh: invalidate })}
    >
      {status ? (
        <span className='ft-git-button-label'>
          <span>{status.branch ?? status.head ?? t('git.title', {})}</span>
          {status.upstream && (status.ahead > 0 || status.behind > 0) && (
            <span className='ft-git-button-sync'>
              {status.ahead > 0 && (
                <>
                  <FontAwesomeIcon icon={faArrowUp} /> {status.ahead}
                </>
              )}
              {status.behind > 0 && (
                <>
                  <FontAwesomeIcon icon={faArrowDown} /> {status.behind}
                </>
              )}
            </span>
          )}
          {status.entries.length > 0 && (
            <span className='ft-git-button-changes'>{t('git.bar.changes', { count: status.entries.length })}</span>
          )}
        </span>
      ) : (
        t('git.title', {})
      )}
    </Button>
  );
}

export function CloneMenuItem({ items }: { items: ContextMenuItem[] }) {
  const { t } = useExtTranslations();
  const enabled = useFileToolsStore((state) => state.settings.git.enabled);
  const canRead = useServerCan('files.read-content');
  const fileManager = useFileManagerApi();
  const label = t('git.clone.menu', {});
  if (enabled && canRead && !items.some((item) => item.type === 'action' && item.label === label)) {
    items.push({
      type: 'action',
      icon: faCodeBranch,
      label,
      color: 'gray',
      onClick: () => {
        const { browsingDirectory, invalidateFilemanager } = fileManager.getState();
        useGitUi.getState().open({ tab: 'clone', directory: browsingDirectory, refresh: invalidateFilemanager });
      },
    });
  }

  return null;
}
