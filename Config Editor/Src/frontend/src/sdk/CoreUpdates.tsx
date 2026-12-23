import { Anchor, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { CORE } from './contract';
import { CoreInstallButton } from './CoreInstallButton';
import { latestCore, newerCore } from './coreRelease';
import { health } from './inventory';
import { useInventory } from './useInventory';

export function CoreUpdates({ home = false }: { home?: boolean }) {
  const { list, status, canRead, canManage } = useInventory({ includeBuildStatus: home });
  const installed = list.data?.extensions.find((extension) => extension.packageName === CORE)?.version;

  const latest = useQuery({
    queryKey: ['tomaxikz', 'latest-core'],
    queryFn: ({ signal }) => latestCore(signal),
    enabled: canRead && !!installed,
    staleTime: 15 * 60000,
    refetchInterval: 3600000,
    retry: 1,
  });

  if (!canRead || !installed) {
    return null;
  }

  // A failed refresh leaves the previous release in the query cache.
  const version = latest.isSuccess ? latest.data.version : undefined;
  const update = version && newerCore(installed, version);
  if (!home) {
    if (!update) {
      return null;
    }

    return (
      <Anchor component={Link} to='/admin/tomaxikz-manager'>
        Extension Core {version} available · Open Manager
      </Anchor>
    );
  }

  const state = list.data && health(CORE, list.data, status.data, true);
  const canStage =
    state === 'Ready' &&
    canManage &&
    !list.data?.managementDisabled &&
    !list.isError &&
    status.isSuccess &&
    !status.data.isBuilding;

  function updateMessage() {
    if (latest.isError) {
      return 'Could not check GitHub for the latest Core release. Select Check for updates to try again.';
    }
    if (!version) {
      return 'Checking for updates';
    }

    return update ? `Available version: ${version}` : 'You are running the latest release or newer.';
  }

  return (
    <Paper withBorder p='md' mt='md'>
      <Stack gap='xs'>
        <Group justify='space-between'>
          <strong>Extension Core {installed}</strong>
          <Button variant='subtle' loading={latest.isFetching} onClick={() => void latest.refetch()}>
            Check for updates
          </Button>
        </Group>
        <Text>{updateMessage()}</Text>
        {update && canStage && (
          <CoreInstallButton
            label={`Update to ${version}`}
            packageName={CORE}
            expectedVersion={version}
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
