import { faClockRotateLeft, faFileImport } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import ServerContentContainer from '@/elements/containers/ServerContentContainer.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import Tabs from '@/elements/layout/Tabs.tsx';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useServerStore } from '@/stores/server.ts';
import { api, isActiveStatus, type Job, keys, type State } from '../api/importer.ts';
import ImportForm from './import/ImportForm.tsx';
import ImportStats from './jobs/ImportStats.tsx';
import JobHistory from './jobs/JobHistory.tsx';
import { ActiveJob, FinishedJob } from './jobs/JobPanel.tsx';

const DISMISS_PREFIX = 'serverimporter:dismissed:';

function showFinishedJob(job: Job | null, dismissedJobs: Set<string>): job is Job {
  if (!job || dismissedJobs.has(job.uuid)) {
    return false;
  }

  try {
    return sessionStorage.getItem(DISMISS_PREFIX + job.uuid) !== '1';
  } catch {
    return true;
  }
}

const IMPORT_PERMISSIONS = [
  'importer.import',
  'settings.install',
  'files.create',
  'files.delete',
  'control.start',
  'control.stop',
];

export default function ServerImporter() {
  const serverUuid = useServerStore((state) => state.server.uuid);

  return <Importer key={serverUuid} server={serverUuid} />;
}

function Importer({ server }: { server: string }) {
  const queryClient = useQueryClient();
  const canManage = useServerCan('importer.manage');
  const canImport = useServerCan(IMPORT_PERMISSIONS, false);

  const [tab, setTab] = useState<string | null>('import');
  const [dismissedJobs, setDismissedJobs] = useState<Set<string>>(new Set());

  const stateKey = [...keys(server), 'state'] as const;
  const state = useQuery({
    queryKey: stateKey,
    queryFn: ({ signal }) => api.state(server, signal),
    retry: false,
    refetchInterval: (query) => (query.state.data?.active ? 3000 : 10000),
    refetchIntervalInBackground: false,
  });

  const data = state.data;
  const active = data?.active ?? false;
  const job = data?.job ?? null;

  const setJob = (next: Job | null) => {
    queryClient.setQueryData<State>(stateKey, (current) => {
      if (!current) {
        return current;
      }

      return { ...current, job: next, active: next !== null && isActiveStatus(next.status) };
    });

    void queryClient.invalidateQueries({ queryKey: stateKey });
  };

  const dismiss = (uuid: string) => {
    try {
      sessionStorage.setItem(DISMISS_PREFIX + uuid, '1');
    } catch {
      // The in-memory dismissal still works when browser storage is unavailable.
    }

    setDismissedJobs((current) => new Set(current).add(uuid));
  };

  return (
    <ServerContentContainer title='Importer' subtitle='Copy files from another host'>
      <Stack gap='md'>
        {state.error && <Alert color='red'>{httpErrorToHuman(state.error)}</Alert>}

        <Tabs value={tab} onChange={setTab} keepMounted>
          <Tabs.List>
            <Tabs.Tab value='import' leftSection={<FontAwesomeIcon icon={faFileImport} />}>
              Import
            </Tabs.Tab>
            <Tabs.Tab value='history' leftSection={<FontAwesomeIcon icon={faClockRotateLeft} />}>
              History
            </Tabs.Tab>
          </Tabs.List>

          <Tabs.Panel value='import' pt='lg'>
            <Stack gap='md'>
              <ImportStats stats={data?.statistics} />
              {job && active && (
                <ActiveJob
                  key={job.uuid}
                  server={server}
                  job={job}
                  canImport={canImport}
                  updatedAt={state.dataUpdatedAt}
                  onJob={setJob}
                />
              )}
              {!active && showFinishedJob(job, dismissedJobs) && (
                <FinishedJob
                  key={job.uuid}
                  server={server}
                  job={job}
                  canImport={canImport}
                  onDismiss={() => dismiss(job.uuid)}
                  onJob={setJob}
                />
              )}
              <ImportForm
                server={server}
                active={active}
                canManage={canManage}
                canImport={canImport}
                maxSelected={data?.settings.max_selected ?? 10000}
                onStarted={setJob}
              />
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value='history' pt='lg'>
            <JobHistory server={server} refreshToken={job ? `${job.uuid}:${job.status}` : 'none'} />
          </Tabs.Panel>
        </Tabs>
      </Stack>
    </ServerContentContainer>
  );
}
