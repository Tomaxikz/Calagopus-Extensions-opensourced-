import { faChartColumn, faGear } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import { AdminCan } from '@/elements/Can.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Tabs from '@/elements/layout/Tabs.tsx';
import { adminKeys, api } from '../api/importer.ts';
import { CoreNotice } from '../sdk/CoreNotice';
import { CoreUpdates } from '../sdk/CoreUpdates';
import { PartBoundary } from '../sdk/parts.tsx';
import SettingsForm from './admin/SettingsForm.tsx';
import UsageOverview from './admin/UsageOverview.tsx';

function AdminPage() {
  const [tab, setTab] = useState<string | null>('settings');

  const settings = useQuery({
    queryKey: [...adminKeys, 'settings'],
    queryFn: ({ signal }) => api.adminSettings(signal),
    retry: false,
  });

  let settingsContent;
  if (settings.error) {
    settingsContent = <Alert color='red'>{httpErrorToHuman(settings.error)}</Alert>;
  } else if (settings.data) {
    settingsContent = <SettingsForm initial={settings.data} />;
  } else {
    settingsContent = <Spinner.Centered />;
  }

  return (
    <Tabs value={tab} onChange={setTab} keepMounted={false}>
      <Tabs.List>
        <Tabs.Tab value='settings' leftSection={<FontAwesomeIcon icon={faGear} />}>
          Settings
        </Tabs.Tab>
        <Tabs.Tab value='usage' leftSection={<FontAwesomeIcon icon={faChartColumn} />}>
          Usage
        </Tabs.Tab>
      </Tabs.List>
      <Tabs.Panel value='settings' pt='lg'>
        {settingsContent}
      </Tabs.Panel>
      <Tabs.Panel value='usage' pt='lg'>
        <UsageOverview />
      </Tabs.Panel>
    </Tabs>
  );
}

export default function AdminServerImporter({ showCoreNotice = false }: { showCoreNotice?: boolean } = {}) {
  return (
    <AdminCan
      action='extensions.manage'
      renderOnCant={<Alert color='yellow'>Requires extension management permission.</Alert>}
    >
      <PartBoundary>
        {showCoreNotice ? <CoreNotice packageName='dev.tomaxikz.serverimporter' /> : <CoreUpdates />}
      </PartBoundary>
      <AdminPage />
    </AdminCan>
  );
}

export function ImporterSettingsWithNotice() {
  return <AdminServerImporter showCoreNotice />;
}
