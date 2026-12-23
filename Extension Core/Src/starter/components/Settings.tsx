import { useAdminCan } from '@/plugins/usePermissions.ts';

export const settingsPermission = 'extensions.read';

export function Settings() {
  const allowed = useAdminCan(settingsPermission);
  if (!allowed) {
    return null;
  }

  return <p>Example extension settings</p>;
}
