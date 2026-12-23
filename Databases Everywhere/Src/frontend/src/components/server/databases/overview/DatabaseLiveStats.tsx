import { faCloudDownload, faHardDrive, faMemory, faMicrochip, faPowerOff } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useMemo } from 'react';
import ChartBlock from '@/elements/charts/ChartBlock.tsx';
import ChartLegend from '@/elements/charts/ChartLegend.tsx';
import { formatBytes, formatBytesRate, formatPercent } from '@/lib/chart.ts';
import { mbToBytes } from '@/lib/format/size.ts';
import type { DatabaseMonitoringInstance, ResourceLimits } from '../../../../types/databases.ts';
import useSnapshotChart from '../../../../hooks/useSnapshotChart.ts';
import {
  type DatabaseMonitoringChartPoint,
  type DatabaseMonitoringSample,
  monitoringChartPoints,
} from '../../../../server/live/monitoringSamples.ts';
import StableStreamChart from '../../live/charts/StableStreamChart.tsx';

const CPU_SERIES = ['CPU load'];
const MEMORY_SERIES = ['Memory usage'];
const DISK_SERIES = ['Disk usage'];
const NETWORK_SERIES = ['Outbound', 'Inbound'];

const cpuValues = (point: DatabaseMonitoringChartPoint) => [point.cpuPercent];
const memoryValues = (point: DatabaseMonitoringChartPoint) => [point.memoryBytes];
const diskValues = (point: DatabaseMonitoringChartPoint) => [point.diskBytes];
const networkValues = (point: DatabaseMonitoringChartPoint) => [
  point.networkTxBytesPerSecond,
  point.networkRxBytesPerSecond,
];

function formatMemoryMiB(bytes: number): string {
  return `${Number((bytes / 1024 ** 2).toFixed(2))} MiB`;
}

function finiteOr(value: number | null | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function metricsOverlayLabel(samples: DatabaseMonitoringSample[], instance: DatabaseMonitoringInstance | null) {
  if (!samples.length) {
    return 'Waiting for live data';
  }
  const latest = samples.at(-1);
  if (latest?.kind === 'gap') {
    return 'Live metrics are reconnecting';
  }
  if (!latest?.instance) {
    return 'Metrics are temporarily unavailable';
  }
  if (instance && instance.status !== 'running') {
    return `Database is ${instance.status ?? 'offline'}`;
  }
}

export default function DatabaseLiveStats({
  instance,
  samples,
  limits,
  deploymentMode,
}: {
  instance: DatabaseMonitoringInstance | null;
  samples: DatabaseMonitoringSample[];
  limits: ResourceLimits;
  deploymentMode: 'dedicated' | 'shared';
}) {
  const points = useMemo(() => monitoringChartPoints(samples), [samples]);
  const cpuLimit = finiteOr(instance?.resources?.cpu.configured_cores, limits.cpu_cores);
  const memoryLimit = finiteOr(instance?.resources?.memory.limit_bytes, mbToBytes(limits.memory_mib));
  const diskLimit = finiteOr(instance?.resources?.disk.limit_bytes, mbToBytes(limits.disk_mib));
  const cpu = useSnapshotChart({
    points,
    labels: CPU_SERIES,
    values: cpuValues,
    format: formatPercent,
    min: Math.max(100, cpuLimit * 100),
  });

  const memory = useSnapshotChart({
    points,
    labels: MEMORY_SERIES,
    values: memoryValues,
    format: formatMemoryMiB,
    scale: 'binary',
    min: memoryLimit,
  });

  const disk = useSnapshotChart({
    points,
    labels: DISK_SERIES,
    values: diskValues,
    format: formatBytes,
    scale: 'binary',
    min: diskLimit,
  });

  const network = useSnapshotChart({
    points,
    labels: NETWORK_SERIES,
    values: networkValues,
    format: formatBytesRate,
    scale: 'binary',
  });

  const overlayIcon = <FontAwesomeIcon icon={faPowerOff} className='text-2xl' />;
  const overlayLabel = metricsOverlayLabel(samples, instance);
  const sharedResourceLabel =
    deploymentMode === 'shared' ? 'Shared pool resource — not individually measurable' : overlayLabel;

  return (
    <div className='grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4'>
      <ChartBlock
        icon={<FontAwesomeIcon icon={faMicrochip} />}
        title='CPU load'
        value={cpu.value}
        overlayIcon={overlayIcon}
        overlayLabel={sharedResourceLabel}
      >
        <StableStreamChart {...cpu.props} />
      </ChartBlock>
      <ChartBlock
        icon={<FontAwesomeIcon icon={faMemory} />}
        title='Memory usage'
        value={memory.value}
        overlayIcon={overlayIcon}
        overlayLabel={sharedResourceLabel}
      >
        <StableStreamChart {...memory.props} />
      </ChartBlock>
      <ChartBlock
        icon={<FontAwesomeIcon icon={faHardDrive} />}
        title='Disk usage'
        value={disk.value}
        overlayIcon={overlayIcon}
        overlayLabel={overlayLabel}
      >
        <StableStreamChart {...disk.props} />
      </ChartBlock>
      <ChartBlock
        icon={<FontAwesomeIcon icon={faCloudDownload} />}
        title='Network traffic'
        legend={<ChartLegend {...network.legend} />}
        overlayIcon={overlayIcon}
        overlayLabel={overlayLabel}
      >
        <StableStreamChart {...network.props} />
      </ChartBlock>
    </div>
  );
}
