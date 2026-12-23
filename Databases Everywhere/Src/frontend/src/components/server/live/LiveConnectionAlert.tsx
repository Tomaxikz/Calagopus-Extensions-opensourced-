import { Text } from '@mantine/core';
import Alert from '@/elements/feedback/Alert.tsx';
import type { SocketConnectionState } from '../../../server/live/websocketConnection.ts';
import { socketAlertState } from '../../../server/live/socketStatus.ts';
import translations from '../../../translations.ts';

export default function LiveConnectionAlert({ state, error }: { state: SocketConnectionState; error: string | null }) {
  const { t } = translations.useTranslations();
  const alert = socketAlertState(state, error);
  if (!alert) {
    return null;
  }
  return (
    <Alert color={alert.color} title={t(`websocket.alert.${alert.title}`, {})}>
      {error}
      {!alert.automaticRetry && (
        <Text size='sm' mt='xs'>
          {t('websocket.retryStopped', {})}
        </Text>
      )}
    </Alert>
  );
}
