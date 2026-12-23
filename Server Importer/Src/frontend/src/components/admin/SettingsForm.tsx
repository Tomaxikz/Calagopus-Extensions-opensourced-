import { SimpleGrid } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import TitleCard from '@/elements/data-display/TitleCard.tsx';
import NumberInput from '@/elements/input/NumberInput.tsx';
import Select from '@/elements/input/Select.tsx';
import Switch from '@/elements/input/Switch.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Group from '@/elements/layout/Group.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import { adminKeys, api, type Settings } from '../../api/importer.ts';
import { clamp } from '../../lib/format.ts';

const CHUNK_SIZES = ['32Ki', '64Ki', '128Ki', '255Ki'];

const NUMBER_LIMITS = {
  rclone_transfers: [1, 32],
  rclone_checkers: [1, 64],
  sftp_connections: [2, 64],
  sftp_concurrency: [1, 128],
  multi_thread_streams: [0, 16],
  token_ttl_minutes: [5, 240],
  stall_timeout_minutes: [2, 60],
} as const;

export default function SettingsForm({ initial }: { initial: Settings }) {
  const { addToast } = useToast();
  const queryClient = useQueryClient();

  const [settings, setSettings] = useState(initial);
  useEffect(() => setSettings(initial), [initial]);

  const save = useMutation({
    mutationFn: () =>
      api.saveAdminSettings({
        ...settings,
        container_image: settings.container_image.trim(),
        panel_url_override: settings.panel_url_override.trim(),
      }),
    onSuccess: async (saved) => {
      setSettings(saved);
      addToast('Settings saved', 'success');

      await queryClient.invalidateQueries({ queryKey: adminKeys });
    },

    onError: (error) => addToast(httpErrorToHuman(error), 'error'),
  });

  function numberInput(key: keyof typeof NUMBER_LIMITS, label: string, description?: string) {
    const [min, max] = NUMBER_LIMITS[key];

    return (
      <NumberInput
        label={label}
        description={description ?? `${min} to ${max}`}
        value={settings[key]}
        min={min}
        max={max}
        allowDecimal={false}
        allowNegative={false}
        clampBehavior='strict'
        onChange={(value) =>
          setSettings((current) => ({
            ...current,
            [key]: typeof value === 'number' ? clamp(value, min, max) : min,
          }))
        }
      />
    );
  }

  return (
    <Stack gap='md'>
      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <TitleCard title='General'>
          <Stack gap='md'>
            <Select
              label='Run connection tests and browsing from'
              description='The panel is faster. The node uses the same network path as imports'
              data={[
                { value: 'panel', label: 'Panel' },
                { value: 'node', label: 'Node' },
              ]}
              value={settings.probe_location}
              allowDeselect={false}
              onChange={(value) => {
                if (!value) {
                  return;
                }

                setSettings({ ...settings, probe_location: value === 'node' ? 'node' : 'panel' });
              }}
            />
            <TextInput
              label='Importer container image'
              description='Use an Alpine image. The importer installs missing tools with apk.'
              value={settings.container_image}
              onChange={(e) => setSettings({ ...settings, container_image: e.currentTarget.value })}
            />
            <TextInput
              label='Panel URL override'
              description='The install container uses this URL to reach the panel. Leave it blank to use the application URL.'
              value={settings.panel_url_override}
              onChange={(e) => setSettings({ ...settings, panel_url_override: e.currentTarget.value })}
              placeholder='https://panel.example.com'
            />
            <Switch
              checked={settings.allow_private_hosts}
              onChange={(e) => setSettings({ ...settings, allow_private_hosts: e.currentTarget.checked })}
              label='Allow private and loopback hosts'
              description='Lets users import from addresses inside your network. Only enable on trusted panels'
            />
          </Stack>
        </TitleCard>

        <TitleCard title='Transfers'>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            {numberInput('rclone_transfers', 'Parallel transfers')}
            {numberInput('rclone_checkers', 'Parallel checkers')}
            {numberInput('sftp_connections', 'SFTP connections', 'Keep it below the limit of the source server')}
            {numberInput('sftp_concurrency', 'SFTP concurrency')}
            <Select
              label='SFTP chunk size'
              description='Larger is faster on good links'
              data={CHUNK_SIZES}
              value={settings.sftp_chunk_size}
              onChange={(value) => {
                if (!value) {
                  return;
                }

                setSettings({ ...settings, sftp_chunk_size: value });
              }}
            />
            {numberInput('multi_thread_streams', 'Multi-thread streams', 'FTP only. 0 turns it off')}
            {numberInput('token_ttl_minutes', 'Job token lifetime', '5 to 240 minutes')}
            {numberInput('stall_timeout_minutes', 'Stall timeout', '2 to 60 minutes')}
          </SimpleGrid>
        </TitleCard>
      </SimpleGrid>

      <Group justify='flex-end'>
        <Button loading={save.isPending} onClick={() => save.mutate()}>
          Save
        </Button>
      </Group>
    </Stack>
  );
}
