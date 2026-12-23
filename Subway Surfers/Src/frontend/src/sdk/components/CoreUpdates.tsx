import { Anchor, Group, Paper, Stack, Text } from '@mantine/core';
import { Link } from 'react-router';
import Button from '@/elements/buttons/Button.tsx';
import { CORE } from '../contract.ts';
import { useCoreUpdate } from '../hooks/useCoreUpdate.ts';
import { useInventory } from '../hooks/useInventory.ts';
import { CoreInstallButton } from './CoreInstallButton.tsx';

export function CoreUpdates({ home = false }: { home?: boolean }) {
  const queries = useInventory({ includeBuildStatus: home });
  const { canRead, canManage, status } = queries;
  const { installed, latest, update, state, canStage, message } = useCoreUpdate(queries);
  const latestVersion = latest.data?.version;

  if (!canRead || !installed) {
    return null;
  }
  if (!home) {
    if (!update) {
      return null;
    }

    return (
      <Anchor component={Link} to='/admin/tomaxikz-manager'>
        Extension Core {latestVersion} available · Open Manager
      </Anchor>
    );
  }

  return (
    <Paper withBorder p='md' mt='md'>
      <Stack gap='xs'>
        <Group justify='space-between'>
          <Text fw={600}>Extension Core {installed}</Text>
          <Button variant='subtle' loading={latest.isFetching} onClick={() => void latest.refetch()}>
            Check for updates
          </Button>
        </Group>
        <Text>{message}</Text>
        {update && canStage && (
          <CoreInstallButton
            label={`Update to ${latestVersion}`}
            packageName={CORE}
            expectedVersion={latestVersion}
            onStaged={() => void status.refetch()}
          />
        )}
        {state && state !== 'Ready' && <Text>{state}</Text>}
        {canManage && (state !== 'Ready' || update) && (
          <Anchor component={Link} to='/admin/extensions'>
            Manage rebuild and restart
          </Anchor>
        )}
      </Stack>
    </Paper>
  );
}
