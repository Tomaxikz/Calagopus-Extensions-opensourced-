import { Alert, Anchor, Button, Code, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import setExtensionEnabled from '@/api/admin/extensions/setExtensionEnabled.ts';
import { axiosInstance, httpErrorToHuman } from '@/api/axios.ts';
import { CORE, CORE_ASSET } from './contract';
import { CoreInstallButton } from './CoreInstallButton';
import { health } from './inventory';
import { useInventory } from './useInventory';

// Mount only when registerSettings returned false.
export function CoreNotice({ packageName }: { packageName: string }) {
  const { list, status, canRead, canManage, issue } = useInventory();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [staged, setStaged] = useState(false);

  const state = list.data && health(CORE, list.data, status.data, false);
  const missing = state === 'Not installed';

  const auto = useQuery({
    queryKey: ['tomaxikz', 'core-bootstrap'],
    queryFn: async () => {
      const { data } = await axiosInstance.get<{ step: string; message: string; heavy: boolean }>(
        '/api/admin/extensions/' + encodeURIComponent(packageName) + '/core-archive/bootstrap',
      );
      return data;
    },
    enabled: canRead && missing,
    refetchInterval: 5000,
  });

  const downloading = auto.data?.step === 'downloading';
  const added = auto.data?.step === 'added';
  const failed = auto.data?.step === 'failed' ? auto.data.message : '';
  const showInstallOptions = missing && !staged && !downloading && !added;

  function canUpload() {
    if (!showInstallOptions || !canManage || list.data?.managementDisabled || list.isError) {
      return false;
    }
    if (issue || status.data?.isBuilding) {
      return false;
    }

    // A temporary status failure still allows manual installation with the warning below.
    return !!status.data || status.isError;
  }

  async function enable() {
    setBusy(true);

    try {
      await setExtensionEnabled(CORE, true);
      await list.refetch();
      setMessage('Core is enabled for the next panel restart.');
    } catch (err) {
      setMessage(httpErrorToHuman(err));
    } finally {
      setBusy(false);
    }
  }

  function statusMessage() {
    if (!canRead) {
      return 'Extension Core is unavailable. An extension administrator can check its status.';
    }
    if (list.isError) {
      return 'Could not read the installed extensions.';
    }
    if (!state) {
      return 'Checking Extension Core';
    }
    if (state === 'Settings not registered') {
      return 'Core is installed but its registration API is unavailable.';
    }
    if (!missing) {
      return state;
    }
    if (staged) {
      return 'Core was uploaded and the panel rebuild was requested.';
    }
    if (downloading) {
      return 'Downloading Extension Core';
    }
    if (added) {
      return auto.data?.heavy
        ? 'Extension Core was downloaded and the panel rebuild was requested.'
        : 'Extension Core was downloaded and added. Rebuild the panel to finish.';
    }

    return 'Extension Core is missing.';
  }

  let manageLabel = 'Manage panel extensions';
  if (state === 'Pending rebuild') {
    manageLabel = 'Review pending rebuild';
  } else if (state === 'Restart required') {
    manageLabel = 'Review panel restart';
  }

  return (
    <Alert title='Extension Core' mb='sm'>
      <Stack gap='xs'>
        <Text size='sm'>{statusMessage()}</Text>
        {canUpload() && (
          <CoreInstallButton
            label='Install Extension Core and rebuild'
            packageName={packageName}
            onStaged={() => {
              setStaged(true);
              void status.refetch();
            }}
          />
        )}
        {missing && added && !auto.data?.heavy && (
          <Text size='sm'>
            Run <Code>panel-rs extensions apply</Code> from the panel directory.
          </Text>
        )}
        {missing && failed && <Text size='sm'>The automatic download failed. {failed}</Text>}
        {showInstallOptions && (
          <>
            {issue === 'unsupported' && (
              <Text size='sm'>
                This panel does not offer web installation. On a source installation, download the archive and run{' '}
                <Code>panel-rs extensions add dev_tomaxikz_extensioncore.c7s.zip</Code> from the panel directory, then
                rebuild.
              </Text>
            )}
            {list.data?.managementDisabled && (
              <Text size='sm'>Web installation is disabled by the panel administrator.</Text>
            )}
            {issue === 'forbidden' && <Text size='sm'>The panel denied access to extension management.</Text>}
            {status.isError && !issue && (
              <Text size='sm'>Pending builds are unavailable. Check the panel before staging another copy.</Text>
            )}
            {status.data?.isBuilding && <Text size='sm'>A build is in progress.</Text>}
            <Anchor href={CORE_ASSET}>Download latest Extension Core archive</Anchor>
          </>
        )}
        {state === 'Disabled' && canManage && (
          <Button loading={busy} onClick={() => void enable()}>
            Enable Core
          </Button>
        )}
        {state === 'Startup failed' && <Text size='sm'>{list.data?.failed?.[CORE]}</Text>}
        {message && <Text role='status'>{message}</Text>}
        {canRead && (
          <Anchor component={Link} to='/admin/extensions'>
            {manageLabel}
          </Anchor>
        )}
      </Stack>
    </Alert>
  );
}
