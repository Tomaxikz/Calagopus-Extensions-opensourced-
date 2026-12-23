import { Anchor, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { Link } from 'react-router';
import setExtensionEnabled from '@/api/admin/extensions/setExtensionEnabled.ts';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Code from '@/elements/typography/Code.tsx';
import { CORE, CORE_ASSET } from '../contract.ts';
import { useInventory } from '../hooks/useInventory.ts';
import { health } from '../inventory.ts';
import { CoreInstallButton } from './CoreInstallButton.tsx';

// Mount only when registerSettings returned false.
export function CoreNotice({ packageName }: { packageName: string }) {
  const { list, status, canRead, canManage, issue } = useInventory();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [staged, setStaged] = useState(false);

  const state = list.data && health(CORE, list.data, status.data, false);
  const missing = state === 'Not installed';

  function canUpload() {
    if (!missing || staged) {
      return false;
    }
    if (!canManage || list.data?.managementDisabled || list.isError) {
      return false;
    }
    if (issue || status.data?.isBuilding) {
      return false;
    }

    // A transient status error allows installation with the warning below.
    return !!status.data || status.isError;
  }

  async function handleEnable() {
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
    if (missing) {
      return staged ? 'Core was uploaded and the panel rebuild was requested.' : 'Extension Core is missing.';
    }

    return state;
  }

  let manageLabel = 'Manage panel extensions';
  if (state === 'Pending rebuild') {
    manageLabel = 'Review pending rebuild';
  }
  if (state === 'Restart required') {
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
        {missing && !staged && (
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
          <Button loading={busy} onClick={handleEnable}>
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
