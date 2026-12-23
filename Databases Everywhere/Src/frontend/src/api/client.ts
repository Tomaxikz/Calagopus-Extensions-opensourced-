import { axiosInstance } from '@/api/axios.ts';
import type {
  CreateDatabaseInput,
  DatabaseActivityHistory,
  DatabaseList,
  DatabasePowerAction,
  DatabaseRecord,
  DatabaseRuntimeInfo,
  DatabaseWebSocketChannel,
  DatabaseWebSocketToken,
  DbevInstanceStatusResponse,
  DeploymentMigrationResponse,
  DeploymentMode,
  ResetDatabasePasswordResponse,
} from '../types/databases.ts';
import { normalizeDatabaseActivityHistory } from './activityHistory.ts';
import { DBEV_LONG_MUTATION_TIMEOUT_MS, imageUpdatePayload } from './contracts/mutationContracts.ts';
import { serverBase, databaseBase } from './paths.ts';

export async function listDatabases(server: string): Promise<DatabaseList> {
  const { data } = await axiosInstance.get(serverBase(server));
  return data;
}

export async function createDatabase(server: string, input: CreateDatabaseInput): Promise<DatabaseRecord> {
  const { data } = await axiosInstance.post(serverBase(server), input);
  return data.database;
}

export async function getDatabase(server: string, database: string): Promise<DatabaseRecord> {
  const { data } = await axiosInstance.get(databaseBase(server, database));
  return data.database;
}

export async function deleteDatabase(server: string, database: string, reason: string): Promise<boolean> {
  const { data } = await axiosInstance.delete(databaseBase(server, database), { data: { reason } });
  return data.deferred === true;
}

export async function powerDatabase(
  server: string,
  database: string,
  action: DatabasePowerAction,
): Promise<Record<string, unknown>> {
  const { data } = await axiosInstance.post(`${databaseBase(server, database)}/power`, { action });
  return data.result;
}

export async function updateDatabaseImage(
  server: string,
  database: string,
  image: string,
  majorUpgrade: boolean,
  legacyPassword?: string,
): Promise<Record<string, unknown>> {
  const { data } = await axiosInstance.patch(
    `${databaseBase(server, database)}/image`,
    imageUpdatePayload(image, majorUpgrade, legacyPassword),
    { timeout: DBEV_LONG_MUTATION_TIMEOUT_MS },
  );
  return data.result;
}

export async function reconcileDatabase(server: string, database: string): Promise<Record<string, unknown>> {
  const { data } = await axiosInstance.post(`${databaseBase(server, database)}/reconcile`);
  return data.result;
}

export async function resetDatabasePassword(
  server: string,
  database: string,
  password: string,
): Promise<ResetDatabasePasswordResponse> {
  const { data } = await axiosInstance.patch(
    `${databaseBase(server, database)}/password`,
    { password },
    { timeout: DBEV_LONG_MUTATION_TIMEOUT_MS },
  );
  return data;
}

export async function startDeploymentMigration(
  server: string,
  database: string,
  targetMode: DeploymentMode,
  poolId?: string,
): Promise<DeploymentMigrationResponse> {
  const { data } = await axiosInstance.post(`${databaseBase(server, database)}/deployment-migrations`, {
    target_mode: targetMode,
    ...(targetMode === 'shared' ? { pool_id: poolId } : {}),
  });
  return data;
}

export async function getDeploymentMigration(server: string, database: string): Promise<DeploymentMigrationResponse> {
  const { data } = await axiosInstance.get(`${databaseBase(server, database)}/deployment-migrations`);
  return data;
}

export async function getDatabaseStatus(server: string, database: string): Promise<DbevInstanceStatusResponse> {
  const { data } = await axiosInstance.get(`${databaseBase(server, database)}/monitoring/status`);
  return data.result;
}

export async function getDatabaseRuntime(server: string, database: string): Promise<DatabaseRuntimeInfo> {
  const { data } = await axiosInstance.get(`${databaseBase(server, database)}/monitoring/instance`);
  return data.result;
}

export async function getDatabaseActivityHistory(server: string, database: string): Promise<DatabaseActivityHistory> {
  const { data } = await axiosInstance.get(`${databaseBase(server, database)}/monitoring/activity-history`);
  return normalizeDatabaseActivityHistory(data.result);
}

export async function mintDatabaseWebSocketToken(
  server: string,
  database: string,
  channel: DatabaseWebSocketChannel,
  instances?: string[],
  signal?: AbortSignal,
): Promise<DatabaseWebSocketToken> {
  const { data } = await axiosInstance.post(
    `${databaseBase(server, database)}/monitoring/ws-token`,
    {
      channel,
      instances,
    },
    { signal },
  );
  return data;
}
