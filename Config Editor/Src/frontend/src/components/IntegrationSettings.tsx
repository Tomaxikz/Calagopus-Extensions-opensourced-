import { useAdminCan } from '@/plugins/usePermissions.ts';
import { CoreNotice } from '../sdk/CoreNotice.tsx';
import { CoreUpdates } from '../sdk/CoreUpdates.tsx';

export const settingsPermission = 'extensions.*';

export function ManagerSettings() {
  if (!useAdminCan(settingsPermission)) {
    return null;
  }

  return (
    <>
      <p>Config Editor is connected to Tomaxikz Manager.</p>
      <CoreUpdates />
    </>
  );
}

export function CardSettings() {
  if (!useAdminCan(settingsPermission)) {
    return null;
  }

  return <CoreNotice packageName='dev.tomaxikz.configeditor' />;
}
