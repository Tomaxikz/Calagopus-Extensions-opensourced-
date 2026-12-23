import { useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import getAdminExtensions from '@/api/admin/extensions/getAdminExtensions.ts';
import getExtensionStatus from '@/api/admin/extensions/manage/getExtensionStatus.ts';
import { useAdminCan } from '@/plugins/usePermissions.ts';
import type { ExtensionInventory } from '../inventory.ts';

function managementIssue(error: unknown) {
  const status = isAxiosError(error) ? error.response?.status : undefined;

  if (status === 404 || status === 501) {
    return 'unsupported';
  }
  if (status === 401 || status === 403) {
    return 'forbidden';
  }
}

export function useInventory({ includeBuildStatus = true } = {}) {
  const canRead = useAdminCan('extensions.read');
  const canManage = useAdminCan('extensions.manage');

  const list = useQuery<ExtensionInventory>({
    queryKey: ['tomaxikz', 'inventory'],
    queryFn: getAdminExtensions,
    enabled: canRead,
    refetchInterval: 15000,
  });

  const managementEnabled = !!list.data && !list.data.managementDisabled;
  const status = useQuery({
    queryKey: ['tomaxikz', 'status'],
    queryFn: getExtensionStatus,
    enabled: includeBuildStatus && canManage && managementEnabled,
    retry: (attempt, error) => attempt < 1 && !managementIssue(error),
    refetchInterval: (query) => (managementIssue(query.state.error) ? false : 10000),
  });

  return { list, status, canRead, canManage, issue: managementIssue(status.error) };
}
