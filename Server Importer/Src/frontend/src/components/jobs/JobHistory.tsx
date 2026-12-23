import { faFileImport } from '@fortawesome/free-solid-svg-icons';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Table, { TableData, TableRow } from '@/elements/data-display/Table.tsx';
import EmptyState from '@/elements/feedback/EmptyState.tsx';
import Text from '@/elements/typography/Text.tsx';
import { api, keys } from '../../api/importer.ts';
import { formatBytes, formatDateTime } from '../../lib/format.ts';
import StatusBadge from './StatusBadge.tsx';

const PER_PAGE = 20;

export default function JobHistory({ server, refreshToken }: { server: string; refreshToken: string }) {
  const [page, setPage] = useState(1);

  const query = useQuery({
    queryKey: [...keys(server), 'jobs', page, refreshToken],
    queryFn: ({ signal }) => api.jobs(server, page, signal),
    retry: false,
    placeholderData: (previous) => previous,
  });

  const data = query.data;
  const pagination = data ? { data: data.jobs, total: data.total, perPage: PER_PAGE, page } : undefined;

  return (
    <Table
      columns={['Status', 'Source', 'Destination', 'Files', 'Size', 'Started']}
      loading={query.isLoading}
      error={query.error ? httpErrorToHuman(query.error) : null}
      pagination={pagination}
      onPageSelect={setPage}
      allowSelect={false}
      empty={
        <EmptyState
          flush
          icon={faFileImport}
          title='No imports yet'
          description='Imports you run on this server show up here.'
        />
      }
    >
      {data?.jobs.map((job) => (
        <TableRow key={job.uuid}>
          <TableData>
            <StatusBadge status={job.status} />
          </TableData>
          <TableData>
            <Text size='sm'>
              {job.protocol.toUpperCase()} {job.host}
            </Text>
            <Text size='xs' c='dimmed'>
              {job.source_path}
              {job.selected_count > 0 ? ` (${job.selected_count} selected)` : ''}
            </Text>
          </TableData>
          <TableData>
            <Text size='sm'>{job.destination_path}</Text>
          </TableData>
          <TableData>
            {job.processed_files}
            {job.total_files >= 0 ? ` / ${job.total_files}` : ''}
          </TableData>
          <TableData>{formatBytes(job.processed_bytes)}</TableData>
          <TableData>{formatDateTime(job.created)}</TableData>
        </TableRow>
      ))}
    </Table>
  );
}
