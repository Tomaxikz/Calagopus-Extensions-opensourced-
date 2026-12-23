import { axiosInstance } from '@/api/axios.ts';
import type {
  AcceptedTransfer,
  DatabaseBackupContents,
  DatabaseBackupList,
  DatabaseProtocol,
  DumpInspection,
  RemoteImportSource,
  StagedUploadList,
  TemporaryUploadRecord,
  TransferSelection,
} from '../types/databases.ts';
import { parseBackupContents, parseDumpInspection } from './contracts/dbevResponseParsers.ts';
import { acceptedTransfer, exportRequestPayload, uploadImportPayload } from './contracts/mutationContracts.ts';
import { normalizeDatabaseBackups } from './normalizers.ts';
import { databaseBase } from './paths.ts';

const transferBase = (server: string, database: string) => `${databaseBase(server, database)}/transfers`;

export async function queueExport(
  server: string,
  database: string,
  protocol: DatabaseProtocol,
  archiveFormat?: string,
  selection?: TransferSelection,
): Promise<AcceptedTransfer> {
  const response = await axiosInstance.post(
    `${transferBase(server, database)}/export`,
    exportRequestPayload(protocol, archiveFormat, selection),
  );
  return acceptedTransfer(response.data.result, response.headers.location);
}

export async function queueArtifactImport(
  server: string,
  database: string,
  artifactId: string,
  mode: 'merge' | 'wipe',
  archiveFormat?: string,
  selection?: TransferSelection,
): Promise<AcceptedTransfer> {
  const response = await axiosInstance.post(`${transferBase(server, database)}/import`, {
    source: {
      type: 'artifact',
      artifact_id: artifactId,
      archive_format: archiveFormat || undefined,
    },
    mode,
    selection,
  });
  return acceptedTransfer(response.data.result, response.headers.location);
}

export async function queueRemoteImport(
  server: string,
  database: string,
  source: RemoteImportSource,
  mode: 'merge' | 'wipe',
  selection?: TransferSelection,
): Promise<AcceptedTransfer> {
  const response = await axiosInstance.post(`${transferBase(server, database)}/import`, {
    source,
    mode,
    selection,
  });
  return acceptedTransfer(response.data.result, response.headers.location);
}

export async function getTransferJobs(server: string, database: string, status?: string): Promise<unknown> {
  const { data } = await axiosInstance.get(`${transferBase(server, database)}/jobs`, {
    params: { status: status || undefined, limit: 100 },
  });
  return data.result;
}

export async function retryTransferJob(server: string, database: string, job: string): Promise<unknown> {
  const { data } = await axiosInstance.post(`${transferBase(server, database)}/jobs/${encodeURIComponent(job)}/retry`);
  return data.result;
}

export async function getArtifacts(server: string, database: string): Promise<unknown> {
  const { data } = await axiosInstance.get(`${transferBase(server, database)}/artifacts`);
  return data.result;
}

export async function getStagedUploads(server: string, database: string): Promise<StagedUploadList> {
  const { data } = await axiosInstance.get(`${transferBase(server, database)}/uploads`);
  return data;
}

export async function uploadStagedDump(
  server: string,
  database: string,
  file: File,
  options: {
    sha256?: string;
    signal?: AbortSignal;
    onProgress?: (loaded: number, total: number) => void;
  } = {},
): Promise<TemporaryUploadRecord> {
  const { data } = await axiosInstance.post(`${transferBase(server, database)}/uploads`, file, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Calagopus-CSRF': 'dbev-upload-v1',
      'X-Calagopus-Upload-Filename': encodeURIComponent(file.name),
      ...(options.sha256 ? { 'X-Calagopus-Upload-SHA256': options.sha256 } : {}),
    },
    signal: options.signal,
    timeout: 0,
    onUploadProgress: (event) => options.onProgress?.(event.loaded, event.total ?? file.size),
  });
  return data.upload;
}

export async function deleteStagedUpload(
  server: string,
  database: string,
  upload: string,
  source: 'upload' | 'staged' = 'upload',
): Promise<void> {
  await axiosInstance.delete(`${transferBase(server, database)}/uploads/${encodeURIComponent(upload)}`, {
    headers: { 'X-Calagopus-CSRF': 'dbev-upload-v1' },
    params: source === 'staged' ? { source: 'legacy' } : undefined,
  });
}

export async function inspectTemporaryUpload(
  server: string,
  database: string,
  upload: string,
): Promise<DumpInspection> {
  const { data } = await axiosInstance.post(
    `${transferBase(server, database)}/uploads/${encodeURIComponent(upload)}/catalog`,
    {},
    { headers: { 'X-Calagopus-CSRF': 'dbev-upload-v1' } },
  );
  return parseDumpInspection(data);
}

export async function getTemporaryUploadCatalog(
  server: string,
  database: string,
  upload: string,
): Promise<DumpInspection> {
  const { data } = await axiosInstance.get(
    `${transferBase(server, database)}/uploads/${encodeURIComponent(upload)}/catalog`,
  );
  return parseDumpInspection(data);
}

export async function queueUploadImport(
  server: string,
  database: string,
  uploadId: string,
  mode: 'merge' | 'wipe',
  sourceDatabase?: string,
): Promise<AcceptedTransfer> {
  const response = await axiosInstance.post(
    `${transferBase(server, database)}/import`,
    uploadImportPayload(uploadId, mode, sourceDatabase),
    {
      headers: { 'X-Calagopus-CSRF': 'dbev-upload-v1' },
    },
  );
  return acceptedTransfer(response.data.result, response.headers.location);
}

export async function deleteArtifact(server: string, database: string, artifact: string): Promise<void> {
  await axiosInstance.delete(`${transferBase(server, database)}/artifacts/${encodeURIComponent(artifact)}`);
}

export async function applyArtifactRetention(
  server: string,
  database: string,
  keepLatest?: number,
  maxAgeDays?: number,
): Promise<DatabaseBackupContents> {
  const { data } = await axiosInstance.post(`${transferBase(server, database)}/artifacts/retention`, {
    keep_latest: keepLatest,
    max_age_days: maxAgeDays,
  });
  return data.result;
}

export async function getBackups(server: string, database: string): Promise<DatabaseBackupList> {
  const { data } = await axiosInstance.get(`${transferBase(server, database)}/backups`);
  const usage = Number(data.backup_usage);
  const limit = Number(data.backup_limit);
  return {
    backups: normalizeDatabaseBackups(data.result),
    backup_usage: Number.isFinite(usage) && usage >= 0 ? usage : 0,
    backup_limit: Number.isFinite(limit) && limit >= 0 ? limit : 0,
  };
}

export async function createBackup(server: string, database: string): Promise<unknown> {
  const { data } = await axiosInstance.post(`${transferBase(server, database)}/backups`);
  return data.result;
}

export async function getBackupContents(
  server: string,
  database: string,
  backup: string,
  object?: string,
  offset = 0,
): Promise<DatabaseBackupContents> {
  const { data } = await axiosInstance.get(
    `${transferBase(server, database)}/backups/${encodeURIComponent(backup)}/contents`,
    { params: { object: object || undefined, offset, limit: 100 } },
  );
  return parseBackupContents(data.result);
}

export async function restoreBackup(
  server: string,
  database: string,
  backup: string,
  reason: string,
): Promise<unknown> {
  const { data } = await axiosInstance.post(
    `${transferBase(server, database)}/backups/${encodeURIComponent(backup)}/restore`,
    { reason },
  );
  return data.result;
}

export async function deleteBackup(server: string, database: string, backup: string): Promise<void> {
  await axiosInstance.delete(`${transferBase(server, database)}/backups/${encodeURIComponent(backup)}`);
}

export function downloadUrl(server: string, database: string, kind: 'artifacts' | 'backups', id: string): string {
  return `${transferBase(server, database)}/${kind}/${encodeURIComponent(id)}/download`;
}
