import {
  faCircleCheck,
  faCubes,
  faPuzzlePiece,
  faRotate,
  faTriangleExclamation,
} from '@fortawesome/free-solid-svg-icons';
import { Anchor, Badge, Switch, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { axiosInstance, httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import Card from '@/elements/data-display/Card.tsx';
import Icon from '@/elements/data-display/Icon.tsx';
import StatCard from '@/elements/data-display/StatCard.tsx';
import { useAdminCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import { feedUrl, getReleaseFeed } from '../api/releases.ts';
import { managerInventory } from '../managerInventory.ts';
import { dedicatedRoutesKey } from '../routes.tsx';
import { CORE, type Registration } from '../sdk/contract.ts';
import { CoreInstallButton } from '../sdk/CoreInstallButton.tsx';
import { useCoreUpdate } from '../sdk/CoreUpdates.tsx';
import { useInventory } from '../sdk/useInventory.ts';
import { ExtensionRow } from './ExtensionRow.tsx';

const FEED_INTERVAL = 60 * 60 * 1000;

function CoreCard({ queries }: { queries: ReturnType<typeof useInventory> }) {
  const { status, canManage } = queries;
  const { latest, update, canStage, message } = useCoreUpdate(queries, false);
  const latestVersion = latest.data?.version;

  return (
    <Card px='lg' py='md'>
      <div className='flex flex-col gap-2'>
        <div className='flex items-center justify-between gap-2'>
          <Title order={5}>Extension Core</Title>
          <Badge variant='outline' color={update ? 'yellow' : 'green'} className={latest.isSuccess ? '' : 'invisible'}>
            {update ? 'Update available' : 'Up to date'}
          </Badge>
        </div>
        <Text size='sm' c='dimmed' className='min-h-5'>
          {message}
        </Text>
        <div className='flex flex-wrap items-center gap-2'>
          <Button variant='default' size='xs' loading={latest.isFetching} onClick={() => void latest.refetch()}>
            Check for updates
          </Button>
          {update && canStage && (
            <CoreInstallButton
              label={`Update to ${latestVersion}`}
              packageName={CORE}
              expectedVersion={latestVersion}
              onStaged={() => void status.refetch()}
            />
          )}
          {update && !canStage && canManage && (
            <Anchor size='sm' component={Link} to='/admin/extensions'>
              Manage extensions
            </Anchor>
          )}
        </div>
      </div>
    </Card>
  );
}

function NavigationCard({ enabled }: { enabled: boolean }) {
  const canUpdate = useAdminCan('settings.update');
  const [saving, setSaving] = useState(false);
  const { addToast } = useToast();

  async function handleSave(value: boolean) {
    setSaving(true);

    try {
      await axiosInstance.put(`/api/admin/extensions/${CORE}/settings`, { [dedicatedRoutesKey]: value });
      window.location.reload();
    } catch (err) {
      addToast(httpErrorToHuman(err), 'error');
      setSaving(false);
    }
  }

  return (
    <Card px='lg' py='md'>
      <div className='flex flex-col gap-3'>
        <Title order={5}>Navigation</Title>
        <Switch
          label='Dedicated admin routes'
          description='Also show each extension as its own link in the admin sidebar.'
          checked={enabled}
          disabled={!canUpdate || saving}
          onChange={(event) => void handleSave(event.currentTarget.checked)}
        />
      </div>
    </Card>
  );
}

export function Home({ entries, enabled }: { entries: Registration[]; enabled: boolean }) {
  const queries = useInventory();
  const { list, status, canRead, canManage } = queries;

  const feed = useQuery({
    queryKey: ['tomaxikz', 'releases', feedUrl],
    enabled: canRead,
    staleTime: FEED_INTERVAL,
    refetchInterval: FEED_INTERVAL,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    retry: 1,
    queryFn: ({ signal }) => getReleaseFeed(signal),
  });

  const inventory = list.data;
  const loading = canRead && !inventory && !list.isError;
  const { items, coreVersion } = managerInventory(entries, inventory, status.data, feed.data?.packages);
  const ready = items.filter((item) => item.state === 'Ready').length;
  const attention = items.filter((item) => item.state && item.state !== 'Ready').length;
  const updates = items.filter((item) => item.update).length;

  let updateCount;
  if (updates === 1) {
    updateCount = '1 update';
  } else if (updates > 1) {
    updateCount = `${updates} updates`;
  }

  let note = '';
  if (list.isError) {
    note = 'Could not load the installed extensions.';
  } else if (queries.issue === 'unsupported') {
    note = 'This panel does not support web rebuilds.';
  } else if (queries.issue === 'forbidden') {
    note = 'The panel denied access to rebuild status.';
  } else if (status.isError) {
    note = 'Could not load rebuild status.';
  } else if (feed.isError) {
    note = 'The release feed could not be reached.';
  }

  function handleRefresh() {
    if (list.isEnabled) {
      void list.refetch();
    }
    if (status.isEnabled) {
      void status.refetch();
    }
    if (feed.isEnabled) {
      void feed.refetch();
    }
  }

  return (
    <div className='flex flex-col gap-4'>
      <div className='grid gap-4 sm:grid-cols-2 xl:grid-cols-4'>
        <StatCard icon={faCubes} label='Extensions' value={items.length} loading={loading} />
        <StatCard icon={faCircleCheck} label='Ready' value={ready} loading={loading} />
        <StatCard icon={faTriangleExclamation} label='Need attention' value={attention} loading={loading} />
        <StatCard
          icon={faPuzzlePiece}
          label='Core version'
          value={coreVersion ?? 'Unknown'}
          details={updateCount}
          loading={loading}
        />
      </div>
      <div className='grid items-start gap-4 xl:grid-cols-3'>
        <Card px='lg' py='md' className='xl:col-span-2'>
          <div className='flex items-center justify-between gap-2 pb-2'>
            <Title order={5}>Extensions</Title>
            <Button variant='subtle' size='xs' leftSection={<Icon icon={faRotate} />} onClick={handleRefresh}>
              Refresh
            </Button>
          </div>
          <div className='flex flex-col'>
            {items.map((item) => (
              <ExtensionRow key={item.id} item={item} canManage={canManage} failure={inventory?.failed?.[item.id]} />
            ))}
          </div>
          {note && (
            <Text size='xs' c='dimmed' className='border-t border-(--mantine-color-default-border) pt-2'>
              {note}
            </Text>
          )}
        </Card>
        <div className='flex flex-col gap-4'>
          <CoreCard queries={queries} />
          <NavigationCard enabled={enabled} />
        </div>
      </div>
    </div>
  );
}
