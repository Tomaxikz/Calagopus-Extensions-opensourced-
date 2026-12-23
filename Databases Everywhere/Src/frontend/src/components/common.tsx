import { ScrollArea } from '@mantine/core';
import Badge from '@/elements/data-display/Badge.tsx';
import Code from '@/elements/typography/Code.tsx';
import { isRecord } from '../api/contracts/records.ts';

export function statusColor(status?: string): string {
  switch ((status || '').toLowerCase()) {
    case 'running':
    case 'succeeded':
    case 'success':
    case 'healthy':
    case 'enabled':
    case 'ready':
      return 'green';
    case 'creating':
    case 'booting':
    case 'deleting':
    case 'queued':
    case 'starting':
    case 'stopping':
    case 'running_job':
      return 'blue';
    case 'failed':
    case 'error':
    case 'quarantined':
      return 'red';
    case 'stopped':
    case 'offline':
    case 'disabled':
    case 'paused':
      return 'gray';
    default:
      return 'yellow';
  }
}

export function StatusBadge({ status }: { status?: string | null }) {
  return <Badge color={statusColor(status || undefined)}>{status || 'unknown'}</Badge>;
}

export function JsonView({ value, maxHeight = 420 }: { value: unknown; maxHeight?: number }) {
  return (
    <ScrollArea h={maxHeight} type='auto'>
      <Code block className='whitespace-pre-wrap break-all text-xs'>
        {JSON.stringify(value, null, 2)}
      </Code>
    </ScrollArea>
  );
}

export function formatBytes(value: unknown): string {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let size = bytes;
  let unit = -1;
  do {
    size /= 1024;
    unit += 1;
  } while (size >= 1024 && unit < units.length - 1);
  return `${size.toFixed(size >= 10 ? 1 : 2)} ${units[unit]}`;
}

export function formatTimestamp(value: unknown): string {
  if (typeof value !== 'string' || !value) {
    return '—';
  }
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString();
}

export function logsToText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n');
  }
  if (isRecord(value)) {
    for (const key of ['logs', 'lines', 'output']) {
      if (key in value) {
        return logsToText(value[key]);
      }
    }
  }
  return JSON.stringify(value, null, 2);
}
