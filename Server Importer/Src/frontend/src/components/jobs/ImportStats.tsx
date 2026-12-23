import { faCircleCheck, faFileImport, faHardDrive, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons';
import StatCard from '@/elements/data-display/StatCard.tsx';
import { type State } from '../../api/importer.ts';
import { formatBytes } from '../../lib/format.ts';

export default function ImportStats({ stats }: { stats: State['statistics'] | undefined }) {
  return (
    <div className='grid gap-4 sm:grid-cols-2 xl:grid-cols-4'>
      <StatCard icon={faFileImport} label='Imports' value={String(stats?.total ?? 0)} loading={!stats} />
      <StatCard icon={faCircleCheck} label='Successful' value={String(stats?.successful ?? 0)} loading={!stats} />
      <StatCard
        icon={faTriangleExclamation}
        label='Partial / failed'
        value={`${stats?.partial ?? 0} / ${stats?.failed ?? 0}`}
        loading={!stats}
      />
      <StatCard icon={faHardDrive} label='Imported data' value={formatBytes(stats?.bytes ?? 0)} loading={!stats} />
    </div>
  );
}
