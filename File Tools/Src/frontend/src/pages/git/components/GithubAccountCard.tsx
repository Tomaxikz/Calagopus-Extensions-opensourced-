import { faGithub } from '@fortawesome/free-brands-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect } from 'react';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import { useFileToolsStore } from '../../../shared/stores/settings.ts';
import { useExtTranslations } from '../../../translations.ts';
import GithubConnection, { consumeOAuthResult } from './GithubConnection.tsx';

export default function GithubAccountCard() {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const enabled = useFileToolsStore((state) => state.settings.git.enabled);

  useEffect(() => {
    const result = consumeOAuthResult();
    if (!result) {
      return;
    }

    addToast(
      t(result === 'linked' ? 'git.account.oauthLinked' : 'git.account.oauthFailed', {}),
      result === 'linked' ? 'success' : 'error',
    );
  }, []);

  if (!enabled) {
    return null;
  }

  return (
    <TitleCard title={t('git.account.title', {})} icon={<FontAwesomeIcon icon={faGithub} />}>
      <GithubConnection />
    </TitleCard>
  );
}
