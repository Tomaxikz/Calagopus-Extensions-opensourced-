import { useState } from 'react';
import Button from '@/elements/buttons/Button.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import Table, { TableData, TableRow } from '@/elements/data-display/Table.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Collapse from '@/elements/layout/Collapse.tsx';
import Group from '@/elements/layout/Group.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import Text from '@/elements/typography/Text.tsx';
import { type Job } from '../../api/importer.ts';
import { JOB_REPORT_PANEL } from '../../parts/serverImporter.ts';
import { PartBoundary, PartSlot } from '../../sdk/parts.tsx';

const MAX_ISSUE_ROWS = 100;

export default function JobReport({ serverUuid, job }: { serverUuid: string; job: Job }) {
  const [issuesOpen, setIssuesOpen] = useState(false);
  const { error, report } = job;
  const issues = report?.issues ?? [];
  const visibleIssues = issues.slice(0, MAX_ISSUE_ROWS);

  return (
    <Stack gap='xs'>
      {error && <Alert color='red'>{error}</Alert>}
      {report && (
        <>
          <Group gap='sm'>
            <Badge color={report.verified ? 'green' : 'yellow'}>{report.verified ? 'Verified' : 'Not verified'}</Badge>
            <Text size='sm' c='dimmed'>
              Verified {report.verified_files} / {report.total_files} files
              {report.verification ? ` (${report.verification})` : ''}
              {report.failed_count > 0 ? `, failed ${report.failed_count}` : ''}
              {report.skipped_count > 0 ? `, skipped ${report.skipped_count}` : ''}
            </Text>
          </Group>
          {report.source_changed && (
            <Alert color='yellow'>
              Source files changed during the import. Stop the source server before trying again.
            </Alert>
          )}
          {report.truncated && (
            <Alert color='yellow'>
              Retry is unavailable because the report could not list every issue. Start a new import.
            </Alert>
          )}
          {visibleIssues.length > 0 && (
            <div>
              <Button variant='subtle' size='compact-sm' onClick={() => setIssuesOpen((open) => !open)}>
                {issuesOpen ? 'Hide issues' : `Show ${issues.length} issues`}
              </Button>
              <Collapse expanded={issuesOpen}>
                <Table columns={['Path', 'Reason', 'Retryable']} allowSelect={false}>
                  {visibleIssues.map((issue, index) => (
                    <TableRow key={`${issue.path}-${index}`}>
                      <TableData>
                        <Text size='xs' style={{ wordBreak: 'break-all' }}>
                          {issue.path}
                        </Text>
                      </TableData>
                      <TableData>
                        <Text size='xs'>{issue.reason}</Text>
                      </TableData>
                      <TableData>{issue.retryable ? 'Yes' : 'No'}</TableData>
                    </TableRow>
                  ))}
                </Table>
                {issues.length > MAX_ISSUE_ROWS && (
                  <Text size='xs' c='dimmed' mt='xs'>
                    Showing the first {MAX_ISSUE_ROWS} of {issues.length} issues
                  </Text>
                )}
              </Collapse>
            </div>
          )}
          <PartBoundary key={job.uuid}>
            <PartSlot
              ctx={window.extensionContext}
              part={JOB_REPORT_PANEL}
              props={{
                serverUuid,
                jobUuid: job.uuid,
                verified: report.verified,
                failedFiles: report.failed_count,
                skippedFiles: report.skipped_count,
              }}
            />
          </PartBoundary>
        </>
      )}
    </Stack>
  );
}
