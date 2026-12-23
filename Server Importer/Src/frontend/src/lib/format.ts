import type { SpeedSample } from '../types/importer.ts';

const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];

export function formatBytes(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) {
    return '—';
  }

  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < UNITS.length - 1) {
    size /= 1024;
    unit += 1;
  }

  let digits = 0;
  if (unit !== 0 && size < 100) {
    digits = size < 10 ? 2 : 1;
  }

  return `${size.toFixed(digits)} ${UNITS[unit]}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return '—';
  }

  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainingSeconds = total % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${remainingSeconds}s`;
  }

  return `${remainingSeconds}s`;
}

export function formatSpeed(bytesPerSecond: number | null | undefined): string {
  if (bytesPerSecond === null || bytesPerSecond === undefined || !Number.isFinite(bytesPerSecond)) {
    return '—';
  }

  return `${formatBytes(bytesPerSecond)}/s`;
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }

  return Math.min(max, Math.max(min, Math.round(value)));
}

export function estimateEta(processed: number, total: number, bytesPerSecond: number | null): number | null {
  if (!bytesPerSecond || bytesPerSecond <= 0 || total <= 0 || processed >= total) {
    return null;
  }

  return (total - processed) / bytesPerSecond;
}

export function pushSample(samples: SpeedSample[], sample: SpeedSample, windowMs = 30000): SpeedSample[] {
  const last = samples.at(-1);
  if (last && sample.bytes < last.bytes) {
    return [sample];
  }

  return [...samples, sample].filter((s) => sample.time - s.time <= windowMs);
}

export function speedFromSamples(samples: SpeedSample[]): number | null {
  if (samples.length < 2) {
    return null;
  }

  const first = samples[0];
  const last = samples[samples.length - 1];
  const seconds = (last.time - first.time) / 1000;
  if (seconds <= 0) {
    return null;
  }

  return Math.max(0, (last.bytes - first.bytes) / seconds);
}

export function parseUtc(value: string): Date {
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
  return new Date(hasZone ? value : `${value}Z`);
}

export function formatDateTime(value: string): string {
  return parseUtc(value).toLocaleString();
}
