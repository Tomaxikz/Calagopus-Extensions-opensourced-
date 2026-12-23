import { useQueryClient } from '@tanstack/react-query';
import { Fragment, useMemo } from 'react';
import type { DatabaseList, DatabaseRecord } from '../../../../types/databases.ts';
import { getDatabaseStatus } from '../../../../api/client.ts';
import { scannerRestartBlockedState } from '../../../../api/normalizers.ts';
import { dbevQueryKeys } from '../../../../api/queryKeys.ts';
import { useDatabaseMonitoringEvents } from '../../../../hooks/useDatabaseWebSockets.ts';
import { databaseMonitoringGroups } from '../../../../server/live/monitoringGroups.ts';

interface NodeDatabaseGroup {
  key: string;
  databases: DatabaseRecord[];
}

export default function DatabaseListLiveUpdates({
  server,
  databases,
}: {
  server: string;
  databases: DatabaseRecord[];
}) {
  const groups = useMemo(() => databaseMonitoringGroups(databases), [databases]);

  return (
    <Fragment>
      {groups.map((group) => (
        <NodeDatabaseMonitor server={server} group={group} key={group.key} />
      ))}
    </Fragment>
  );
}

function NodeDatabaseMonitor({ server, group }: { server: string; group: NodeDatabaseGroup }) {
  const queryClient = useQueryClient();
  const instances = group.databases.map((database) => database.uuid);

  const markMonitoringStale = (stale: boolean) => {
    const databaseIds = new Set(instances);
    queryClient.setQueryData<DatabaseList>(dbevQueryKeys.databaseList(server), (current) => {
      if (!current) {
        return current;
      }
      let changed = false;
      const databases = current.databases.map((database) => {
        if (!databaseIds.has(database.uuid)) {
          return database;
        }
        if (database.metadata.panel_monitoring_stale === stale) {
          return database;
        }
        changed = true;
        return {
          ...database,
          metadata: { ...database.metadata, panel_monitoring_stale: stale },
        };
      });
      return changed ? { ...current, databases } : current;
    });
  };

  useDatabaseMonitoringEvents({
    server,
    database: instances[0],
    instances,
    enabled: instances.length > 0,
    onReconnected: async () => {
      await Promise.allSettled(group.databases.map((database) => getDatabaseStatus(server, database.uuid)));
      await queryClient.invalidateQueries({ queryKey: dbevQueryKeys.databaseList(server) });
    },
    onDisconnected: () => markMonitoringStale(true),
    onMessage: (message) => {
      if (message.type !== 'stats') {
        return;
      }
      const snapshots = new Map(message.instances.map((instance) => [instance.instance_id, instance]));
      const statuses = new Map(
        message.instances
          .filter((instance) => instance.status)
          .map((instance) => [instance.instance_id, instance.status as string]),
      );
      const progress = new Map((message.install_progress ?? []).map((item) => [item.instance_id, item]));

      queryClient.setQueryData<DatabaseList>(dbevQueryKeys.databaseList(server), (current) => {
        if (!current) {
          return current;
        }
        const databaseIds = new Set(instances);
        let changed = false;
        const next = current.databases.map((database) => {
          if (!databaseIds.has(database.uuid)) {
            return database;
          }
          const snapshot = snapshots.get(database.uuid);
          const status = statuses.get(database.uuid);
          const installation = progress.get(database.uuid);
          const hadInstallation = Object.hasOwn(database.metadata, 'creation_progress');
          const previousScannerBlock = database.metadata.disk_scanner_restart_blocked;
          const scannerRestartBlocked = snapshot?.resources
            ? scannerRestartBlockedState(
                snapshot.resources.disk,
                typeof previousScannerBlock === 'boolean' ? previousScannerBlock : undefined,
              )
            : undefined;
          const scannerStateChanged =
            scannerRestartBlocked !== undefined &&
            database.metadata.disk_scanner_restart_blocked !== scannerRestartBlocked;
          const staleStateChanged = Boolean(snapshot) && database.metadata.panel_monitoring_stale !== false;
          if (!status && !installation && !hadInstallation && !scannerStateChanged && !staleStateChanged) {
            return database;
          }
          const statusChanged = status ? status !== database.status : false;
          const diagnostic = installation?.diagnostic?.message?.trim() || null;
          if (
            !statusChanged &&
            !installation &&
            !hadInstallation &&
            diagnostic === database.last_error &&
            !scannerStateChanged &&
            !staleStateChanged
          ) {
            return database;
          }
          let metadata = database.metadata;
          if (installation || hadInstallation || scannerStateChanged || staleStateChanged) {
            const { creation_progress: _removedProgress, ...currentMetadata } = metadata;
            metadata = currentMetadata;

            if (installation) {
              metadata.creation_progress = installation;
            }
            if (scannerRestartBlocked !== undefined) {
              metadata.disk_scanner_restart_blocked = scannerRestartBlocked;
            }
            if (snapshot) {
              metadata.panel_monitoring_stale = false;
            }
          }

          changed = true;
          return {
            ...database,
            status: status ?? database.status,
            last_error: diagnostic ?? (status === 'running' ? null : database.last_error),
            metadata,
          };
        });
        return changed ? { ...current, databases: next } : current;
      });
    },
  });

  return null;
}
