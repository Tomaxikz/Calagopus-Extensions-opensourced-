import { faGithub } from '@fortawesome/free-brands-svg-icons';
import { faCodeBranch, faCopy } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import PasswordInput from '@/elements/input/PasswordInput.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { handleCopyToClipboard } from '@/lib/clipboard/copy.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import type { GitSettings } from '../../../shared/api/settings.ts';
import { useExtTranslations } from '../../../translations.ts';
import { type GitAdminState, getGitAdminState, saveGitClientSecret } from '../api/api.ts';

interface Props {
  value: GitSettings;
  canUpdate: boolean;
  onChange: (patch: Partial<GitSettings>) => void;
}

export default function GitSettingsCard({ value, canUpdate, onChange }: Props) {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const [admin, setAdmin] = useState<GitAdminState | null>(null);
  const [secret, setSecret] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getGitAdminState()
      .then(setAdmin)
      .catch((error) => addToast(httpErrorToHuman(error), 'error'));
  }, [addToast]);

  const storeSecret = async (next: string | null) => {
    setSaving(true);

    try {
      setAdmin(await saveGitClientSecret(next));
      setSecret('');
      addToast(t(next ? 'git.settings.secretSaved' : 'git.settings.secretRemoved', {}), 'success');
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <TitleCard title={t('git.settings.title', {})} icon={<FontAwesomeIcon icon={faCodeBranch} />}>
      <div className='ft-git-settings'>
        <TextInput
          label={t('git.settings.image', {})}
          description={t('git.settings.imageDescription', {})}
          value={value.container_image}
          disabled={!canUpdate}
          error={!/^[A-Za-z0-9._:/@-]{1,255}$/.test(value.container_image)}
          onChange={(event) => onChange({ container_image: event.currentTarget.value.trim() })}
        />

        <div className='ft-git-settings-oauth'>
          <Text fw={500}>
            <FontAwesomeIcon icon={faGithub} /> {t('git.settings.oauth', {})}
          </Text>
          <Text size='sm' c='dimmed'>
            {t('git.settings.oauthDescription', {})}
          </Text>
          {admin && (
            <TextInput
              readOnly
              label={t('git.settings.callback', {})}
              description={t('git.settings.callbackDescription', {})}
              value={admin.callback_url}
              rightSection={
                <Tooltip label={t('git.settings.copy', {})}>
                  <ActionIcon
                    variant='subtle'
                    color='gray'
                    onClick={handleCopyToClipboard(admin.callback_url, addToast)}
                  >
                    <FontAwesomeIcon icon={faCopy} />
                  </ActionIcon>
                </Tooltip>
              }
            />
          )}
          <TextInput
            label={t('git.settings.clientId', {})}
            value={value.github_client_id}
            disabled={!canUpdate}
            error={!/^[A-Za-z0-9._-]{0,128}$/.test(value.github_client_id)}
            onChange={(event) => onChange({ github_client_id: event.currentTarget.value.trim() })}
          />
          <PasswordInput
            label={t('git.settings.clientSecret', {})}
            description={t(admin?.has_client_secret ? 'git.settings.secretSet' : 'git.settings.secretUnset', {})}
            value={secret}
            autoComplete='new-password'
            disabled={!canUpdate}
            onChange={(event) => setSecret(event.currentTarget.value)}
          />
          {canUpdate && (
            <div className='ft-git-form-actions'>
              {admin?.has_client_secret && (
                <Button variant='default' color='red' loading={saving} onClick={() => storeSecret(null)}>
                  {t('git.settings.removeSecret', {})}
                </Button>
              )}
              <Button
                variant='default'
                loading={saving}
                disabled={secret.trim().length < 8}
                onClick={() => storeSecret(secret.trim())}
              >
                {t('git.settings.saveSecret', {})}
              </Button>
            </div>
          )}
        </div>
      </div>
    </TitleCard>
  );
}
