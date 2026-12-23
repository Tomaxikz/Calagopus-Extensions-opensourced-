import { useAdminCan } from '@/plugins/usePermissions.ts';
import { CoreNotice } from '../../../sdk/CoreNotice.tsx';
import { CoreUpdates } from '../../../sdk/CoreUpdates.tsx';
import IconSettingsPage from './IconSettingsPage.tsx';

export const settingsRoutePermission = 'extensions.*';

function FileToolsSettings({ registered }: { registered: boolean }) {
  const canRead = useAdminCan([settingsRoutePermission, 'settings.read'], false);
  return (
    <>
      {!registered && <CoreNotice packageName='dev.tomaxikz.filetools' />}
      {registered && canRead && <CoreUpdates />}
      {canRead && <IconSettingsPage />}
    </>
  );
}

export function FallbackSettings() {
  return <FileToolsSettings registered={false} />;
}

export function ManagerSettings() {
  return <FileToolsSettings registered />;
}
