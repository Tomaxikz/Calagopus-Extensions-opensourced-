import { faDatabase, faPlus } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Menu, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import {
  Children,
  cloneElement,
  Fragment,
  isValidElement,
  type ReactElement,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useMemo,
  useState,
} from 'react';
import { useNavigate } from 'react-router';
import type { Props as ServerContentContainerProps } from '@/elements/containers/ServerContentContainer.tsx';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import Table from '@/elements/data-display/Table.tsx';
import Alert from '@/elements/feedback/Alert.tsx';
import ConditionalTooltip from '@/elements/overlays/ConditionalTooltip.tsx';
import { usePollingResource } from '@/plugins/resource/usePollingResource.ts';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useTranslations } from '@/providers/TranslationProvider.tsx';
import { useServerStore } from '@/stores/server.ts';
import type { DatabaseList, DatabaseRecord } from '../../../../types/databases.ts';
import { dbevQueryKeys } from '../../../../api/queryKeys.ts';
import { getServerPools } from '../../../../api/sharedPools.ts';
import {
  serverHasDatabasesEverywhere,
  useDatabasesEverywhere,
  withCreatedDatabase,
} from '../../../../hooks/useDatabasesEverywhere.ts';
import { creationBlock } from '../../../../server/databases/list/databasePlacement.ts';
import { type DatabaseInventoryRow, databaseInventoryRows } from '../../../../server/pools/poolPresentation.ts';
import translations from '../../../../translations.ts';
import PoolTableRow from '../../pools/PoolTableRow.tsx';
import CreateDatabaseModal from './CreateDatabaseModal.tsx';
import DatabaseListLiveUpdates from './DatabaseListLiveUpdates.tsx';
import DatabaseTableRow, { type DatabaseTableLayout } from './DatabaseTableRow.tsx';

interface NativePagination {
  total: number;
  perPage: number;
  page: number;
  data: unknown[];
}

interface NativeTableProps {
  columns: unknown[];
  pagination?: NativePagination;
  children?: ReactNode;
}

interface NativeCreateButton {
  disabled: boolean;
  onClick?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  permission?: string;
}

function findNativeCreateButton(node: ReactNode, permission?: string): NativeCreateButton | null {
  let match: NativeCreateButton | null = null;
  Children.forEach(node, (child) => {
    if (match || !isValidElement(child)) {
      return;
    }
    const props = child.props as {
      action?: unknown;
      children?: ReactNode;
      disabled?: boolean;
      onClick?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
    };
    const inheritedPermission = typeof props.action === 'string' ? props.action : permission;
    if (child.type === Button) {
      match = {
        disabled: Boolean(props.disabled),
        onClick: props.onClick,
        permission: inheritedPermission,
      };
      return;
    }
    match = findNativeCreateButton(props.children, inheritedPermission);
  });
  return match;
}

function countTables(node: ReactNode): number {
  let count = 0;
  Children.forEach(node, (child) => {
    if (!isValidElement(child)) {
      return;
    }
    if (child.type === Table) {
      count += 1;
      return;
    }

    count += countTables((child.props as { children?: ReactNode }).children);
  });
  return count;
}

function mergeRowsIntoTable(
  node: ReactNode,
  targetTable: number,
  tableIndex: { value: number },
  rows: DatabaseInventoryRow[],
  memoryColumn: string,
  statusColumn: string,
): ReactNode {
  return Children.map(node, (child) => {
    if (!isValidElement(child)) {
      return child;
    }

    if (child.type === Table) {
      const currentTable = tableIndex.value;
      tableIndex.value += 1;
      if (currentTable !== targetTable) {
        return child;
      }

      const table = child as ReactElement<NativeTableProps>;
      const pagination = table.props.pagination;
      const selectable = typeof table.props.columns[0] !== 'string';
      const offset = selectable ? 1 : 0;
      const layout: DatabaseTableLayout = table.props.columns[offset + 3] === memoryColumn ? 'agent' : 'classic';
      const showProviderRows = !pagination || pagination.page === 1;
      const columns = [...table.props.columns];
      columns[offset + 5] = statusColumn;
      const mergedPagination = pagination
        ? {
            ...pagination,
            total: Math.max(pagination.total, pagination.data.length + (showProviderRows ? rows.length : 0)),
          }
        : undefined;

      return cloneElement(
        table,
        { columns, pagination: mergedPagination },
        table.props.children,
        showProviderRows
          ? rows.map((row) =>
              row.kind === 'pool' ? (
                <PoolTableRow
                  view={row.view}
                  layout={layout}
                  selectable={selectable}
                  key={`pool-${row.view.pool.runtime_id}`}
                />
              ) : (
                <DatabaseTableRow
                  database={row.database}
                  layout={layout}
                  selectable={selectable}
                  key={`dbev-${row.database.uuid}`}
                />
              ),
            )
          : null,
      );
    }

    const props = child.props as { children?: ReactNode };
    if (props.children === undefined) {
      return child;
    }

    return cloneElement(
      child as ReactElement<{ children?: ReactNode }>,
      undefined,
      mergeRowsIntoTable(props.children, targetTable, tableIndex, rows, memoryColumn, statusColumn),
    );
  });
}

function hasManagedInventory(data?: DatabaseList) {
  if (!data) {
    return false;
  }

  return data.provider_available || data.databases.length > 0 || Object.keys(data.shared_pool_ids ?? {}).length > 0;
}

function CombinedDatabaseUsage({ fallback }: { fallback?: string }) {
  const { t } = useTranslations();
  const server = useServerStore((state) => state.server);
  const canRead = useServerCan('databases-everywhere.read');
  const enabled = serverHasDatabasesEverywhere(server);
  const query = useDatabasesEverywhere(server.uuid, canRead && enabled);

  if (!enabled || !canRead || !query.data || !hasManagedInventory(query.data)) {
    return fallback ?? null;
  }

  return t('pages.server.databases.subtitle', {
    current: query.data.database_usage,
    max: query.data.database_limit,
  });
}

function canCreateNativeDatabase(permission: string | undefined, classic: boolean, agent: boolean) {
  switch (permission) {
    case 'databases.create':
      return classic;
    case 'database-instances.create':
      return agent;
    default:
      return classic || agent;
  }
}

function DatabaseCreateAction({ nativeAction }: { nativeAction?: ReactNode }) {
  const { t } = translations.useTranslations();
  const server = useServerStore((state) => state.server);
  const canRead = useServerCan('databases-everywhere.read');
  const canCreate = useServerCan('databases-everywhere.create');
  const canCreateClassic = useServerCan('databases.create');
  const canCreateAgent = useServerCan('database-instances.create');
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [opened, setOpened] = useState(false);
  const enabled = serverHasDatabasesEverywhere(server);
  const query = useDatabasesEverywhere(server.uuid, canRead && enabled);

  const nativeButton = useMemo(() => findNativeCreateButton(nativeAction), [nativeAction]);
  const data = query.data;
  if (!enabled || !canRead || !data) {
    return nativeAction ?? null;
  }

  if (!data.provider_available && data.databases.length === 0) {
    return nativeAction ?? null;
  }

  const block = creationBlock(data);
  const provisioningEnabled = data.provider_available && data.provisioning_enabled;
  const disabled = !provisioningEnabled || block !== null;
  const blockLabel = block === 'noProtocol' ? t('server.noProtocolAvailable', {}) : t('server.limitReached', {});
  const disabledReason = provisioningEnabled
    ? blockLabel
    : data.provisioning_block_reason || t('server.provisioningDisabled', {});

  const onCreated = (database: DatabaseRecord) => {
    queryClient.setQueryData<DatabaseList>(dbevQueryKeys.databaseList(server.uuid), (current) =>
      withCreatedDatabase(current, database),
    );
    navigate(`/server/${server.uuidShort}/databases/dbev/${database.uuid}`);
  };

  const createModal = (
    <CreateDatabaseModal
      opened={opened}
      server={server.uuid}
      configuration={data}
      onClose={() => setOpened(false)}
      onCreated={onCreated}
    />
  );

  if (!nativeButton) {
    return (
      <Fragment>
        {nativeAction}
        {canCreate && (
          <ConditionalTooltip enabled={disabled} label={disabledReason}>
            <Button
              color='blue'
              leftSection={<FontAwesomeIcon icon={faPlus} />}
              onClick={() => setOpened(true)}
              disabled={disabled}
            >
              {t('server.addDbevDatabase', {})}
            </Button>
          </ConditionalTooltip>
        )}
        {createModal}
      </Fragment>
    );
  }

  const canUseNative = canCreateNativeDatabase(nativeButton.permission, canCreateClassic, canCreateAgent);
  if (!canUseNative && !canCreate) {
    return null;
  }

  return (
    <Fragment>
      <Menu position='bottom-end' shadow='md' width={280}>
        <Menu.Target>
          <Button color='blue' leftSection={<FontAwesomeIcon icon={faPlus} />}>
            {t('server.addDatabase', {})}
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          {canUseNative && (
            <Menu.Item
              leftSection={<FontAwesomeIcon icon={faDatabase} />}
              disabled={nativeButton.disabled}
              onClick={(event) => nativeButton.onClick?.(event)}
            >
              <Text size='sm'>{t('server.standardDatabase', {})}</Text>
              <Text size='xs' c='dimmed'>
                {t('server.standardDatabaseDescription', {})}
              </Text>
            </Menu.Item>
          )}
          {canCreate && (
            <ConditionalTooltip enabled={disabled} label={disabledReason}>
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={faDatabase} />}
                disabled={disabled}
                onClick={() => setOpened(true)}
              >
                <Text size='sm'>{t('server.managedDatabase', {})}</Text>
                <Text size='xs' c='dimmed'>
                  {t('server.managedDatabaseDescription', {})}
                </Text>
              </Menu.Item>
            </ConditionalTooltip>
          )}
        </Menu.Dropdown>
      </Menu>
      {createModal}
    </Fragment>
  );
}

function countSectionActions(node: ReactNode): number {
  let count = 0;
  Children.forEach(node, (child) => {
    if (!isValidElement(child)) {
      return;
    }
    const props = child.props as { action?: ReactNode; search?: unknown; setSearch?: unknown; children?: ReactNode };
    if (props.action !== undefined && props.search !== undefined && props.setSearch !== undefined) {
      count += 1;
    }
    count += countSectionActions(props.children);
  });
  return count;
}

function injectCreateAction(node: ReactNode, target: number, index: { value: number }): ReactNode {
  return Children.map(node, (child) => {
    if (!isValidElement(child)) {
      return child;
    }
    const props = child.props as { action?: ReactNode; search?: unknown; setSearch?: unknown; children?: ReactNode };
    if (props.action !== undefined && props.search !== undefined && props.setSearch !== undefined) {
      const current = index.value++;
      if (current === target) {
        return cloneElement(child as ReactElement<{ action?: ReactNode }>, {
          action: <DatabaseCreateAction nativeAction={props.action} />,
        });
      }
    }
    if (props.children === undefined) {
      return child;
    }
    return cloneElement(
      child as ReactElement<{ children?: ReactNode }>,
      undefined,
      injectCreateAction(props.children, target, index),
    );
  });
}

function IntegratedDatabaseRows({ nativeChildren, search = '' }: { nativeChildren: ReactNode; search?: string }) {
  const { t } = useTranslations();
  const { t: et } = translations.useTranslations();
  const server = useServerStore((state) => state.server);
  const canRead = useServerCan('databases-everywhere.read');
  const enabled = serverHasDatabasesEverywhere(server);
  const query = useDatabasesEverywhere(server.uuid, canRead && enabled);
  const canReadPools = useServerCan('databases-everywhere.pools-read');
  const pools = usePollingResource({
    queryKey: dbevQueryKeys.serverPools(server.uuid),
    queryFn: () => getServerPools(server.uuid),
    interval: 5_000,
    enabled: enabled && canReadPools,
    silent: true,
  });

  const rows = useMemo(
    () =>
      databaseInventoryRows(
        server.uuid,
        canRead ? (query.data?.databases ?? []) : [],
        pools.error ? undefined : pools.data,
        canReadPools,
        search,
      ),
    [server.uuid, query.data, pools.data, pools.error, canRead, canReadPools, search],
  );

  if (!enabled || (!canRead && !canReadPools)) {
    return nativeChildren;
  }

  if (!hasManagedInventory(query.data) && !pools.data?.length && !pools.error) {
    return nativeChildren;
  }

  const poolError =
    canReadPools && pools.error ? (
      <Alert color='red'>
        {httpErrorToHuman(pools.error)}
        <Button variant='default' ml='md' size='xs' loading={pools.loading} onClick={() => void pools.refetch()}>
          {et('common.refresh', {})}
        </Button>
      </Alert>
    ) : null;

  const sectionActionCount = countSectionActions(nativeChildren);
  const childrenWithAction = sectionActionCount
    ? injectCreateAction(nativeChildren, sectionActionCount - 1, { value: 0 })
    : nativeChildren;
  const tableCount = countTables(childrenWithAction);
  if (tableCount > 0) {
    return (
      <>
        <DatabaseListLiveUpdates server={server.uuid} databases={canRead ? (query.data?.databases ?? []) : []} />
        {mergeRowsIntoTable(
          childrenWithAction,
          tableCount - 1,
          { value: 0 },
          rows,
          t('common.form.memory', {}),
          t('common.table.columns.status', {}),
        )}
        {poolError}
      </>
    );
  }

  const pagination: NativePagination = {
    total: rows.length,
    perPage: Math.max(rows.length, 1),
    page: 1,
    data: rows,
  };

  return (
    <>
      <DatabaseListLiveUpdates server={server.uuid} databases={canRead ? (query.data?.databases ?? []) : []} />
      {childrenWithAction}
      <Table
        columns={[
          t('common.table.columns.name', {}),
          t('common.table.columns.type', {}),
          t('common.table.columns.address', {}),
          t('common.table.columns.username', {}),
          t('common.table.columns.size', {}),
          t('common.table.columns.status', {}),
          '',
        ]}
        pagination={pagination}
        allowSelect={false}
      >
        {rows.map((row) =>
          row.kind === 'pool' ? (
            <PoolTableRow view={row.view} layout='classic' key={`pool-${row.view.pool.runtime_id}`} />
          ) : (
            <DatabaseTableRow database={row.database} layout='classic' key={`dbev-${row.database.uuid}`} />
          ),
        )}
      </Table>
      {poolError}
    </>
  );
}

export function integrateNativeDatabasesContainer(props: ServerContentContainerProps): ServerContentContainerProps {
  return {
    ...props,
    subtitle: (<CombinedDatabaseUsage fallback={props.subtitle} />) as unknown as string,
    contentRight: <DatabaseCreateAction nativeAction={props.contentRight} />,
    children: <IntegratedDatabaseRows nativeChildren={props.children} search={props.search} />,
  };
}
