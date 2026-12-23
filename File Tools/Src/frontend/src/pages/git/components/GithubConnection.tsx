import { faGithub } from '@fortawesome/free-brands-svg-icons';
import { faArrowUpRightFromSquare, faKey, faLinkSlash } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import PasswordInput from '@/elements/input/PasswordInput.tsx';
import Anchor from '@/elements/typography/Anchor.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import { useExtTranslations } from '../../../translations.ts';
import { type GithubState, getGithubState, linkGithubToken, startGithubOAuth, unlinkGithub } from '../api/api.ts';

const OAUTH_PARAM = 'ft_github';
const NEW_TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=repo&description=Calagopus';
const TOKENS_URL = 'https://github.com/settings/tokens';

export function currentReturnPath() {
  const params = new URLSearchParams(window.location.search);
  params.delete(OAUTH_PARAM);
  const query = params.toString();
  return `${window.location.pathname}${query ? `?${query}` : ''}`;
}

export function consumeOAuthResult(): 'linked' | 'error' | null {
  const params = new URLSearchParams(window.location.search);
  const value = params.get(OAUTH_PARAM);
  if (value !== 'linked' && value !== 'error') {
    return null;
  }

  window.history.replaceState(window.history.state, '', currentReturnPath());

  return value;
}

interface Props {
  onChange?: () => void;
}

export default function GithubConnection({ onChange }: Props) {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const [state, setState] = useState<GithubState | null>(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState<'token' | 'oauth' | 'unlink' | null>(null);

  const load = useCallback(() => {
    getGithubState()
      .then(setState)
      .catch((error) => addToast(httpErrorToHuman(error), 'error'));
  }, [addToast]);

  useEffect(load, [load]);

  if (!state) {
    return <Spinner.Centered />;
  }
  if (!state.enabled) {
    return (
      <Text size='sm' c='dimmed'>
        {t('git.disabled', {})}
      </Text>
    );
  }

  const run = async (kind: 'token' | 'oauth' | 'unlink', task: () => Promise<void>) => {
    setBusy(kind);

    try {
      await task();
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const linkToken = () =>
    run('token', async () => {
      const account = await linkGithubToken(token.trim());
      setToken('');
      setState({ ...state, account });
      addToast(t('git.account.linked', { login: account.login }), 'success');
      onChange?.();
    });

  const connect = () =>
    run('oauth', async () => {
      window.location.assign(await startGithubOAuth(currentReturnPath()));
    });

  const unlink = () =>
    run('unlink', async () => {
      await unlinkGithub();
      setState({ ...state, account: null });
      addToast(t('git.account.unlinked', {}), 'success');
      onChange?.();
    });

  const account = state.account;

  return (
    <div className='ft-git-account'>
      {account ? (
        <div className='ft-git-account-row'>
          {account.avatar_url ? (
            <img className='ft-git-avatar' src={account.avatar_url} alt='' />
          ) : (
            <FontAwesomeIcon icon={faGithub} size='2x' />
          )}
          <div className='ft-git-grow'>
            <Text fw={500}>{account.login}</Text>
            <Text size='xs' c='dimmed'>
              {t(account.method === 'oauth' ? 'git.account.viaOAuth' : 'git.account.viaToken', {})}
            </Text>
          </div>
          <Button
            variant='default'
            color='red'
            loading={busy === 'unlink'}
            leftSection={<FontAwesomeIcon icon={faLinkSlash} />}
            onClick={unlink}
          >
            {t('git.account.unlink', {})}
          </Button>
        </div>
      ) : (
        <Text size='sm' c='dimmed'>
          {t('git.account.notLinked', {})}
        </Text>
      )}

      {state.oauth_available && (
        <Button
          variant='default'
          loading={busy === 'oauth'}
          leftSection={<FontAwesomeIcon icon={faGithub} />}
          onClick={connect}
        >
          {t(account ? 'git.account.reconnect' : 'git.account.connect', {})}
        </Button>
      )}

      <div className='ft-git-token'>
        <PasswordInput
          label={t('git.account.token', {})}
          description={t('git.account.tokenDescription', {})}
          value={token}
          autoComplete='off'
          onChange={(event) => setToken(event.currentTarget.value)}
        />
        <Button
          leftSection={<FontAwesomeIcon icon={faKey} />}
          loading={busy === 'token'}
          disabled={token.trim().length < 8}
          onClick={linkToken}
        >
          {t('git.account.linkToken', {})}
        </Button>
      </div>
      <div className='ft-git-token-links'>
        <Anchor size='sm' href={NEW_TOKEN_URL} target='_blank' rel='noopener noreferrer'>
          {t('git.account.createToken', {})} <FontAwesomeIcon icon={faArrowUpRightFromSquare} size='xs' />
        </Anchor>
        <Anchor size='sm' href={TOKENS_URL} target='_blank' rel='noopener noreferrer'>
          {t('git.account.yourTokens', {})} <FontAwesomeIcon icon={faArrowUpRightFromSquare} size='xs' />
        </Anchor>
      </div>
    </div>
  );
}
