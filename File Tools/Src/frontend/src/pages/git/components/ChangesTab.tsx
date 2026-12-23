import {
  faArrowDown,
  faArrowUp,
  faCodeBranch,
  faCodeMerge,
  faRotateRight,
  faTrash,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import classNames from 'classnames';
import { useEffect, useRef, useState } from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Select from '@/elements/input/Select.tsx';
import TextArea from '@/elements/input/TextArea.tsx';
import ConfirmationModal from '@/elements/modals/ConfirmationModal.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import type { GitContext } from '../types/git.ts';
import { useExtTranslations } from '../../../translations.ts';
import {
  type GitDiff,
  type GitEntry,
  gitAbortMerge,
  gitCommit,
  gitDiff,
  gitDiscard,
  gitFetch,
  gitPull,
  gitPush,
} from '../api/api.ts';
import GitDiffView from './GitDiff.tsx';

function codeClass(entry: GitEntry) {
  if (entry.conflicted) {
    return 'ft-git-code-conflict';
  }

  switch (entry.code) {
    case 'A':
    case '?':
      return 'ft-git-code-added';
    case 'D':
      return 'ft-git-code-deleted';
    default:
      return 'ft-git-code-modified';
  }
}

export default function ChangesTab({ ctx }: { ctx: GitContext }) {
  const { t } = useExtTranslations();
  const { status, server, repoPath, run, changed, canWrite, busy, fail } = ctx;
  const [selected, setSelected] = useState<string | null>(null);
  const [diff, setDiff] = useState<GitDiff | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [pullMode, setPullMode] = useState<'merge' | 'ff'>('merge');
  const [discarding, setDiscarding] = useState<GitEntry | null>(null);
  const token = useRef(0);

  const entries = status?.entries ?? [];
  const selectedEntry = entries.find((entry) => entry.path === selected) ?? null;

  useEffect(() => {
    if (selected && !entries.some((entry) => entry.path === selected)) {
      setSelected(null);
      setDiff(null);
    }
  }, [entries, selected]);

  const open = (entry: GitEntry) => {
    setSelected(entry.path);
    setDiff(null);
    if (entry.path.endsWith('/')) {
      return;
    }

    const current = ++token.current;
    setDiffLoading(true);
    gitDiff(server, repoPath, entry.path)
      .then((result) => token.current === current && setDiff(result))
      .catch((error) => token.current === current && fail(error))
      .finally(() => token.current === current && setDiffLoading(false));
  };

  if (!status) {
    return null;
  }
  if (!status.repo) {
    return (
      <div className='ft-git-empty'>
        <Text c='dimmed'>{t('git.changes.notRepo', {})}</Text>
        <Button variant='default' onClick={() => ctx.setTab('clone')}>
          {t('git.changes.cloneHere', {})}
        </Button>
      </div>
    );
  }

  const disabled = !canWrite || busy !== null;
  const hasRemote = status.remote !== null;

  const sync = (key: string, task: () => Promise<{ output: string }>, success: string) =>
    run(key, task, success).then(() => changed());

  const commit = () =>
    run('commit', () => gitCommit(server, repoPath, message), t('git.changes.committed', {})).then((result) => {
      if (result) {
        setMessage('');
      }
      changed();
    });

  const discard = async () => {
    const entry = discarding;
    if (!entry) {
      return;
    }

    setDiscarding(null);
    await run('discard', () => gitDiscard(server, repoPath, entry.path));
    changed();
  };

  return (
    <div className='ft-git-changes'>
      <div className='ft-git-summary'>
        <div className='ft-git-branch'>
          <FontAwesomeIcon icon={faCodeBranch} />
          <Text fw={600}>{status.branch ?? t('git.changes.detached', { head: status.head ?? '' })}</Text>
          {status.upstream && (
            <Text size='sm' c='dimmed'>
              {status.upstream}
            </Text>
          )}
          {status.upstream && (
            <Text size='sm' c='dimmed'>
              <FontAwesomeIcon icon={faArrowUp} /> {status.ahead} <FontAwesomeIcon icon={faArrowDown} /> {status.behind}
            </Text>
          )}
        </div>
        {status.last && (
          <Text size='xs' c='dimmed' truncate='end'>
            {status.last.hash} {status.last.subject}
          </Text>
        )}
      </div>

      <div className='ft-git-actions'>
        <Button
          variant='default'
          loading={busy === 'fetch'}
          disabled={disabled || !hasRemote}
          onClick={() => sync('fetch', () => gitFetch(server, repoPath), t('git.changes.fetched', {}))}
        >
          {t('git.changes.fetch', {})}
        </Button>
        <Button
          variant='default'
          loading={busy === 'pull'}
          disabled={disabled || !hasRemote || status.detached}
          onClick={() => sync('pull', () => gitPull(server, repoPath, pullMode), t('git.changes.pulled', {}))}
        >
          {t('git.changes.pull', {})}
        </Button>
        <Select
          aria-label={t('git.changes.pullMode', {})}
          className='ft-git-pull-mode'
          allowDeselect={false}
          comboboxProps={{ withinPortal: false }}
          value={pullMode}
          disabled={disabled}
          data={[
            { value: 'merge', label: t('git.changes.pullMerge', {}) },
            { value: 'ff', label: t('git.changes.pullFastForward', {}) },
          ]}
          onChange={(value) => setPullMode(value === 'ff' ? 'ff' : 'merge')}
        />
        <Button
          variant='default'
          loading={busy === 'push'}
          disabled={disabled || !hasRemote || status.detached}
          onClick={() => sync('push', () => gitPush(server, repoPath), t('git.changes.pushed', {}))}
        >
          {t('git.changes.push', {})}
        </Button>
        <Tooltip label={t('git.refresh', {})}>
          <ActionIcon size='lg' variant='default' loading={ctx.loading} onClick={ctx.reload}>
            <FontAwesomeIcon icon={faRotateRight} />
          </ActionIcon>
        </Tooltip>
      </div>

      {!hasRemote && (
        <Text size='sm' c='dimmed'>
          {t('git.changes.noRemote', {})}
        </Text>
      )}

      {status.merging && (
        <div className='ft-git-note'>
          <FontAwesomeIcon icon={faCodeMerge} />
          <Text size='sm' className='ft-git-grow'>
            {t('git.changes.merging', {})}
          </Text>
          <Button
            size='compact-sm'
            variant='default'
            disabled={disabled}
            loading={busy === 'abort'}
            onClick={() =>
              run('abort', () => gitAbortMerge(server, repoPath), t('git.changes.aborted', {})).then(() => changed())
            }
          >
            {t('git.changes.abortMerge', {})}
          </Button>
        </div>
      )}

      <div className='ft-git-split'>
        <div className='ft-git-files'>
          {entries.length === 0 ? (
            <div className='ft-git-diff-empty'>{t('git.changes.clean', {})}</div>
          ) : (
            entries.map((entry) => (
              <div
                key={entry.path}
                className={classNames('ft-git-file', entry.path === selected && 'ft-git-file-active')}
              >
                <button type='button' className='ft-git-file-main' onClick={() => open(entry)}>
                  <span className={classNames('ft-git-code', codeClass(entry))}>{entry.code}</span>
                  <span className='ft-git-file-path' title={entry.path}>
                    {entry.path}
                  </span>
                </button>
                <Tooltip label={t('git.changes.discard', {})}>
                  <ActionIcon
                    size='sm'
                    variant='subtle'
                    color='red'
                    disabled={disabled}
                    onClick={() => setDiscarding(entry)}
                  >
                    <FontAwesomeIcon icon={entry.code === '?' ? faTrash : faXmark} />
                  </ActionIcon>
                </Tooltip>
              </div>
            ))
          )}
        </div>
        <GitDiffView
          file={selected}
          diff={diff}
          loading={diffLoading}
          directoryEntry={selectedEntry?.path.endsWith('/') ?? false}
        />
      </div>

      <div className='ft-git-commit'>
        <TextArea
          autosize
          minRows={2}
          maxRows={5}
          label={t('git.changes.message', {})}
          placeholder={t('git.changes.messagePlaceholder', {})}
          value={message}
          disabled={disabled}
          onChange={(event) => setMessage(event.currentTarget.value)}
        />
        <Button
          loading={busy === 'commit'}
          disabled={disabled || entries.length === 0 || !message.trim()}
          onClick={commit}
        >
          {t('git.changes.commit', { count: entries.length })}
        </Button>
      </div>

      <ConfirmationModal
        opened={discarding !== null}
        onClose={() => setDiscarding(null)}
        title={t('git.changes.discardTitle', {})}
        confirm={t('git.changes.discard', {})}
        onConfirmed={discard}
      >
        <Text size='sm'>{t('git.changes.discardConfirm', { file: discarding?.path ?? '' })}</Text>
      </ConfirmationModal>
    </div>
  );
}
