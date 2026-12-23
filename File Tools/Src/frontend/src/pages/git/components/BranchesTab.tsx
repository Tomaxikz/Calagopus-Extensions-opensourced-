import { faCheck, faCodeBranch, faPlus } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useState } from 'react';
import Button from '@/elements/buttons/Button.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Text from '@/elements/typography/Text.tsx';
import type { GitContext } from '../types/git.ts';
import { useExtTranslations } from '../../../translations.ts';
import { type GitBranch, gitBranches, gitSwitch } from '../api/api.ts';

export default function BranchesTab({ ctx }: { ctx: GitContext }) {
  const { t } = useExtTranslations();
  const { server, repoPath, status, run, fail, changed, busy, canWrite } = ctx;
  const [branches, setBranches] = useState<GitBranch[] | null>(null);
  const [name, setName] = useState('');

  const load = useCallback(() => {
    gitBranches(server, repoPath)
      .then((result) => setBranches(result.branches))
      .catch((error) => {
        setBranches([]);
        fail(error);
      });
  }, [server, repoPath, fail]);

  useEffect(() => {
    if (status?.repo) {
      load();
    }
  }, [status?.repo, status?.branch, load]);

  if (!status?.repo) {
    return <Text c='dimmed'>{t('git.changes.notRepo', {})}</Text>;
  }

  const disabled = !canWrite || busy !== null;
  const known = new Set((branches ?? []).map((branch) => branch.name));
  const trimmed = name.trim();

  const switchTo = async (branch: string, create: boolean) => {
    const result = await run(
      'switch',
      () => gitSwitch(server, repoPath, branch, create),
      t('git.branches.switched', { branch }),
    );
    if (result) {
      setName('');
    }

    changed();
  };

  return (
    <div className='ft-git-branches'>
      <div className='ft-git-create'>
        <TextInput
          className='ft-git-grow'
          label={t('git.branches.newBranch', {})}
          placeholder={t('git.branches.newPlaceholder', {})}
          value={name}
          disabled={disabled}
          error={known.has(trimmed) ? t('git.branches.exists', {}) : undefined}
          onChange={(event) => setName(event.currentTarget.value)}
        />
        <Button
          leftSection={<FontAwesomeIcon icon={faPlus} />}
          loading={busy === 'switch'}
          disabled={disabled || !trimmed || known.has(trimmed)}
          onClick={() => switchTo(trimmed, true)}
        >
          {t('git.branches.create', {})}
        </Button>
      </div>

      {!branches ? (
        <Spinner.Centered />
      ) : (
        <div className='ft-git-branch-list'>
          {branches.map((branch) => (
            <div key={`${branch.remote}:${branch.name}`} className='ft-git-branch-row'>
              <FontAwesomeIcon icon={branch.current ? faCheck : faCodeBranch} />
              <Text className='ft-git-grow' fw={branch.current ? 600 : 400} truncate='end'>
                {branch.name}
              </Text>
              {branch.upstream && (
                <Text size='xs' c='dimmed'>
                  {branch.upstream}
                </Text>
              )}
              <Text size='xs' c='dimmed' ff='monospace'>
                {branch.commit}
              </Text>
              <Button
                size='compact-sm'
                variant='default'
                disabled={disabled || branch.current}
                onClick={() => switchTo(branch.remote ? branch.name.replace(/^[^/]+\//, '') : branch.name, false)}
              >
                {t('git.branches.switch', {})}
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
