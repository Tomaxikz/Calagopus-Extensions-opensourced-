import { z } from 'zod';
import type {
  DatabaseBackupRecord,
  DatabaseMonitoringInstance,
  DatabaseMonitoringResources,
  DbevDiskEnforcementStrength,
  DbevDiskResourceReport,
  DbevResourceReport,
  QueryOutput,
} from '../types/databases.ts';
import { asRecord } from './contracts/records.ts';

const databaseBackupSchema = z
  .object({
    id: z.string().optional().catch(undefined),
    backup_id: z.string().optional().catch(undefined),
    artifact_id: z.string().optional().catch(undefined),
    instance_id: z.string().optional().catch(undefined),
    size_bytes: z.number().nonnegative().optional().catch(undefined),
    modified_at: z.string().optional().catch(undefined),
    created_at: z.string().optional().catch(undefined),
    sha256: z.string().optional().catch(undefined),
  })
  .passthrough();

const emptyQueryOutput: QueryOutput = {
  columns: [],
  rows: [],
  affected_rows: null,
  elapsed_ms: 0,
  truncated: false,
};

const queryOutputSchema = z
  .object({
    columns: z.array(z.string()).catch([]),
    rows: z.array(z.unknown()).catch([]),
    affected_rows: z.number().int().nonnegative().nullable().catch(null),
    elapsed_ms: z.number().nonnegative().catch(0),
    truncated: z.boolean().catch(false),
  })
  .catch(emptyQueryOutput);

/** Reduces malformed hot-reload responses to an empty query result. */
export function normalizeQueryOutput(value: unknown): QueryOutput {
  return queryOutputSchema.parse(value);
}

function backupCandidates(value: unknown, depth = 0): unknown[] | null {
  if (Array.isArray(value)) {
    return value;
  }
  if (depth > 4) {
    return null;
  }

  const candidate = asRecord(value);
  if (!candidate) {
    return null;
  }
  if (['id', 'backup_id', 'artifact_id'].some((key) => typeof candidate[key] === 'string')) {
    return [candidate];
  }

  for (const key of ['backups', 'items', 'data', 'result']) {
    if (!Object.hasOwn(candidate, key)) {
      continue;
    }
    const nested = backupCandidates(candidate[key], depth + 1);
    if (nested !== null) {
      return nested;
    }
  }
  return null;
}

function normalizeBackupRecord(candidate: unknown): DatabaseBackupRecord | null {
  if (typeof candidate === 'string') {
    return { id: candidate.trim() };
  }

  const parsed = databaseBackupSchema.safeParse(candidate);
  if (!parsed.success) {
    return null;
  }

  const backup = parsed.data;
  const id = (backup.id || backup.backup_id || backup.artifact_id || '').trim();
  const modifiedAt = backup.modified_at || backup.created_at;
  return { ...backup, id, ...(modifiedAt ? { modified_at: modifiedAt } : {}) };
}

/** Accepts current backup records and older wrapped or ID-only responses. */
export function normalizeDatabaseBackups(value: unknown): DatabaseBackupRecord[] {
  const backups: DatabaseBackupRecord[] = [];
  const seen = new Set<string>();
  for (const candidate of backupCandidates(value) ?? []) {
    const backup = normalizeBackupRecord(candidate);
    if (!backup?.id || seen.has(backup.id)) {
      continue;
    }
    seen.add(backup.id);
    backups.push(backup);
  }
  return backups;
}

export function diskEnforcementStrength(
  disk: Pick<DbevDiskResourceReport, 'enforced' | 'enforcement_method' | 'enforcement_strength'>,
): DbevDiskEnforcementStrength {
  if (disk.enforcement_strength != null) {
    return disk.enforcement_strength;
  }
  if (disk.enforced) {
    return 'hard';
  }
  return disk.enforcement_method === 'soft_scanner' ? 'soft' : 'none';
}

export function scannerRestartBlockedState(disk: DbevDiskResourceReport, previous?: boolean): boolean | undefined {
  if (typeof disk.scanner_restart_blocked === 'boolean') {
    return disk.scanner_restart_blocked;
  }
  return diskEnforcementStrength(disk) === 'soft' ? previous : false;
}

/** Adds old-node enforcement fallback while preserving unknown and zero-valued fields. */
function normalizeDbevResourceReport(value: unknown): DbevResourceReport | null {
  const report = asRecord(value);
  const disk = asRecord(report?.disk);
  if (!report || !disk) {
    return null;
  }

  const compatibleDisk = disk as DbevDiskResourceReport;
  return {
    ...report,
    disk: {
      ...compatibleDisk,
      enforcement_strength: diskEnforcementStrength(compatibleDisk),
    },
  } as DbevResourceReport;
}

export function normalizeDbevResourceReports(value: unknown): DbevResourceReport[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((candidate) => {
    const report = normalizeDbevResourceReport(candidate);
    return report ? [report] : [];
  });
}

export function normalizeDatabaseMonitoringInstances(value: unknown): DatabaseMonitoringInstance[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((candidate) => {
    const instance = asRecord(candidate);
    if (!instance || typeof instance.instance_id !== 'string') {
      return [];
    }

    const report = normalizeDbevResourceReport(instance.resources);
    const normalizedResources: DatabaseMonitoringResources | null = report
      ? { cpu: report.cpu, memory: report.memory, disk: report.disk }
      : null;

    return [
      {
        ...instance,
        ...(Object.hasOwn(instance, 'resources') ? { resources: normalizedResources } : {}),
      } as DatabaseMonitoringInstance,
    ];
  });
}
