import type { SchedulerRecommendation, SchedulerRecommendationRequest } from '../../../../types/databases.ts';

export const DEFAULT_IMPORT_UPLOAD_MAX_BYTES = 8 * 1024 * 1024 * 1024;
const MAX_SCHEDULER_INPUT_BYTES = 68_719_476_736;

export function configuredImportUploadMaxBytes(configuration: unknown): number {
  const root =
    configuration && typeof configuration === 'object' && !Array.isArray(configuration)
      ? (configuration as Record<string, unknown>)
      : {};
  const artifacts =
    root.artifacts && typeof root.artifacts === 'object' && !Array.isArray(root.artifacts)
      ? (root.artifacts as Record<string, unknown>)
      : {};
  const configured = artifacts.import_upload_max_bytes;
  return typeof configured === 'number' &&
    Number.isSafeInteger(configured) &&
    configured >= 1 &&
    configured <= MAX_SCHEDULER_INPUT_BYTES
    ? configured
    : DEFAULT_IMPORT_UPLOAD_MAX_BYTES;
}

export function schedulerRecommendationDefaults(sizeBytes: number): SchedulerRecommendationRequest {
  return {
    protocol: 'postgres',
    action: 'import',
    size_bytes: sizeBytes,
    target_disk_mib: Math.ceil(sizeBytes / 1_048_576),
    mode: 'merge',
    compressed: false,
  };
}

export function recommendationPresentation(recommendation: SchedulerRecommendation | undefined): {
  insufficientMemory: boolean;
  isolated: boolean;
} {
  if (!recommendation) {
    return { insufficientMemory: false, isolated: false };
  }
  const capacity = recommendation.scheduler.capacity;
  const estimate = recommendation.estimate;
  const memorySafe = estimate.memory_mib <= capacity.memory_budget_mib;
  const isolated =
    recommendation.recommended_active_jobs > 0 &&
    memorySafe &&
    (estimate.cpu_units > capacity.cpu_units || estimate.io_mib > capacity.io_budget_mib);
  return { insufficientMemory: recommendation.recommended_active_jobs === 0, isolated };
}
