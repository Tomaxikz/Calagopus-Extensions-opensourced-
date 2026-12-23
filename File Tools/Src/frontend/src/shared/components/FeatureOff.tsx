import { faToggleOff } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Stack } from '@mantine/core';
import Text from '@/elements/typography/Text.tsx';
import { useExtTranslations } from '../../translations.ts';

export default function FeatureOff() {
  const { t } = useExtTranslations();
  return (
    <Stack align='center' gap='xs' py='xl'>
      <FontAwesomeIcon icon={faToggleOff} size='2x' />
      <Text fw={500}>{t('features.off', {})}</Text>
      <Text size='sm' c='dimmed'>
        {t('features.offText', {})}
      </Text>
    </Stack>
  );
}
