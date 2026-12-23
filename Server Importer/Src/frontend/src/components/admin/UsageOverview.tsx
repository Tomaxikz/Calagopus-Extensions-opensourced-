import { faCircleCheck, faFileImport, faHardDrive, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons';
import { BarChart } from '@mantine/charts';
import { SimpleGrid } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { httpErrorToHuman } from '@/api/axios.ts';
import Card from '@/elements/data-display/Card.tsx';
import StatCard from '@/elements/data-display/StatCard.tsx';
import Table, { TableData, TableRow } from '@/elements/data-display/Table.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Group from '@/elements/layout/Group.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import Text from '@/elements/typography/Text.tsx';
import { adminKeys, api } from '../../api/importer.ts';
import { formatBytes, formatDateTime } from '../../lib/format.ts';
import { USAGE_PANEL } from '../../parts/serverImporter.ts';
import { PartBoundary, PartSlot } from '../../sdk/parts.tsx';
import StatusBadge from '../jobs/StatusBadge.tsx';

function NoImports() {
  return (
    <Text size='sm' c='dimmed' ta='center' py='md'>
      No imports yet
    </Text>
  );
}

export default function UsageOverview() {
  const overview = useQuery({
    queryKey: [...adminKeys, 'overview'],
    queryFn: ({ signal }) => api.adminOverview(signal),
    retry: false,
    refetchInterval: 30000,
  });

  if (overview.error) {
    return <Alert color='red'>{httpErrorToHuman(overview.error)}</Alert>;
  }

  if (!overview.data) {
    return <Spinner.Centered />;
  }

  const { totals, daily, hosts, recent } = overview.data;

  return (
    <Stack gap='md'>
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}>
        <StatCard icon={faFileImport} label='Imports' value={String(totals.jobs)} />
        <StatCard icon={faCircleCheck} label='Completed' value={String(totals.completed)} />
        <StatCard
          icon={faTriangleExclamation}
          label='Partial / failed'
          value={`${totals.partial} / ${totals.failed}`}
        />
        <StatCard
          icon={faHardDrive}
          label='Imported'
          value={formatBytes(totals.bytes_total)}
          details={`${formatBytes(totals.bytes_today)} today`}
        />
      </SimpleGrid>

      <Card p='lg'>
        <Stack gap='md'>
          <Group justify='space-between' gap='sm'>
            <Text fw={600}>Imported data</Text>
            <Text size='sm' c='dimmed'>
              {formatBytes(totals.bytes_30d)} in the last 30 days
            </Text>
          </Group>
          <BarChart
            h={220}
            data={daily}
            dataKey='day'
            series={[{ name: 'bytes', label: 'Imported', color: 'blue.6' }]}
            valueFormatter={(value) => formatBytes(value)}
            withLegend={false}
            xAxisProps={{
              tickFormatter: (value: string) => value.slice(5),
              interval: 'preserveStartEnd',
            }}
            yAxisProps={{ tickFormatter: (value: number) => formatBytes(value), width: 80 }}
          />
        </Stack>
      </Card>

      <SimpleGrid cols={{ base: 1, xl: 2 }}>
        <Stack gap='xs'>
          <Text fw={600}>Top source hosts</Text>
          <Table
            columns={['Host', 'Imports', 'Completed', 'Data', 'Last import']}
            allowSelect={false}
            pagination={{
              data: hosts,
              total: hosts.length,
              perPage: hosts.length || 1,
              page: 1,
            }}
            empty={<NoImports />}
          >
            {hosts.map((host) => (
              <TableRow key={host.host}>
                <TableData>{host.host}</TableData>
                <TableData>{host.imports}</TableData>
                <TableData>{host.completed}</TableData>
                <TableData>{formatBytes(host.bytes)}</TableData>
                <TableData>{host.last ? formatDateTime(host.last) : '-'}</TableData>
              </TableRow>
            ))}
          </Table>
        </Stack>

        <Stack gap='xs'>
          <Text fw={600}>Recent imports</Text>
          <Table
            columns={['Server', 'Status', 'Host', 'Data', 'Finished']}
            allowSelect={false}
            pagination={{
              data: recent,
              total: recent.length,
              perPage: recent.length || 1,
              page: 1,
            }}
            empty={<NoImports />}
          >
            {recent.map((job) => (
              <TableRow key={job.uuid}>
                <TableData>{job.server_name ?? job.server_uuid}</TableData>
                <TableData>
                  <StatusBadge status={job.status} />
                </TableData>
                <TableData>{job.host}</TableData>
                <TableData>{formatBytes(job.bytes)}</TableData>
                <TableData>{job.completed ? formatDateTime(job.completed) : '-'}</TableData>
              </TableRow>
            ))}
          </Table>
        </Stack>
      </SimpleGrid>

      <PartBoundary>
        <PartSlot
          ctx={window.extensionContext}
          part={USAGE_PANEL}
          props={{
            totalImports: totals.jobs,
            completedImports: totals.completed,
            partialImports: totals.partial,
            failedImports: totals.failed,
            importedBytes: totals.bytes_total,
          }}
        />
      </PartBoundary>
    </Stack>
  );
}
