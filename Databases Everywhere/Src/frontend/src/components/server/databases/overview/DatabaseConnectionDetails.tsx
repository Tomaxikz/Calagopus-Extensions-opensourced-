import { faCopy, faKey } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Group, SimpleGrid, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Card from '@/elements/data-display/Card.tsx';
import PasswordInput from '@/elements/input/PasswordInput.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { handleRawCopyToClipboard } from '@/lib/clipboard/copy.ts';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import { useServerStore } from '@/stores/server.ts';
import type { DatabaseRecord } from '../../../../types/databases.ts';
import { dbevQueryKeys } from '../../../../api/queryKeys.ts';
import { getDatabaseViaRoutes } from '../../../../api/tether.ts';
import { connectionAddress, databaseConnectionValues } from '../../../../server/databases/databasePresentation.ts';
import translations from '../../../../translations.ts';

function ConnectionField({
  label,
  value,
  secret = false,
  unavailable,
}: {
  label: string;
  value: string | null;
  secret?: boolean;
  unavailable: string;
}) {
  const { t } = translations.useTranslations();
  const { addToast } = useToast();
  const copy = value !== null && (
    <ActionIcon
      variant='subtle'
      size='sm'
      aria-label={`${t('common.copy', {})} ${label}`}
      onClick={() => handleRawCopyToClipboard(value, addToast)}
    >
      <FontAwesomeIcon icon={faCopy} />
    </ActionIcon>
  );
  return (
    <Stack gap={6} className='min-w-0'>
      <Group justify='space-between' wrap='nowrap'>
        <Text size='xs' fw={600} c='dimmed'>
          {label}
        </Text>
        {copy}
      </Group>
      {secret && value !== null ? (
        <PasswordInput aria-label={label} value={value} readOnly autoComplete='off' />
      ) : (
        <TextInput aria-label={label} value={value ?? unavailable} readOnly />
      )}
    </Stack>
  );
}

export function DatabaseConnectionFields({ database }: { database: DatabaseRecord }) {
  const { t } = translations.useTranslations();
  const canCredentials = useServerCan('databases-everywhere.credentials');
  const values = databaseConnectionValues(database, canCredentials);
  const qdrant = database.protocol === 'qdrant';
  const unavailable = t('common.unavailable', {});
  const secretUnavailable = canCredentials
    ? t('server.credentialUnavailable', {})
    : t('server.credentialsRequired', {});
  return (
    <Stack gap='lg'>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='lg'>
        {!qdrant && (
          <>
            <ConnectionField label={t('server.databaseName', {})} value={values.database} unavailable={unavailable} />
            <ConnectionField label={t('server.username', {})} value={values.username} unavailable={unavailable} />
            <ConnectionField label={t('server.connectionHost', {})} value={values.host} unavailable={unavailable} />
            <ConnectionField label={t('server.connectionPort', {})} value={values.port} unavailable={unavailable} />
          </>
        )}
        {qdrant && (
          <div className='sm:col-span-2'>
            <ConnectionField
              label={t('server.grpcEndpoint', {})}
              value={values.host && values.port ? connectionAddress(values.host, values.port) : null}
              unavailable={unavailable}
            />
          </div>
        )}
        <ConnectionField
          label={database.protocol === 'qdrant' ? t('server.apiKey', {}) : t('server.password', {})}
          value={values.password}
          secret
          unavailable={secretUnavailable}
        />
        <ConnectionField
          label={t('server.tls', {})}
          value={database.tls ? t('server.enabled', {}) : t('server.disabled', {})}
          unavailable={unavailable}
        />
      </SimpleGrid>
      <ConnectionField
        label={t('server.connectionUri', {})}
        value={values.uri}
        secret
        unavailable={secretUnavailable}
      />
      <ViaAddresses database={database} />
    </Stack>
  );
}

/** Extra addresses through public node-link forwards. Shown next to the direct address, never instead of it. */
function ViaAddresses({ database }: { database: DatabaseRecord }) {
  const { t } = translations.useTranslations();
  const server = useServerStore((state) => state.server);
  const routes = useQuery({
    queryKey: dbevQueryKeys.databaseVia(server.uuid, database.uuid),
    queryFn: () => getDatabaseViaRoutes(server.uuid, database.uuid),
    staleTime: 60_000,
  });
  if (!routes.data?.length) {
    return null;
  }
  const unavailable = t('common.unavailable', {});
  return (
    <Stack gap='xs'>
      <Text size='xs' fw={600} c='dimmed'>
        {t('server.viaAddresses', {})}
      </Text>
      {routes.data.map((route) => (
        <Stack key={`${route.entry_node}-${route.protocol}-${route.port}`} gap={4}>
          <ConnectionField
            label={t('server.via', { node: route.entry_node })}
            value={connectionAddress(route.host, route.port)}
            unavailable={unavailable}
          />
          <Text size='xs' c='dimmed'>
            {t('server.viaDescription', { node: route.entry_node })}
          </Text>
        </Stack>
      ))}
    </Stack>
  );
}

export default function DatabaseConnectionDetails({
  database,
  onRotate,
}: {
  database: DatabaseRecord;
  onRotate?: () => void;
}) {
  const { t } = translations.useTranslations();
  return (
    <Card p='lg'>
      <Stack gap='lg'>
        <div>
          <Text fw={600} size='md'>
            {t('server.connectionDetails', {})}
          </Text>
          <Text size='sm' c='dimmed' mt={4}>
            {t('server.credentialsDescription', {})}
          </Text>
        </div>
        <DatabaseConnectionFields database={database} />
        {onRotate && (
          <Group>
            <Button
              variant='default'
              leftSection={<FontAwesomeIcon icon={faKey} />}
              onClick={onRotate}
              disabled={!database.mutations_allowed}
            >
              {database.protocol === 'qdrant' ? t('server.resetApiKey', {}) : t('server.resetPassword', {})}
            </Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
}
