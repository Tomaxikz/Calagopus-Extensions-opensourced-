import { faToggleOn } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import Switch from '@/elements/input/Switch.tsx';
import Text from '@/elements/typography/Text.tsx';
import { type Feature, type FileToolsSettings, features } from '../../../shared/api/settings.ts';
import { useExtTranslations } from '../../../translations.ts';

interface Props {
  value: FileToolsSettings['features'];
  gitEnabled: boolean;
  canUpdate: boolean;
  onChange: (patch: Partial<FileToolsSettings['features']>) => void;
  onGitChange: (enabled: boolean) => void;
}

export default function FeatureSettingsCard({ value, gitEnabled, canUpdate, onChange, onGitChange }: Props) {
  const { t } = useExtTranslations();

  return (
    <TitleCard title={t('features.title', {})} icon={<FontAwesomeIcon icon={faToggleOn} />}>
      <Text size='sm' c='dimmed' mb='md'>
        {t('features.description', {})}
      </Text>
      <div className='ft-feature-grid'>
        {features.map((feature: Feature) => (
          <Switch
            key={feature}
            label={t(`features.names.${feature}`, {})}
            description={t(`features.descriptions.${feature}`, {})}
            checked={value[feature]}
            disabled={!canUpdate || (feature === 'sprite' && !value.image)}
            onChange={(event) => onChange({ [feature]: event.currentTarget.checked })}
          />
        ))}
        <Switch
          label={t('features.names.git', {})}
          description={t('features.descriptions.git', {})}
          checked={gitEnabled}
          disabled={!canUpdate}
          onChange={(event) => onGitChange(event.currentTarget.checked)}
        />
      </div>
    </TitleCard>
  );
}
