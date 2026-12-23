import type { AdminExtensionList } from '@/api/admin/extensions/getAdminExtensions.ts';
import type { ExtensionStatus } from '@/api/admin/extensions/manage/getExtensionStatus.ts';

// Panel added managementDisabled in 1.2.4 and failed in 1.2.7.
export type ExtensionInventory = Omit<AdminExtensionList, 'failed' | 'managementDisabled'> & {
  failed?: Record<string, string>;
  managementDisabled?: boolean;
};

export function health(id: string, list: ExtensionInventory, status: ExtensionStatus | undefined, registered: boolean) {
  const includesExtension = (items: { packageName: string }[] | undefined) =>
    items?.some((item) => item.packageName === id);

  if (includesExtension(status?.pendingExtensions)) {
    return 'Pending rebuild';
  }
  if (includesExtension(status?.removedExtensions)) {
    return 'Removal pending';
  }

  const disabled = list.disabled.includes(id);
  const pendingDisabled = list.pendingDisabled.includes(id);
  if (disabled !== pendingDisabled) {
    return 'Restart required';
  }
  if (disabled) {
    return 'Disabled';
  }
  if (list.failed && Object.hasOwn(list.failed, id)) {
    return 'Startup failed';
  }
  if (includesExtension(list.extensions)) {
    return registered ? 'Ready' : 'Settings not registered';
  }

  return 'Not installed';
}
