import Badge from '@/elements/data-display/Badge.tsx';
import { isActiveStatus, type JobStatus } from '../../api/importer.ts';

const STATUS_BADGES: Record<JobStatus, { label: string; color: string }> = {
  pending: { label: 'Pending', color: 'gray' },
  installing: { label: 'Preparing', color: 'blue' },
  scanning: { label: 'Scanning', color: 'blue' },
  transferring: { label: 'Transferring', color: 'blue' },
  verifying: { label: 'Verifying', color: 'cyan' },
  completed: { label: 'Completed', color: 'green' },
  partial: { label: 'Partial', color: 'yellow' },
  failed: { label: 'Failed', color: 'red' },
  expired: { label: 'Expired', color: 'gray' },
};

export default function StatusBadge({ status }: { status: JobStatus }) {
  const badge = STATUS_BADGES[status];

  return (
    <Badge color={badge.color} loading={isActiveStatus(status)} miw='max-content'>
      {badge.label}
    </Badge>
  );
}
