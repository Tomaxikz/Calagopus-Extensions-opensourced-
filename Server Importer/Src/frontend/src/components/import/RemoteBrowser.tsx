import { faFile, faFolder, faHouse, faLink, faTurnUp } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useQuery } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Table, { TableData, TableRow } from '@/elements/data-display/Table.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import Checkbox from '@/elements/input/Checkbox.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import Group from '@/elements/layout/Group.tsx';
import ScrollArea from '@/elements/layout/ScrollArea.tsx';
import Stack from '@/elements/layout/Stack.tsx';
import { Modal } from '@/elements/modals/Modal.tsx';
import Text from '@/elements/typography/Text.tsx';
import type { Connection } from '../../types/importer.ts';
import { api, type BrowseItem, keys } from '../../api/importer.ts';
import { formatBytes } from '../../lib/format.ts';
import { ancestorFolders, isInside, normalizePath, parentPath, pruneNested } from '../../lib/paths.ts';

const ITEM_ICONS = { directory: faFolder, symlink: faLink, file: faFile };

function sortItems(items: BrowseItem[]): BrowseItem[] {
  return [...items].sort((left, right) => {
    const leftIsDirectory = left.type === 'directory';
    const rightIsDirectory = right.type === 'directory';

    if (leftIsDirectory !== rightIsDirectory) {
      return leftIsDirectory ? -1 : 1;
    }

    return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
  });
}

export default function RemoteBrowser({
  server,
  connection,
  initialPath,
  initialSelected,
  maxSelected,
  onClose,
  onPickPath,
  onPickItems,
}: {
  server: string;
  connection: Connection;
  initialPath: string;
  initialSelected: string[];
  maxSelected: number;
  onClose: () => void;
  onPickPath: (path: string) => void;
  onPickItems: (items: string[]) => void;
}) {
  const browserId = useId();
  const home = normalizePath(initialPath);
  const [path, setPath] = useState(home);
  const [pathInput, setPathInput] = useState(home);
  const [selected, setSelected] = useState<string[]>(() => pruneNested(initialSelected));
  const [limitReached, setLimitReached] = useState(false);

  const query = useQuery({
    queryKey: [...keys(server), 'browse', browserId, path],
    queryFn: ({ signal }) => api.browse(server, connection, path, signal),
    retry: false,
    gcTime: 0,
    staleTime: 0,
  });

  const items = useMemo(() => sortItems(query.data?.items ?? []), [query.data]);
  const current = query.data?.path ?? path;

  const selectedPaths = useMemo(() => new Set(selected), [selected]);
  const partiallySelectedPaths = useMemo(() => ancestorFolders(selected), [selected]);
  const currentFolderSelected = useMemo(
    () => selected.some((item) => item === current || isInside(item, current)),
    [selected, current],
  );

  const selectablePaths = items.filter((item) => item.type !== 'symlink').map((item) => item.path);
  const allItemsSelected = selectablePaths.length > 0 && selectablePaths.every((path) => selectedPaths.has(path));
  const someItemsSelected = selectablePaths.some((path) => selectedPaths.has(path) || partiallySelectedPaths.has(path));

  const go = (next: string) => {
    const normalized = normalizePath(next);
    setPath(normalized);
    setPathInput(normalized);
  };

  const togglePaths = (paths: string[], checked: boolean) => {
    if (!checked) {
      const removed = new Set(paths);
      setSelected(selected.filter((path) => !removed.has(path)));
      setLimitReached(false);
      return;
    }

    const next = pruneNested([...selected, ...paths]);
    if (next.length > maxSelected) {
      setLimitReached(true);
      return;
    }

    setLimitReached(false);
    setSelected(next);
  };

  return (
    <Modal opened onClose={onClose} size='xl' title='Browse remote files'>
      <Stack gap='sm'>
        <Group wrap='nowrap' gap='xs'>
          <ActionIcon variant='default' size='lg' aria-label='Home' onClick={() => go(home)}>
            <FontAwesomeIcon icon={faHouse} />
          </ActionIcon>
          <ActionIcon
            variant='default'
            size='lg'
            aria-label='Parent folder'
            disabled={current === '/'}
            onClick={() => go(parentPath(current))}
          >
            <FontAwesomeIcon icon={faTurnUp} />
          </ActionIcon>
          <TextInput
            style={{ flexGrow: 1, minWidth: 0 }}
            value={pathInput}
            onChange={(e) => setPathInput(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                go(pathInput);
              }
            }}
            aria-label='Remote path'
            styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
          />
          <Button variant='default' onClick={() => go(pathInput)}>
            Go
          </Button>
        </Group>

        {query.error && <Alert color='red'>{httpErrorToHuman(query.error)}</Alert>}
        {limitReached && (
          <Alert color='yellow'>
            Select up to {maxSelected} files and folders. Your previous selection is unchanged.
          </Alert>
        )}

        <ScrollArea h={420} type='auto' offsetScrollbars>
          <Table columns={[{ className: 'w-10' }, 'Name', 'Size']} loading={query.isFetching} allowSelect={false}>
            <TableRow>
              <TableData>
                <Checkbox
                  aria-label='Select everything in this folder'
                  checked={currentFolderSelected || allItemsSelected}
                  indeterminate={!currentFolderSelected && !allItemsSelected && someItemsSelected}
                  disabled={currentFolderSelected || selectablePaths.length === 0}
                  onChange={(e) => togglePaths(selectablePaths, e.currentTarget.checked)}
                />
              </TableData>
              <TableData colSpan={2}>
                <Text size='sm' c='dimmed'>
                  {currentFolderSelected ? 'This whole folder is already selected' : 'Select everything in this folder'}
                </Text>
              </TableData>
            </TableRow>
            {items.map((item) => {
              const isDirectory = item.type === 'directory';
              const isSymlink = item.type === 'symlink';
              const checked = currentFolderSelected || selectedPaths.has(item.path);

              return (
                <TableRow key={item.path}>
                  <TableData>
                    <Checkbox
                      aria-label={`Select ${item.name}`}
                      checked={checked && !isSymlink}
                      indeterminate={!checked && partiallySelectedPaths.has(item.path)}
                      disabled={currentFolderSelected || isSymlink}
                      onChange={(e) => togglePaths([item.path], e.currentTarget.checked)}
                    />
                  </TableData>
                  <TableData>
                    <Group gap='xs' wrap='nowrap' style={{ minWidth: 0 }}>
                      <FontAwesomeIcon icon={ITEM_ICONS[item.type]} fixedWidth />
                      {isDirectory ? (
                        <Button variant='transparent' size='compact-sm' onClick={() => go(item.path)}>
                          {item.name}
                        </Button>
                      ) : (
                        <Text size='sm' truncate>
                          {item.name}
                        </Text>
                      )}
                    </Group>
                  </TableData>
                  <TableData>
                    <Text size='sm' c='dimmed' ta='right'>
                      {isDirectory ? '' : formatBytes(item.size)}
                    </Text>
                  </TableData>
                </TableRow>
              );
            })}
          </Table>
          {!query.isFetching && !query.error && items.length === 0 && (
            <Text size='sm' c='dimmed' ta='center' p='md'>
              This folder is empty
            </Text>
          )}
        </ScrollArea>

        <Group justify='space-between' gap='sm'>
          <Group gap='sm' style={{ minWidth: 0 }}>
            <Text size='sm' c='dimmed' truncate>
              {selected.length > 0 ? `${selected.length} selected` : current}
            </Text>
            {selected.length > 0 && (
              <Button variant='subtle' size='compact-sm' onClick={() => togglePaths(selected, false)}>
                Clear
              </Button>
            )}
          </Group>
          <Group gap='xs' wrap='wrap'>
            <Button variant='default' onClick={onClose}>
              Cancel
            </Button>
            {selected.length > 0 ? (
              <Button onClick={() => onPickItems(selected)}>Use {selected.length} selected</Button>
            ) : (
              <Button disabled={!query.data || !!query.error} onClick={() => onPickPath(current)}>
                Use this folder
              </Button>
            )}
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}
