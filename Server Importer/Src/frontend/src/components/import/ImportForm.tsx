import { faChevronDown, faChevronUp, faFolderOpen } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { SimpleGrid } from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import Card from '@/elements/data-display/Card.tsx';
import Select from '@/elements/input/Select.tsx';
import Switch from '@/elements/input/Switch.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Collapse from '@/elements/layout/Collapse.tsx';
import Group from '@/elements/layout/Group.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import type { ConnState, ImportBody, SymlinkMode } from '../../types/importer.ts';
import { api, type Job } from '../../api/importer.ts';
import { useImportForm } from '../../hooks/useImportForm.ts';
import { connectionTestMessage, connReady, normalizeHost, toConnection } from '../../lib/connection.ts';
import { commonAncestor, normalizePath } from '../../lib/paths.ts';
import { PartBoundary } from '../../sdk/parts.tsx';
import ConnectionForm from './ConnectionForm.tsx';
import ImportPanels from './ImportPanels.tsx';
import ProfileBar from './ProfileBar.tsx';
import RemoteBrowser from './RemoteBrowser.tsx';
import StartImport from './StartImport.tsx';

const MAX_SHOWN_SELECTED = 5;

export default function ImportForm({
  server,
  active,
  canManage,
  canImport,
  maxSelected,
  onStarted,
}: {
  server: string;
  active: boolean;
  canManage: boolean;
  canImport: boolean;
  maxSelected: number;
  onStarted: (job: Job) => void;
}) {
  const { addToast } = useToast();
  const { form, resetForm, patch, patchConnection, profiles, selectProfile, saveProfile, removeProfile } =
    useImportForm(server);
  const [testedConnection, setTestedConnection] = useState<ConnState | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [advanced, setAdvanced] = useState(false);

  const normalized = normalizeHost(form.conn);
  const ftp = normalized.protocol === 'ftp';
  const connectionReady = connReady(normalized);
  const canManageConnection = connectionReady && canManage;
  const hasSelection = form.selected.length > 0;
  const selectedSource = hasSelection ? commonAncestor(form.selected) : null;
  const destinationPath = normalizePath(form.destinationPath);
  const wipeAllowed = !ftp && destinationPath === '/';
  const shouldWipe = wipeAllowed && form.wipe;

  const test = useMutation({
    mutationFn: () => api.test(server, toConnection(form.conn)),
    onSuccess: (result) => addToast(connectionTestMessage(result), result.ok ? 'success' : 'error'),
    onError: (error) => addToast(httpErrorToHuman(error), 'error'),
  });

  const importRequest = (): ImportBody => ({
    connection: toConnection(normalized),
    source_path: selectedSource ?? normalizePath(form.sourcePath),
    destination_path: destinationPath,
    selected_items: hasSelection ? form.selected : null,
    wipe: shouldWipe,
    start_after: form.startAfter,
    progress_mode: 'live',
    symlink_mode: ftp ? 'skip' : form.symlinkMode,
    verification: ftp ? 'size' : form.verification,
  });

  const getWipeDescription = () => {
    if (ftp) {
      return 'Not available for FTP';
    }

    if (!wipeAllowed) {
      return 'Only when importing into the server root';
    }

    return 'Existing files are deleted once the transfer has finished cleanly';
  };

  const shownSelected = form.selected.slice(0, MAX_SHOWN_SELECTED);

  if (active) {
    return null;
  }

  return (
    <>
      <div className='grid gap-4 lg:grid-cols-2 2xl:grid-cols-[repeat(auto-fit,minmax(21rem,1fr))]'>
        <Card px='lg' py='lg'>
          <Stack gap='md' style={{ flex: 1 }}>
            <Group justify='space-between' align='center' gap='sm'>
              <Text fw={600} size='md'>
                Connection
              </Text>
              <ProfileBar
                profiles={profiles.data ?? []}
                loading={profiles.isLoading}
                selected={form.editing}
                canManage={canManage}
                canSave={connectionReady}
                saving={saveProfile.isPending}
                onSelect={selectProfile}
                onNew={resetForm}
                onSave={() => saveProfile.mutate({ asNew: false, name: form.name })}
                onSaveName={(name, asNew, onSuccess) => saveProfile.mutate({ name, asNew }, { onSuccess })}
                onDelete={removeProfile}
              />
            </Group>
            <ConnectionForm
              value={form.conn}
              onChange={patchConnection}
              testResult={testedConnection === form.conn ? (test.data ?? null) : null}
              canTest={canManageConnection}
              testing={test.isPending}
              onTest={() => {
                setTestedConnection(form.conn);
                test.mutate();
              }}
              onPin={(fingerprint) => {
                patchConnection({ fingerprint });
                setAdvanced(true);
              }}
            />
          </Stack>
        </Card>

        <Card px='lg' py='lg'>
          <Stack gap='md' style={{ flex: 1 }}>
            <Text fw={600} size='md'>
              Files
            </Text>
            <Group align='flex-end' wrap='nowrap' gap='xs'>
              <TextInput
                style={{ flexGrow: 1, minWidth: 0 }}
                label='Remote folder'
                value={selectedSource ?? form.sourcePath}
                disabled={hasSelection}
                onChange={(e) => patch({ sourcePath: e.currentTarget.value })}
                onBlur={() => patch({ sourcePath: normalizePath(form.sourcePath) })}
              />
              <Button
                variant='default'
                disabled={!canManageConnection}
                leftSection={<FontAwesomeIcon icon={faFolderOpen} />}
                onClick={() => setBrowsing(true)}
              >
                Browse
              </Button>
            </Group>

            {!hasSelection && (
              <Text size='sm' c='dimmed'>
                Everything in this folder is imported. Use Browse to pick only some files and folders.
              </Text>
            )}

            {hasSelection && (
              <Stack gap={4}>
                <Group justify='space-between' gap='sm'>
                  <Text size='sm' c='dimmed'>
                    Only the {form.selected.length} selected {form.selected.length === 1 ? 'item is' : 'items are'}{' '}
                    imported, with their folders kept
                  </Text>
                  <Button variant='subtle' size='compact-sm' onClick={() => patch({ selected: [] })}>
                    Import the whole folder
                  </Button>
                </Group>
                {shownSelected.map((path) => (
                  <Text key={path} size='xs' ff='monospace' truncate>
                    {path}
                  </Text>
                ))}
                {form.selected.length > MAX_SHOWN_SELECTED && (
                  <Text size='xs' c='dimmed'>
                    and {form.selected.length - MAX_SHOWN_SELECTED} more
                  </Text>
                )}
              </Stack>
            )}

            <TextInput
              label='Destination in this server'
              value={form.destinationPath}
              onChange={(e) => patch({ destinationPath: e.currentTarget.value, wipe: false })}
              onBlur={() => patch({ destinationPath: normalizePath(form.destinationPath) })}
            />

            <Switch
              checked={shouldWipe}
              disabled={!wipeAllowed}
              onChange={(e) => patch({ wipe: e.currentTarget.checked })}
              label='Wipe existing server files'
              description={getWipeDescription()}
            />
            <Switch
              checked={form.startAfter}
              onChange={(e) => patch({ startAfter: e.currentTarget.checked })}
              label='Start the server afterwards'
              description='Only after a fully successful import'
            />

            {!ftp && (
              <div>
                <Button
                  variant='subtle'
                  size='compact-sm'
                  rightSection={<FontAwesomeIcon icon={advanced ? faChevronUp : faChevronDown} size='xs' />}
                  onClick={() => setAdvanced((value) => !value)}
                >
                  Advanced
                </Button>
                <Collapse expanded={advanced}>
                  <Stack gap='md' pt='sm'>
                    <TextInput
                      label='Host key fingerprint'
                      placeholder='SHA256:... or MD5:aa:bb:...'
                      value={form.conn.fingerprint}
                      onChange={(e) => patchConnection({ fingerprint: e.currentTarget.value })}
                      autoComplete='off'
                    />
                    <SimpleGrid cols={{ base: 1, sm: 2 }}>
                      <Select
                        label='Symlinks'
                        value={form.symlinkMode}
                        onChange={(value) => value && patch({ symlinkMode: value as SymlinkMode })}
                        data={[
                          { value: 'follow', label: 'Keep links, copy what outside ones point to' },
                          { value: 'safe', label: 'Keep links, skip ones pointing outside' },
                          { value: 'skip', label: 'Skip all links' },
                        ]}
                      />
                      <Select
                        label='Verification'
                        value={form.verification}
                        onChange={(value) => value && patch({ verification: value as 'size' | 'checksum' })}
                        data={[
                          { value: 'size', label: 'File sizes' },
                          { value: 'checksum', label: 'MD5 checksums' },
                        ]}
                      />
                    </SimpleGrid>
                  </Stack>
                </Collapse>
              </div>
            )}

            <StartImport
              server={server}
              canImport={canImport}
              connectionReady={connectionReady}
              request={importRequest}
              onStarted={(job) => {
                patch({ wipe: false });
                onStarted(job);
              }}
            />
          </Stack>
        </Card>
        <PartBoundary>
          <ImportPanels serverUuid={server} />
        </PartBoundary>
      </div>

      {browsing && (
        <RemoteBrowser
          server={server}
          connection={toConnection(form.conn)}
          initialPath={form.sourcePath}
          initialSelected={form.selected}
          maxSelected={maxSelected}
          onClose={() => setBrowsing(false)}
          onPickPath={(path) => {
            patch({ sourcePath: path, selected: [] });
            setBrowsing(false);
          }}
          onPickItems={(items) => {
            patch({ selected: items });
            setBrowsing(false);
          }}
        />
      )}
    </>
  );
}
