import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import Button from '@/elements/buttons/Button.tsx';
import Tabs from '@/elements/layout/Tabs.tsx';
import { Modal } from '@/elements/modals/Modal.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import { useServerStore } from '@/stores/server.ts';
import type { GitContext } from '../types/git.ts';
import { useFileToolsStore } from '../../../shared/stores/settings.ts';
import { useExtTranslations } from '../../../translations.ts';
import { describeFailure, type GitFailure, type GitStatus, gitStatus } from '../api/api.ts';
import { type GitTab, useGitUi } from '../stores/store.ts';
import BranchesTab from './BranchesTab.tsx';
import ChangesTab from './ChangesTab.tsx';
import CloneTab from './CloneTab.tsx';
import GithubConnection, { consumeOAuthResult } from './GithubConnection.tsx';

const AUTH_CODES = ['auth', 'repo_not_found'];

export default function GitModal() {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const server = useServerStore((state) => state.server.uuid);
  const enabled = useFileToolsStore((state) => state.settings.git.enabled);
  const canRead = useServerCan('files.read-content');
  const canWrite = useServerCan(['files.create', 'files.update'], false);

  const { opened, tab, directory, revision, refresh, close, setTab } = useGitUi(
    useShallow((state) => ({
      opened: state.opened,
      tab: state.tab,
      directory: state.directory,
      revision: state.revision,
      refresh: state.refresh,
      close: state.close,
      setTab: state.setTab,
    })),
  );

  const [status, setStatus] = useState<GitStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<GitFailure | null>(null);
  const token = useRef(0);

  useEffect(() => {
    const result = consumeOAuthResult();
    if (!result) {
      return;
    }

    addToast(
      t(result === 'linked' ? 'git.account.oauthLinked' : 'git.account.oauthFailed', {}),
      result === 'linked' ? 'success' : 'error',
    );
    const target = new URLSearchParams(window.location.search).get('directory') ?? '/';
    useGitUi.getState().open({ tab: 'account', directory: target });
  }, []);

  const load = useCallback(() => {
    const current = ++token.current;
    setLoading(true);
    gitStatus(server, directory)
      .then((result) => {
        if (token.current === current) {
          setStatus(result);
        }
      })
      .catch((error) => {
        if (token.current !== current) {
          return;
        }

        setStatus(null);
        setFailure(describeFailure(error));
      })
      .finally(() => {
        if (token.current === current) {
          setLoading(false);
        }
      });
  }, [server, directory]);

  useEffect(() => {
    if (!opened || !canRead || !enabled) {
      return;
    }

    setFailure(null);
    load();
  }, [opened, revision, canRead, enabled, load]);

  const changeTab = useCallback(
    (next: GitTab) => {
      setFailure(null);
      setTab(next);
    },
    [setTab],
  );

  const fail = useCallback((error: unknown) => setFailure(describeFailure(error)), []);

  const run = useCallback(
    async <T,>(key: string, task: () => Promise<T>, success?: string) => {
      setBusy(key);
      setFailure(null);

      try {
        const result = await task();
        if (success) {
          addToast(success, 'success');
        }

        return result;
      } catch (error) {
        setFailure(describeFailure(error));
        return undefined;
      } finally {
        setBusy(null);
      }
    },
    [addToast],
  );

  const changed = useCallback(() => {
    refresh?.();
    load();
  }, [refresh, load]);

  const ctx: GitContext = useMemo(
    () => ({
      server,
      directory,
      repoPath: status?.repo ? status.root : directory,
      status,
      loading,
      busy,
      canWrite,
      failure,
      run,
      fail,
      reload: load,
      changed,
      setTab: changeTab,
    }),
    [server, directory, status, loading, busy, canWrite, failure, run, fail, load, changed, changeTab],
  );

  if (!enabled || !canRead) {
    return null;
  }

  const isRepo = status?.repo === true;
  const title = isRepo ? t('git.titleRepo', { path: status.root }) : t('git.title', {});

  return (
    <Modal opened={opened} onClose={close} title={title} size='min(1100px, 95vw)'>
      <div className='ft-git-modal'>
        {failure && (
          <div className='ft-git-note ft-git-note-error'>
            <div className='ft-git-grow'>
              <Text size='sm' className='ft-git-pre'>
                {failure.message}
              </Text>
              {failure.conflicts.length > 0 && (
                <ul className='ft-git-conflicts'>
                  {failure.conflicts.map((file) => (
                    <li key={file}>{file}</li>
                  ))}
                </ul>
              )}
            </div>
            {AUTH_CODES.includes(failure.code) && (
              <Button size='compact-sm' variant='default' onClick={() => changeTab('account')}>
                {t('git.account.title', {})}
              </Button>
            )}
          </div>
        )}
        <Tabs value={tab} onChange={(value) => value && changeTab(value as GitTab)}>
          <Tabs.List>
            <Tabs.Tab value='changes'>{t('git.tabs.changes', {})}</Tabs.Tab>
            <Tabs.Tab value='branches' disabled={!isRepo}>
              {t('git.tabs.branches', {})}
            </Tabs.Tab>
            <Tabs.Tab value='clone'>{t('git.tabs.clone', {})}</Tabs.Tab>
            <Tabs.Tab value='account'>{t('git.tabs.account', {})}</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value='changes' pt='md'>
            {status ? (
              <ChangesTab ctx={ctx} />
            ) : loading ? (
              <div className='ft-git-diff-empty'>{t('git.loading', {})}</div>
            ) : null}
          </Tabs.Panel>
          <Tabs.Panel value='branches' pt='md'>
            <BranchesTab ctx={ctx} />
          </Tabs.Panel>
          <Tabs.Panel value='clone' pt='md'>
            <CloneTab ctx={ctx} />
          </Tabs.Panel>
          <Tabs.Panel value='account' pt='md'>
            <GithubConnection />
          </Tabs.Panel>
        </Tabs>
      </div>
    </Modal>
  );
}
