import { Group, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import { AdminCan } from '@/elements/Can.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import Card from '@/elements/data-display/Card.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import NumberInput from '@/elements/input/NumberInput.tsx';
import Switch from '@/elements/input/Switch.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import { useAdminCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import type { ExtensionSettings } from '../../../types/databases.ts';
import { replicaProxyCapability } from '../../../admin/nodes/nodeRuntimeState.ts';
import { getExtensionSettings, listNodes, updateExtensionSettings } from '../../../api/admin.ts';
import { dbevQueryKeys } from '../../../api/queryKeys.ts';
import { setReplicaAvailability } from '../../../server/replicas/replicasAvailability.ts';
import translations from '../../../translations.ts';
import { StatusBadge } from '../../common.tsx';

const settingsKey = dbevQueryKeys.adminSettings();

export function ManagedSettings() {
  return <SettingsPage hideHeader />;
}

export function SettingsCard() {
  const { t } = translations.useTranslations();
  const query = useQuery({ queryKey: settingsKey, queryFn: getExtensionSettings, staleTime: 30_000 });

  return (
    <Stack gap='xs'>
      <Group justify='space-between'>
        <Text size='sm' c='dimmed'>
          {t('settings.cardSummary', {})}
        </Text>
        {!query.isPending && !query.error && <StatusBadge status={query.data?.enabled ? 'enabled' : 'paused'} />}
      </Group>
      {query.error && (
        <Text size='xs' c='red'>
          {httpErrorToHuman(query.error)}
        </Text>
      )}
    </Stack>
  );
}

export default function SettingsPage({ hideHeader = false }: { hideHeader?: boolean }) {
  const { t } = translations.useTranslations();
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: settingsKey, queryFn: getExtensionSettings });
  const canManage = useAdminCan('extensions.manage');
  const canReadNodes = useAdminCan('databases-everywhere-nodes.read');
  const nodes = useQuery({ queryKey: dbevQueryKeys.adminNodes(), queryFn: listNodes, enabled: canReadNodes });
  const [draft, setDraft] = useState<ExtensionSettings | null>(null);
  const form = draft ?? query.data;

  const mutation = useMutation({
    mutationFn: updateExtensionSettings,
    onSuccess: (settings, submitted) => {
      setDraft((current) => (current === submitted ? null : current));
      queryClient.setQueryData(settingsKey, settings);
      setReplicaAvailability(settings.replicas_enabled);
      addToast(t('settings.saved', {}), 'success');
    },

    onError: (error) => addToast(httpErrorToHuman(error), 'error'),
  });

  if (query.error && !form) {
    return <Alert color='red'>{httpErrorToHuman(query.error)}</Alert>;
  }
  if (!form) {
    return <Spinner.Centered />;
  }

  const set = <K extends keyof ExtensionSettings>(key: K, value: ExtensionSettings[K]) =>
    setDraft((current) => ({ ...(current ?? form), [key]: value }));

  return (
    <Stack>
      {!hideHeader && (
        <div>
          <Title order={3}>{t('settings.title', {})}</Title>
          <Text c='dimmed' size='sm'>
            {t('settings.subtitle', {})}
          </Text>
        </div>
      )}

      <Card>
        <Group justify='space-between' align='flex-start' wrap='nowrap'>
          <Switch
            disabled={!canManage}
            checked={form.enabled}
            onChange={(event) => set('enabled', event.currentTarget.checked)}
            label={t('settings.enabled', {})}
            description={t('settings.enabledDescription', {})}
          />
          <StatusBadge status={form.enabled ? 'enabled' : 'paused'} />
        </Group>
      </Card>

      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <TitleCard title={t('settings.connection', {})}>
          <Stack>
            <TextInput
              disabled={!canManage}
              label={t('settings.panelUrl', {})}
              description={t('settings.panelUrlDescription', {})}
              placeholder='https://panel.example.com'
              value={form.panel_url}
              onChange={(event) => set('panel_url', event.currentTarget.value)}
            />
            <NumberInput
              disabled={!canManage}
              label={t('settings.healthInterval', {})}
              description={t('settings.healthIntervalDescription', {})}
              min={60}
              max={3600}
              value={form.node_health_interval_seconds}
              onChange={(value) => set('node_health_interval_seconds', Number(value) || 300)}
            />
          </Stack>
        </TitleCard>

        <TitleCard title={t('settings.console', {})}>
          <Stack>
            <Switch
              disabled={!canManage}
              checked={form.raw_console_enabled}
              onChange={(event) => set('raw_console_enabled', event.currentTarget.checked)}
              label={t('settings.rawConsole', {})}
            />
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <NumberInput
                disabled={!canManage}
                label={t('settings.queryTimeout', {})}
                min={1}
                max={300}
                value={form.query_timeout_seconds}
                onChange={(value) => set('query_timeout_seconds', Number(value) || 1)}
              />
              <NumberInput
                disabled={!canManage}
                label={t('settings.maxRows', {})}
                min={1}
                max={5000}
                value={form.max_console_rows}
                onChange={(value) => set('max_console_rows', Number(value) || 1)}
              />
            </SimpleGrid>
          </Stack>
        </TitleCard>

        <TitleCard title={t('settings.replicas', {})}>
          <Stack>
            <Switch
              disabled={!canManage}
              checked={form.replicas_enabled}
              onChange={(event) => set('replicas_enabled', event.currentTarget.checked)}
              label={t('settings.replicasEnabled', {})}
              description={t('settings.replicasEnabledDescription', {})}
            />
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <NumberInput
                disabled={!canManage}
                label={t('settings.maxProxies', {})}
                min={1}
                max={100}
                value={form.max_proxies_per_server}
                onChange={(value) => set('max_proxies_per_server', Number(value) || 1)}
              />
              <NumberInput
                disabled={!canManage}
                label={t('settings.maxMembers', {})}
                min={1}
                max={64}
                value={form.max_members_per_proxy}
                onChange={(value) => set('max_members_per_proxy', Number(value) || 1)}
              />
            </SimpleGrid>
            <Switch
              disabled={!canManage}
              checked={form.allow_wipe_on_add}
              onChange={(event) => set('allow_wipe_on_add', event.currentTarget.checked)}
              label={t('settings.allowWipe', {})}
              description={t('settings.allowWipeDescription', {})}
            />
            <Switch
              disabled={!canManage}
              checked={form.allow_cross_node_members}
              onChange={(event) => set('allow_cross_node_members', event.currentTarget.checked)}
              label={t('settings.allowCrossNode', {})}
              description={t('settings.allowCrossNodeDescription', {})}
            />
            {canReadNodes && (
              <Stack gap={6}>
                <Text size='sm' fw={500}>
                  {t('settings.nodeSupport', {})}
                </Text>
                <Text size='xs' c='dimmed'>
                  {t('settings.nodeSupportDescription', {})}
                </Text>
                {nodes.error && (
                  <Text size='xs' c='red'>
                    {httpErrorToHuman(nodes.error)}
                  </Text>
                )}
                {(nodes.data ?? []).map((node) => {
                  const capability = nodes.error ? 'unknown' : replicaProxyCapability(node);
                  return (
                    <Group key={node.uuid} justify='space-between' wrap='nowrap' gap='xs'>
                      <Text size='sm' className='truncate'>
                        {node.name}
                      </Text>
                      <Badge color={capability === 'available' ? 'green' : 'gray'}>
                        {t(`admin.runtimeOverview.proxyCapability.${capability}`, {})}
                      </Badge>
                    </Group>
                  );
                })}
              </Stack>
            )}
          </Stack>
        </TitleCard>
      </SimpleGrid>

      <Group justify='flex-end'>
        <AdminCan action='extensions.manage' cantSave>
          <Button loading={mutation.isPending} onClick={() => mutation.mutate(form)}>
            {t('common.save', {})}
          </Button>
        </AdminCan>
      </Group>
    </Stack>
  );
}
