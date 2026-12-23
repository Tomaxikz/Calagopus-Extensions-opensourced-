import { faLock, faSearch } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { join } from 'pathe';
import { useEffect, useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Switch from '@/elements/input/Switch.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import SegmentedControl from '@/elements/layout/SegmentedControl.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import type { GitContext } from '../types/git.ts';
import { useExtTranslations } from '../../../translations.ts';
import { type GithubRepo, type GithubState, getGithubState, gitClone, listGithubRepos } from '../api/api.ts';
import { useGitUi } from '../stores/store.ts';

export function repoFolderName(url: string) {
  const last = url.trim().replace(/\/+$/, '').split('/').pop() ?? '';
  return last.replace(/\.git$/i, '').replace(/[^A-Za-z0-9._-]/g, '');
}

export default function CloneTab({ ctx }: { ctx: GitContext }) {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const { server, directory, run, busy, canWrite } = ctx;
  const [source, setSource] = useState<'url' | 'github'>('url');
  const [url, setUrl] = useState('');
  const [branch, setBranch] = useState('');
  const [folder, setFolder] = useState('');
  const [folderEdited, setFolderEdited] = useState(false);
  const [shallow, setShallow] = useState(false);
  const [github, setGithub] = useState<GithubState | null>(null);
  const [repos, setRepos] = useState<GithubRepo[]>([]);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const request = useRef(0);

  useEffect(() => {
    getGithubState()
      .then(setGithub)
      .catch(() => setGithub({ enabled: false, oauth_available: false, account: null }));
  }, []);

  useEffect(() => {
    if (source !== 'github' || !github?.account) {
      return;
    }

    const current = ++request.current;
    const timer = window.setTimeout(
      () => {
        setLoadingRepos(true);
        listGithubRepos(1, search.trim())
          .then((result) => {
            if (request.current !== current) {
              return;
            }

            setRepos(result.repositories);
            setHasMore(result.has_more);
            setPage(1);
          })
          .catch((error) => request.current === current && addToast(httpErrorToHuman(error), 'error'))
          .finally(() => request.current === current && setLoadingRepos(false));
      },
      search ? 350 : 0,
    );

    return () => window.clearTimeout(timer);
  }, [source, github?.account, search, addToast]);

  const loadMore = () => {
    setLoadingRepos(true);
    listGithubRepos(page + 1, search.trim())
      .then((result) => {
        setRepos((current) => [...current, ...result.repositories]);
        setHasMore(result.has_more);
        setPage(result.page);
      })
      .catch((error) => addToast(httpErrorToHuman(error), 'error'))
      .finally(() => setLoadingRepos(false));
  };

  const updateUrl = (value: string) => {
    setUrl(value);
    if (!folderEdited) {
      setFolder(repoFolderName(value));
    }
  };

  const pick = (repo: GithubRepo) => {
    setUrl(repo.clone_url);
    setBranch('');
    setFolder(repo.full_name.split('/').pop() ?? '');
    setFolderEdited(false);
    setSource('url');
  };

  const cloneUrl = url.trim();
  const cloneFolder = folder.trim();
  const target = join(directory, cloneFolder);
  const ready = canWrite && busy === null && cloneUrl.length > 0 && cloneFolder.length > 0;

  const clone = () =>
    run(
      'clone',
      () =>
        gitClone(server, {
          url: cloneUrl,
          path: target,
          branch: branch.trim() || undefined,
          shallow,
        }),
      t('git.clone.done', {}),
    ).then((result) => {
      if (!result) {
        return;
      }

      const { refresh } = useGitUi.getState();
      refresh?.();
      useGitUi.getState().open({ tab: 'changes', directory: result.root, refresh: refresh ?? undefined });
    });

  return (
    <div className='ft-git-clone'>
      <SegmentedControl
        value={source}
        onChange={(value) => setSource(value as 'url' | 'github')}
        data={[
          { value: 'url', label: t('git.clone.fromUrl', {}) },
          { value: 'github', label: t('git.clone.fromGithub', {}) },
        ]}
      />

      {source === 'url' ? (
        <div className='ft-git-form'>
          <TextInput
            label={t('git.clone.url', {})}
            placeholder='https://github.com/owner/repo.git'
            value={url}
            onChange={(event) => updateUrl(event.currentTarget.value)}
          />
          <div className='ft-git-form-row'>
            <TextInput
              className='ft-git-grow'
              label={t('git.clone.branch', {})}
              description={t('git.clone.branchDescription', {})}
              value={branch}
              onChange={(event) => setBranch(event.currentTarget.value)}
            />
            <TextInput
              className='ft-git-grow'
              label={t('git.clone.folder', {})}
              description={t('git.clone.folderDescription', { path: target })}
              value={folder}
              onChange={(event) => {
                setFolder(event.currentTarget.value);
                setFolderEdited(true);
              }}
            />
          </div>
          <Switch
            label={t('git.clone.shallow', {})}
            description={t('git.clone.shallowDescription', {})}
            checked={shallow}
            onChange={(event) => setShallow(event.currentTarget.checked)}
          />
          <div className='ft-git-form-actions'>
            <Button loading={busy === 'clone'} disabled={!ready} onClick={clone}>
              {t('git.clone.clone', {})}
            </Button>
          </div>
        </div>
      ) : !github ? (
        <Spinner.Centered />
      ) : !github.account ? (
        <div className='ft-git-empty'>
          <Text c='dimmed'>{t('git.clone.needAccount', {})}</Text>
          <Button variant='default' onClick={() => ctx.setTab('account')}>
            {t('git.account.title', {})}
          </Button>
        </div>
      ) : (
        <div className='ft-git-form'>
          <TextInput
            leftSection={<FontAwesomeIcon icon={faSearch} />}
            placeholder={t('git.clone.search', {})}
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
          <div className='ft-git-repo-list'>
            {repos.map((repo) => (
              <button key={repo.full_name} type='button' className='ft-git-repo' onClick={() => pick(repo)}>
                <span className='ft-git-repo-name'>
                  {repo.private && <FontAwesomeIcon icon={faLock} />}
                  {repo.full_name}
                </span>
                {repo.description && <span className='ft-git-repo-description'>{repo.description}</span>}
              </button>
            ))}
            {loadingRepos && <Spinner.Centered />}
            {!loadingRepos && repos.length === 0 && (
              <Text size='sm' c='dimmed' ta='center'>
                {t('git.clone.noRepos', {})}
              </Text>
            )}
          </div>
          {hasMore && !loadingRepos && (
            <Button variant='default' onClick={loadMore}>
              {t('git.clone.loadMore', {})}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
