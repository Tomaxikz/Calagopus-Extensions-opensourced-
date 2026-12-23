export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asRecord(value: unknown) {
  return isRecord(value) ? value : null;
}

export function resultItems<T>(value: unknown, keys: string[]): T[] {
  if (Array.isArray(value)) {
    return value;
  }
  if (!isRecord(value)) {
    return [];
  }

  for (const key of keys) {
    const nested = value[key];
    if (Array.isArray(nested)) {
      return nested;
    }
  }

  return [];
}

export function recordsFromResult(value: unknown, keys: string[]) {
  return resultItems<unknown>(value, keys).filter(isRecord);
}

export function recordId(record: Record<string, unknown>, keys = ['id', 'job_id', 'artifact_id']): string {
  for (const key of keys) {
    const id = record[key];
    if (typeof id === 'string') {
      return id;
    }
  }
  return '';
}
