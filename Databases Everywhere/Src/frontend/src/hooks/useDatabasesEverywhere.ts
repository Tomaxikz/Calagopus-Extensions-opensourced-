import { useQuery } from '@tanstack/react-query';
import type { DatabaseList, DatabaseRecord } from '../types/databases.ts';
import { listDatabases } from '../api/client.ts';
import { dbevQueryKeys } from '../api/queryKeys.ts';

export function serverHasDatabasesEverywhere(server: { featureLimits?: Record<string, unknown> } | undefined) {
  const limits = server?.featureLimits;
  if (!limits) {
    return false;
  }

  return limits.databasesEverywhereAvailable === true || limits.databasesEverywhereInUse === true;
}

export function withCreatedDatabase(current: DatabaseList | undefined, database: DatabaseRecord) {
  if (!current) {
    return current;
  }

  const dedicatedAdded = database.deployment_mode === 'dedicated' ? 1 : 0;
  const sharedAdded = database.deployment_mode === 'shared' ? 1 : 0;
  return {
    ...current,
    database_usage: current.database_usage + 1,
    dedicated_database_usage: current.dedicated_database_usage + dedicatedAdded,
    shared_database_usage: current.shared_database_usage + sharedAdded,
    databases: [...current.databases, database],
  };
}

export function useDatabasesEverywhere(server: string, enabled: boolean) {
  return useQuery({
    queryKey: dbevQueryKeys.databaseList(server),
    queryFn: () => listDatabases(server),
    enabled: Boolean(server) && enabled,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
}
