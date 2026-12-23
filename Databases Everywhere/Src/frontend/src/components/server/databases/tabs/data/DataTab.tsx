import { faPen, faPlus, faTableColumns, faTrash } from '@fortawesome/free-solid-svg-icons';
import { Stack, Text } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import Alert from '@/elements/feedback/Alert.tsx';
import ConfirmationModal from '@/elements/modals/ConfirmationModal.tsx';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import type {
  DatabaseRecord,
  DataObject,
  ExplorerOverview,
  SchemaMutationInput,
} from '../../../../../types/databases.ts';
import {
  browseData,
  describeDataObject,
  getExplorer,
  mutateData,
  mutateDataBatch,
  mutateSchema,
} from '../../../../../api/data.ts';
import { dbevQueryKeys } from '../../../../../api/queryKeys.ts';
import defaultNamespace from '../../../../../server/databases/tabs/data/defaultNamespace.ts';
import inferColumns, { browseRowValue } from '../../../../../server/databases/tabs/data/inferColumns.ts';
import dataEditorTerminology from '../../../../../server/databases/tabs/data/terminology.ts';
import translations from '../../../../../translations.ts';
import ColumnsTable from './ColumnsTable.tsx';
import ObjectSidebar, { dataObjectKey } from './ObjectSidebar.tsx';
import RecordEditorModal from './RecordEditorModal.tsx';
import RowsTable from './RowsTable.tsx';
import SchemaEditorModal, { type SchemaMode } from './SchemaEditorModal.tsx';

const COLUMNS_PER_PAGE = 10;
const ROWS_PER_PAGE = 25;
const CACHE_TIME = 30_000;
const EMPTY_OBJECTS: DataObject[] = [];

function dataObjectMode(protocol: DatabaseRecord['protocol']) {
  switch (protocol) {
    case 'redis':
    case 'valkey':
      return 'key';
    case 'mongodb':
    case 'qdrant':
      return 'collection';
    default:
      return 'table';
  }
}

export default function DataTab({ server, database }: { server: string; database: DatabaseRecord }) {
  const { t } = translations.useTranslations();
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const terminology = dataEditorTerminology(database.protocol);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [objectSearch, setObjectSearch] = useState('');
  const deferredObjectSearch = useDeferredValue(objectSearch);

  const [columnPage, setColumnPage] = useState(1);
  const [rowSearch, setRowSearch] = useState('');
  const deferredRowSearch = useDeferredValue(rowSearch);
  const [rowPage, setRowPage] = useState(1);
  const [selectedRow, setSelectedRow] = useState<{ index: number; value: unknown } | null>(null);
  const [selectedRows, setSelectedRows] = useState<Map<number, unknown>>(new Map());

  const [editorMode, setEditorMode] = useState<'insert' | 'update'>('insert');
  const [editorOpen, setEditorOpen] = useState(false);
  const [deleteRowOpen, setDeleteRowOpen] = useState(false);
  const [deleteRowsOpen, setDeleteRowsOpen] = useState(false);
  const [deleteObjectOpen, setDeleteObjectOpen] = useState(false);
  const [schemaMode, setSchemaMode] = useState<SchemaMode | null>(null);
  const [schemaColumn, setSchemaColumn] = useState<string | null>(null);
  const mutationInProgress = useRef(false);
  const [mutating, setMutating] = useState(false);
  const readOnly = !database.mutations_allowed;
  const hasWritePermission = useServerCan('databases-everywhere.data-write');
  const canWrite = hasWritePermission && !readOnly;

  const explorer = useQuery({
    queryKey: dbevQueryKeys.databaseExplorer(server, database.uuid),
    queryFn: () => getExplorer(server, database.uuid),
    retry: false,
    staleTime: CACHE_TIME,
    refetchOnWindowFocus: false,
  });
  const objects = explorer.data?.objects ?? EMPTY_OBJECTS;
  const selected = useMemo(
    () => objects.find((object) => dataObjectKey(object) === selectedKey) ?? null,
    [objects, selectedKey],
  );
  const normalizedObjectSearch = deferredObjectSearch.trim().toLowerCase();
  const filteredObjects = useMemo(
    () =>
      objects.filter((object) => {
        if (!normalizedObjectSearch) {
          return true;
        }
        return [object.namespace, object.name, object.kind]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(normalizedObjectSearch));
      }),
    [normalizedObjectSearch, objects],
  );
  useEffect(() => {
    if (!selected) {
      setSelectedKey(objects[0] ? dataObjectKey(objects[0]) : null);
    }
  }, [objects, selected]);

  const supportsColumns = ['postgres', 'mysql', 'mariadb', 'clickhouse'].includes(database.protocol);
  const objectMode = dataObjectMode(database.protocol);
  const keyValue = objectMode === 'key';
  const collections = objectMode === 'collection';
  const supportsObjectChanges = supportsColumns || database.protocol === 'mongodb';
  const canChangeColumns = canWrite && supportsColumns;
  const canRenameObject = canWrite && supportsColumns;
  const canDeleteObject = canWrite && supportsObjectChanges;
  const fallbackNamespace = defaultNamespace(database.protocol, database.database_name);
  const renameObjectLabel = t('server.dataEditor.renameTable', {});
  const deleteObjectLabel = collections
    ? t('server.dataEditor.deleteCollection', {})
    : t('server.dataEditor.deleteTable', {});
  const createObjectLabel = keyValue
    ? terminology.records.create
    : collections
      ? t('server.dataEditor.newCollection', {})
      : t('server.dataEditor.newTable', {});

  const rowQueryKey = dbevQueryKeys.databaseRows(
    server,
    database.uuid,
    selected?.namespace ?? null,
    selected?.name ?? '',
    rowPage,
  );

  const rows = useQuery({
    queryKey: rowQueryKey,
    queryFn: () =>
      browseData(
        server,
        database.uuid,
        selected!.name,
        selected!.namespace,
        (rowPage - 1) * ROWS_PER_PAGE,
        ROWS_PER_PAGE,
      ),
    enabled: Boolean(selected && explorer.isSuccess && !explorer.isFetching),
    retry: false,
    staleTime: CACHE_TIME,
    refetchOnWindowFocus: false,
    placeholderData: (previous, previousQuery) => {
      const previousKey = previousQuery?.queryKey;
      if (!previousKey || !selected || previousKey.length !== rowQueryKey.length) {
        return undefined;
      }

      return rowQueryKey.slice(0, -1).every((part, index) => previousKey[index] === part) ? previous : undefined;
    },
  });

  const schema = useQuery({
    queryKey: dbevQueryKeys.databaseSchema(server, database.uuid, selected?.namespace ?? null, selected?.name ?? ''),
    queryFn: () => describeDataObject(server, database.uuid, selected!.name, selected!.namespace),
    enabled: Boolean(selected && supportsColumns && explorer.isSuccess && !explorer.isFetching),
    retry: false,
    staleTime: CACHE_TIME,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    setRowPage(1);
    setColumnPage(1);
    setRowSearch('');
    setSelectedRow(null);
    setSelectedRows(new Map());
  }, [selectedKey]);

  useEffect(() => {
    const result = rows.data;
    if (rows.isFetching || rows.isPlaceholderData || !result) {
      return;
    }

    if (rowPage > 1 && result.rows.length === 0) {
      setRowPage(rowPage - 1);
    }
  }, [rowPage, rows.data, rows.isFetching, rows.isPlaceholderData]);

  const inferredColumns = useMemo(() => inferColumns(rows.data), [rows.data]);
  const columnDefinitions = schema.data ?? inferredColumns;
  const columnsInferred = !schema.data;
  const columnNames = columnDefinitions.map((column) => column.name);
  const recordColumns = rows.data?.columns.length ? rows.data.columns : columnNames;
  const rowActionsPending = mutating || explorer.isFetching || rows.isFetching || rows.isPlaceholderData;
  const readOnlyReason = keyValue ? browseRowValue(rows.data?.rows[0], 'read_only_reason', -1) : undefined;
  useEffect(() => {
    const totalPages = Math.max(1, Math.ceil(columnDefinitions.length / COLUMNS_PER_PAGE));
    if (columnPage > totalPages) {
      setColumnPage(totalPages);
    }
  }, [columnDefinitions.length, columnPage]);
  const visibleRows = useMemo(() => {
    const needle = deferredRowSearch.trim().toLowerCase();
    const resultRows = (rows.data?.rows ?? []).map((value, index) => ({ value, index }));
    return needle
      ? resultRows.filter(({ value }) => (JSON.stringify(value) ?? String(value ?? '')).toLowerCase().includes(needle))
      : resultRows;
  }, [deferredRowSearch, rows.data]);

  const chooseObject = (object: DataObject) => {
    const key = dataObjectKey(object);
    if (key === selectedKey) {
      return;
    }
    setSelectedKey(key);
    setRowPage(1);
  };

  const closeMutationUi = () => {
    setEditorOpen(false);
    setDeleteRowOpen(false);
    setDeleteRowsOpen(false);
    setDeleteObjectOpen(false);
    setSchemaMode(null);
    setSchemaColumn(null);
    setSelectedRow(null);
    setSelectedRows(new Map());
  };

  const runMutation = async (operation: () => Promise<unknown>, message: string) => {
    if (readOnly) {
      throw new Error(database.mutation_block_reason || 'This database is in read-only compatibility mode.');
    }
    if (!hasWritePermission) {
      throw new Error('You do not have permission to edit this database.');
    }
    if (mutationInProgress.current) {
      throw new Error('A database change is already in progress.');
    }

    mutationInProgress.current = true;
    setMutating(true);
    try {
      await operation();
      closeMutationUi();
      addToast(message, 'success');
    } finally {
      mutationInProgress.current = false;
      setMutating(false);
    }
  };

  const refreshRows = () => queryClient.invalidateQueries({ queryKey: rowQueryKey.slice(0, -1) });

  const saveRecord = async (value: unknown, keyName: string) => {
    const newKey = keyValue && editorMode === 'insert';
    const object = newKey ? keyName : selected?.name;
    const namespace = newKey ? null : selected?.namespace;
    if (!object || (editorMode === 'update' && !selectedRow)) {
      return;
    }

    await runMutation(
      () =>
        mutateData(server, database.uuid, {
          operation: editorMode,
          namespace,
          object,
          original: editorMode === 'update' ? selectedRow?.value : undefined,
          value,
        }),
      terminology.records.saved,
    );

    if (newKey) {
      updateExplorerObject(null, { name: object, namespace: null, kind: 'key', metadata: {} });
    } else {
      void refreshRows();
    }
  };

  const deleteRecord = async () => {
    if (!selected || !selectedRow) {
      return;
    }
    await runMutation(
      () =>
        mutateData(server, database.uuid, {
          operation: 'delete',
          namespace: selected.namespace,
          object: selected.name,
          original: selectedRow.value,
        }),
      terminology.records.deleted,
    );
    if (keyValue) {
      updateExplorerObject(selected, null);
    } else {
      void refreshRows();
    }
  };

  const deleteSelectedRecords = async () => {
    if (!selected || selectedRows.size === 0) {
      return;
    }
    try {
      await runMutation(
        () =>
          mutateDataBatch(server, database.uuid, {
            operation: 'delete',
            namespace: selected.namespace,
            object: selected.name,
            originals: Array.from(selectedRows.values()),
          }),
        terminology.records.selectedDeleted(selectedRows.size),
      );
    } catch (error) {
      if (keyValue) {
        void explorer.refetch();
      }
      throw error;
    } finally {
      // The server can delete some of the rows before returning an error.
      setDeleteRowsOpen(false);
      setSelectedRow(null);
      setSelectedRows(new Map());
      if (!keyValue) {
        void refreshRows();
      }
    }
    if (keyValue) {
      updateExplorerObject(selected, null);
    }
  };

  const toggleRow = (value: unknown, index: number, checked: boolean) => {
    setSelectedRows((current) => {
      const next = new Map(current);
      if (checked) {
        next.set(index, value);
      } else {
        next.delete(index);
      }
      return next;
    });
  };

  const toggleVisibleRows = (visible: { value: unknown; index: number }[], checked: boolean) => {
    setSelectedRows((current) => {
      const next = new Map(current);
      for (const row of visible) {
        if (checked) {
          next.set(row.index, row.value);
        } else {
          next.delete(row.index);
        }
      }
      return next;
    });
  };

  const updateExplorerObject = (previous: DataObject | null, next: DataObject | null) => {
    const previousKey = previous && dataObjectKey(previous);
    const nextKey = next && dataObjectKey(next);
    const queryKey = dbevQueryKeys.databaseExplorer(server, database.uuid);
    queryClient.setQueryData<ExplorerOverview>(queryKey, (current) => {
      if (!current) {
        return;
      }

      const objects = current.objects.filter((object) => {
        const key = dataObjectKey(object);
        return key !== previousKey && key !== nextKey;
      });
      if (next) {
        objects.push(next);
        objects.sort((left, right) => dataObjectKey(left).localeCompare(dataObjectKey(right)));
      }
      return { ...current, objects };
    });
    if (previous) {
      const { name, namespace } = previous;
      queryClient.removeQueries({
        queryKey: dbevQueryKeys.databaseRows(server, database.uuid, namespace, name, 1).slice(0, -1),
      });
      queryClient.removeQueries({ queryKey: dbevQueryKeys.databaseSchema(server, database.uuid, namespace, name) });
    }
    setSelectedKey(nextKey);
    void explorer.refetch();
  };

  const changeSchema = async (input: SchemaMutationInput) => {
    await runMutation(() => mutateSchema(server, database.uuid, input), t('server.dataEditor.structureUpdated', {}));
    switch (input.operation) {
      case 'create_object':
        updateExplorerObject(null, {
          name: input.object,
          namespace: input.namespace ?? fallbackNamespace,
          kind: collections ? 'collection' : 'base table',
          metadata: {},
        });
        break;
      case 'rename_object':
        if (selected && input.new_name) {
          updateExplorerObject(selected, { ...selected, name: input.new_name });
        }
        break;
      case 'delete_object':
        updateExplorerObject(selected, null);
        break;
      default:
        void Promise.all([schema.refetch(), refreshRows()]);
    }
  };

  const deleteObject = async () => {
    if (!selected) {
      return;
    }
    await changeSchema({
      operation: 'delete_object',
      namespace: selected.namespace,
      object: selected.name,
      confirm: true,
    });
  };

  const openRowEditor = (mode: 'insert' | 'update', value?: unknown, index?: number) => {
    setEditorMode(mode);
    setSelectedRow(mode === 'update' && index !== undefined ? { value, index } : null);
    setEditorOpen(true);
  };

  const openColumnEditor = (mode: 'rename_column' | 'delete_column', column: string) => {
    setSchemaColumn(column);
    setSchemaMode(mode);
  };

  return (
    <Stack mt='md'>
      {readOnly && (
        <Alert color='yellow'>
          {database.mutation_block_reason ||
            'Structure and records remain browsable, but editing is disabled until this database host matches API 0.17.0.'}
        </Alert>
      )}
      <div className='flex flex-col items-start gap-4 xl:flex-row'>
        <div className='w-full xl:sticky xl:top-4 xl:w-72 xl:shrink-0'>
          <ObjectSidebar
            objects={filteredObjects}
            total={objects.length}
            loading={explorer.isFetching && !explorer.data}
            refreshing={explorer.isFetching}
            error={explorer.error ? httpErrorToHuman(explorer.error) : null}
            selectedKey={selectedKey}
            search={objectSearch}
            mode={objectMode}
            createLabel={canWrite && (supportsObjectChanges || keyValue) ? createObjectLabel : undefined}
            onSearch={setObjectSearch}
            onSelect={chooseObject}
            onCreate={() => (keyValue ? openRowEditor('insert') : setSchemaMode('create_object'))}
            onRefresh={() => void explorer.refetch()}
            menuItems={
              !canWrite || mutating
                ? undefined
                : [
                    {
                      type: 'action',
                      icon: faPlus,
                      label: terminology.records.create,
                      hidden: keyValue,
                      onClick: () => openRowEditor('insert'),
                    },
                    {
                      type: 'action',
                      icon: faTableColumns,
                      label: t('server.dataEditor.addColumn', {}),
                      hidden: !canChangeColumns,
                      onClick: () => setSchemaMode('add_column'),
                    },
                    { type: 'divider', hidden: !canDeleteObject },
                    {
                      type: 'action',
                      icon: faPen,
                      label: renameObjectLabel,
                      hidden: !canRenameObject,
                      onClick: () => setSchemaMode('rename_object'),
                    },
                    {
                      type: 'action',
                      icon: faTrash,
                      color: 'red',
                      label: deleteObjectLabel,
                      hidden: !canDeleteObject,
                      onClick: () => setDeleteObjectOpen(true),
                    },
                  ]
            }
          />
        </div>

        <div className='w-full min-w-0 flex-1'>
          <Stack gap='sm'>
            {selected ? (
              <>
                {schema.error && supportsColumns && (
                  <Alert color='yellow'>
                    {t('server.dataEditor.schemaLoadFailed', { error: httpErrorToHuman(schema.error) })}
                  </Alert>
                )}
                <ColumnsTable
                  columns={columnDefinitions}
                  page={columnPage}
                  perPage={COLUMNS_PER_PAGE}
                  loading={supportsColumns ? schema.isFetching && !schema.data : rows.isFetching && !rows.data}
                  inferred={columnsInferred}
                  renameObjectLabel={renameObjectLabel}
                  deleteObjectLabel={deleteObjectLabel}
                  labels={terminology.structure}
                  supportsColumnMutations={canChangeColumns}
                  canRenameObject={canRenameObject}
                  canDeleteObject={canDeleteObject}
                  onPage={setColumnPage}
                  onAdd={() => setSchemaMode('add_column')}
                  onRenameColumn={(column) => openColumnEditor('rename_column', column)}
                  onDeleteColumn={(column) => openColumnEditor('delete_column', column)}
                  onRenameObject={() => setSchemaMode('rename_object')}
                  onDeleteObject={() => setDeleteObjectOpen(true)}
                />
                {typeof readOnlyReason === 'string' && <Alert color='yellow'>{readOnlyReason}</Alert>}
                <RowsTable
                  output={rows.data ?? null}
                  columns={recordColumns}
                  visibleRows={visibleRows}
                  page={rowPage}
                  perPage={ROWS_PER_PAGE}
                  loading={rows.isFetching && !rows.data}
                  error={rows.error ? httpErrorToHuman(rows.error) : null}
                  protocol={database.protocol}
                  labels={terminology.records}
                  canInsert={canWrite}
                  canEdit={canWrite && !readOnlyReason}
                  canDelete={canWrite}
                  actionsPending={rowActionsPending}
                  selectedIndex={selectedRow?.index ?? null}
                  selectedIndexes={new Set(selectedRows.keys())}
                  bulkDeleting={mutating && deleteRowsOpen}
                  filter={rowSearch}
                  onFilter={setRowSearch}
                  onPage={(page) => {
                    if (rowActionsPending) {
                      return;
                    }
                    setSelectedRow(null);
                    setSelectedRows(new Map());
                    setRowPage(page);
                  }}
                  onSelect={(value, index) => setSelectedRow({ value, index })}
                  onToggle={toggleRow}
                  onToggleAll={toggleVisibleRows}
                  onClearSelection={() => setSelectedRows(new Map())}
                  onDeleteSelected={() => setDeleteRowsOpen(true)}
                  onInsert={() => openRowEditor('insert')}
                  onEdit={(value, index) => openRowEditor('update', value, index)}
                  onDelete={(value, index) => {
                    setSelectedRow({ value, index });
                    setDeleteRowOpen(true);
                  }}
                />
              </>
            ) : (
              <Text size='sm' c='dimmed'>
                {terminology.emptySelection}
              </Text>
            )}
          </Stack>
        </div>
      </div>

      <RecordEditorModal
        opened={canWrite && editorOpen}
        onClose={() => setEditorOpen(false)}
        protocol={database.protocol}
        structured={supportsColumns}
        labels={terminology.records}
        columns={recordColumns}
        value={editorMode === 'update' ? selectedRow?.value : {}}
        mode={editorMode}
        loading={mutating}
        onSave={saveRecord}
      />
      {canWrite && schemaMode && (
        <SchemaEditorModal
          key={schemaMode}
          onClose={() => {
            setSchemaMode(null);
            setSchemaColumn(null);
          }}
          mode={schemaMode}
          protocol={database.protocol}
          namespace={selected?.namespace ?? fallbackNamespace}
          object={selected?.name}
          columns={columnNames}
          initialColumn={schemaColumn}
          loading={mutating}
          onSubmit={changeSchema}
        />
      )}
      <ConfirmationModal
        opened={canWrite && deleteRowOpen}
        onClose={() => setDeleteRowOpen(false)}
        title={terminology.records.delete}
        confirm={terminology.records.delete}
        onConfirmed={deleteRecord}
      >
        {terminology.records.deleteWarning}
      </ConfirmationModal>
      <ConfirmationModal
        opened={canWrite && deleteRowsOpen}
        onClose={() => setDeleteRowsOpen(false)}
        title={terminology.records.deleteSelectedTitle(selectedRows.size)}
        confirm={terminology.records.deleteSelected}
        onConfirmed={deleteSelectedRecords}
      >
        {terminology.records.deleteSelectedWarning(selectedRows.size)}
      </ConfirmationModal>
      <ConfirmationModal
        opened={canDeleteObject && deleteObjectOpen}
        onClose={() => setDeleteObjectOpen(false)}
        title={deleteObjectLabel}
        confirm={deleteObjectLabel}
        onConfirmed={deleteObject}
      >
        {t('server.dataEditor.deleteObjectWarning', { name: selected?.name ?? '' })}
      </ConfirmationModal>
    </Stack>
  );
}
