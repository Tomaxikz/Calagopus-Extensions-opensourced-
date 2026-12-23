import { useQuery } from '@tanstack/react-query';
import type { useInventory } from './useInventory.ts';
import { CORE } from '../contract.ts';
import { latestCore, newerCore } from '../coreRelease.ts';
import { health } from '../inventory.ts';

const LATEST_CORE_STALE_MS = 15 * 60 * 1000;
const LATEST_CORE_REFETCH_MS = 60 * 60 * 1000;

export function useCoreUpdate(
  queries: ReturnType<typeof useInventory>,
  options?: false | { refetchOnReturn?: boolean },
) {
  const refetchOnReturn = options !== false && (options?.refetchOnReturn ?? true);
  const { list, status, canRead, canManage } = queries;
  const installed = list.data?.extensions.find((extension) => extension.packageName === CORE)?.version;

  const latest = useQuery({
    queryKey: ['tomaxikz', 'latest-core'],
    queryFn: ({ signal }) => latestCore(signal),
    enabled: canRead && !!installed,
    staleTime: LATEST_CORE_STALE_MS,
    refetchInterval: LATEST_CORE_REFETCH_MS,
    refetchOnMount: refetchOnReturn,
    refetchOnWindowFocus: refetchOnReturn,
    retry: 1,
  });

  const state = list.data && health(CORE, list.data, status.data, true);
  const update = latest.isSuccess && newerCore(installed, latest.data.version);

  function canStageUpdate() {
    if (state !== 'Ready') {
      return false;
    }
    if (!canManage || list.data?.managementDisabled) {
      return false;
    }

    if (list.isError || status.isError || latest.isError) {
      return false;
    }
    if (!status.data) {
      return false;
    }

    return !status.data.isBuilding;
  }

  function updateMessage() {
    if (latest.isError) {
      return 'Could not reach GitHub to check for updates.';
    }
    if (!latest.data) {
      return 'Checking for updates';
    }
    if (update) {
      return `Version ${latest.data.version} is available.`;
    }

    return 'You are on the latest release.';
  }

  return { installed, latest, update, state, canStage: canStageUpdate(), message: updateMessage() };
}
