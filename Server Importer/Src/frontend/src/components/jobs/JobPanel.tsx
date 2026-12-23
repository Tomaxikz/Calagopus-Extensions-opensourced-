import { SimpleGrid } from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import CloseButton from '@/elements/buttons/CloseButton.tsx';
import Card from '@/elements/data-display/Card.tsx';
import Progress from '@/elements/feedback/Progress.tsx';
import Collapse from '@/elements/layout/Collapse.tsx';
import Group from '@/elements/layout/Group.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import ConfirmationModal from '@/elements/modals/ConfirmationModal.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import type { SpeedSample } from '../../types/importer.ts';
import { api, type Job } from '../../api/importer.ts';
import {
  estimateEta,
  formatBytes,
  formatDateTime,
  formatDuration,
  formatSpeed,
  pushSample,
  speedFromSamples,
} from '../../lib/format.ts';
import JobReport from './JobReport.tsx';
import StatusBadge from './StatusBadge.tsx';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ minWidth: 0 }}>
      <Text size='xs' c='dimmed'>
        {label}
      </Text>
      <Text size='sm' fw={600} truncate>
        {value}
      </Text>
    </div>
  );
}

interface JobProps {
  server: string;
  job: Job;
  canImport: boolean;
  onJob: (job: Job | null) => void;
}

export function FinishedJob({ server, job, canImport, onJob, onDismiss }: JobProps & { onDismiss: () => void }) {
  const { addToast } = useToast();
  const [retryOpen, setRetryOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(job.status === 'failed');
  const canRetry = canImport && job.can_retry;
  const hasDetails = !!job.error || !!job.report;

  return (
    <Card px='lg' py='sm'>
      <Stack gap='sm'>
        <Group justify='space-between' align='center' gap='sm'>
          <Group gap='sm' wrap='wrap' style={{ minWidth: 0 }}>
            <StatusBadge status={job.status} />
            <Text size='sm' fw={500}>
              {job.protocol.toUpperCase()} {job.host}
            </Text>
            <Text size='sm' c='dimmed'>
              {formatBytes(job.processed_bytes)} in {job.processed_files} files
            </Text>
            <Text size='sm' c='dimmed'>
              {formatDateTime(job.completed ?? job.created)}
            </Text>
          </Group>
          <Group gap='xs' wrap='wrap'>
            {hasDetails && (
              <Button variant='subtle' size='xs' onClick={() => setDetailsOpen((open) => !open)}>
                {detailsOpen ? 'Hide details' : 'Details'}
              </Button>
            )}
            {canRetry && (
              <Button variant='default' size='xs' onClick={() => setRetryOpen(true)}>
                Retry
              </Button>
            )}
            <CloseButton aria-label='Dismiss' onClick={onDismiss} />
          </Group>
        </Group>
        <Collapse expanded={detailsOpen}>
          <JobReport serverUuid={server} job={job} />
        </Collapse>
      </Stack>
      {canRetry && (
        <ConfirmationModal
          opened={retryOpen}
          onClose={() => setRetryOpen(false)}
          title='Retry failed files'
          confirm='Retry'
          confirmColor='blue'
          onConfirmed={async () => {
            const next = await api.retry(server, job.uuid);
            onJob(next);
            addToast('Retry started', 'success');
          }}
        >
          Retry the failed files using the saved credentials?
        </ConfirmationModal>
      )}
    </Card>
  );
}

export function ActiveJob({ server, job, canImport, onJob, updatedAt }: JobProps & { updatedAt: number }) {
  const { addToast } = useToast();
  const [samples, setSamples] = useState<SpeedSample[]>([]);
  const [cancelOpen, setCancelOpen] = useState(false);
  const transferring = job.status === 'transferring';

  useEffect(() => {
    if (!transferring) {
      return;
    }

    setSamples((list) => pushSample(list, { time: updatedAt, bytes: job.processed_bytes }));
  }, [transferring, job.processed_bytes, updatedAt]);

  const recover = useMutation({
    mutationFn: () => api.recover(server),
    onSuccess: (next) => {
      onJob(next);
      addToast('Recovery check finished', 'success');
    },

    onError: (error) => addToast(httpErrorToHuman(error), 'error'),
  });

  const speed = transferring ? speedFromSamples(samples) : null;
  const eta = estimateEta(job.processed_bytes, job.total_bytes, speed);
  const hasByteTotal = job.total_bytes > 0;
  const hasFileTotal = job.total_files >= 0;
  const transferred = formatBytes(job.processed_bytes);
  const transferredBytes = hasByteTotal ? `${transferred} / ${formatBytes(job.total_bytes)}` : transferred;
  const transferredFiles = hasFileTotal ? `${job.processed_files} / ${job.total_files}` : String(job.processed_files);

  const showPaths = job.source_path !== '/' || job.destination_path !== '/' || job.selected_count > 0;
  const indeterminate = !hasByteTotal && job.total_files <= 0 && job.processed_bytes === 0;

  return (
    <Card px='lg' py='lg'>
      <Stack gap='md'>
        <Group justify='space-between' align='center' gap='sm'>
          <Group gap='sm' wrap='wrap' style={{ minWidth: 0 }}>
            <StatusBadge status={job.status} />
            <Text size='sm' fw={500}>
              {job.protocol.toUpperCase()} {job.username}@{job.host}:{job.port}
            </Text>
          </Group>
          <Group gap='xs' wrap='wrap'>
            {canImport && (
              <>
                <Button variant='default' size='xs' loading={recover.isPending} onClick={() => recover.mutate()}>
                  Recover
                </Button>
                <Button color='red' variant='light' size='xs' onClick={() => setCancelOpen(true)}>
                  Cancel
                </Button>
              </>
            )}
          </Group>
        </Group>

        {showPaths && (
          <Text size='sm' c='dimmed' truncate>
            {job.source_path} to {job.destination_path}
            {job.selected_count > 0 ? ` (${job.selected_count} selected)` : ''}
          </Text>
        )}

        <Progress value={job.percentage} indeterminate={indeterminate} color='blue' hourglass />

        <SimpleGrid cols={{ base: 2, sm: 4 }} spacing='sm'>
          <Stat label='Transferred' value={transferredBytes} />
          <Stat label='Files' value={transferredFiles} />
          <Stat label='Speed' value={formatSpeed(speed)} />
          <Stat label='Time left' value={formatDuration(eta)} />
        </SimpleGrid>

        {job.status === 'pending' && (
          <Text size='sm' c='dimmed'>
            Waiting for the import container to connect.
          </Text>
        )}

        {job.current_file && (
          <Text size='xs' c='dimmed' ff='monospace' truncate>
            {job.current_file}
          </Text>
        )}

        <JobReport serverUuid={server} job={job} />
      </Stack>
      {canImport && (
        <ConfirmationModal
          opened={cancelOpen}
          onClose={() => setCancelOpen(false)}
          title='Cancel import'
          confirm='Cancel import'
          onConfirmed={async () => {
            const next = await api.cancel(server, job.uuid);
            onJob(next);
            addToast('Import cancelled', 'success');
          }}
        >
          Stop the import? Files already placed on the server will stay there.
        </ConfirmationModal>
      )}
    </Card>
  );
}
