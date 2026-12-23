import type { FC } from 'react';
import {
  faCubesStacked,
  faDatabase,
  faDiagramProject,
  faNetworkWired,
  faServer,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Extension, type ExtensionContext } from 'shared';
import LocationHostAssignmentsPage from './components/admin/assignments/LocationHostAssignmentsPage.tsx';
import NodeHostAssignmentsPage from './components/admin/assignments/NodeHostAssignmentsPage.tsx';
import NodesPage from './components/admin/nodes/NodesPage.tsx';
import {
  createServerLimitsFormSlot,
  updateServerLimitsFormSlot,
} from './components/admin/server-limits/serverLimits.tsx';
import SettingsPage, { ManagedSettings, SettingsCard } from './components/admin/settings/SettingsPage.tsx';
import NodeLinksPage from './components/admin/tether/NodeLinksPage.tsx';
import DatabaseViewPage from './components/server/databases/DatabaseViewPage.tsx';
import { integrateNativeDatabasesContainer } from './components/server/databases/list/NativeDatabasesIntegration.tsx';
import PoolViewPage from './components/server/pools/PoolViewPage.tsx';
import ReplicasPage from './components/server/replicas/ReplicasPage.tsx';
import { DATABASE_DETAIL_PANEL, POOL_DETAIL_PANEL } from './parts.ts';
import { registerSettings } from './sdk/contract.ts';
import { declarePartUse } from './sdk/partRegistry.ts';
import { initializeReplicaAvailability, replicasRouteVisible } from './server/replicas/replicasAvailability.ts';
import translations from './translations.ts';

class DatabasesEverywhereExtension extends Extension {
  public cardConfigurationPage: FC = SettingsPage;
  public cardComponent: FC = SettingsCard;
  public cardIcon = <FontAwesomeIcon icon={faDatabase} />;

  public initialize(ctx: ExtensionContext): void {
    declarePartUse(ctx, DATABASE_DETAIL_PANEL, this.packageName);
    declarePartUse(ctx, POOL_DETAIL_PANEL, this.packageName);

    registerSettings(ctx, {
      slug: 'databases-everywhere',
      name: 'Databases Everywhere',
      packageName: this.packageName,
      component: ManagedSettings,
      permission: 'extensions.read',
      icon: faDatabase,
    });

    ctx.extensionRegistry.forms.extend('admin.servers.create', createServerLimitsFormSlot);
    ctx.extensionRegistry.forms.extend('admin.servers.update', updateServerLimitsFormSlot);

    ctx.extensionRegistry.routes.addAdminRoute({
      name: () => translations.getTranslations().t('admin.title', {}),
      icon: faServer,
      path: '/databases-everywhere/*',
      element: NodesPage,
      permission: ['databases-everywhere-nodes.*'],
      category: 'databases',
    });

    ctx.extensionRegistry.routes.addAdminRoute({
      name: () => translations.getTranslations().t('tether.title', {}),
      icon: faNetworkWired,
      path: '/databases-everywhere-links',
      element: NodeLinksPage,
      permission: ['databases-everywhere-nodes.read'],
      category: 'databases',
    });

    ctx.extensionRegistry.pages.admin.nodes.view.subNavigation.addItemInterceptor((items, { node }) => {
      const after = items.findIndex((item) => item.path === '/database-agent-hosts');
      items.splice(after < 0 ? items.length : after + 1, 0, {
        name: () => translations.getTranslations().t('assignments.tab', {}),
        icon: faCubesStacked,
        path: '/databases-everywhere-hosts',
        element: <NodeHostAssignmentsPage node={node} />,
        permission: 'databases-everywhere-nodes.read',
      });
    });

    ctx.extensionRegistry.pages.admin.locations.view.subNavigation.addItemInterceptor((items, { location }) => {
      const after = items.findIndex((item) => item.path === '/database-agent-hosts');
      items.splice(after < 0 ? items.length : after + 1, 0, {
        name: () => translations.getTranslations().t('assignments.tab', {}),
        icon: faCubesStacked,
        path: '/databases-everywhere-hosts',
        element: <LocationHostAssignmentsPage location={location} />,
        permission: 'databases-everywhere-nodes.read',
      });
    });

    ctx.extensionRegistry.pages.server.databases.enterContainer((container) => {
      container.addPropsInterceptor(integrateNativeDatabasesContainer);
    });

    ctx.extensionRegistry.routes.addServerRoute({
      name: undefined,
      path: '/databases/pools/:pool',
      element: () => <PoolViewPage ctx={ctx} />,
      permission: 'databases-everywhere.pools-read',
    });

    ctx.extensionRegistry.routes.addServerRoute({
      name: undefined,
      path: '/databases/dbev/:database',
      element: () => <DatabaseViewPage ctx={ctx} />,
      permission: 'databases-everywhere.read',
    });

    ctx.extensionRegistry.routes.addServerRoute({
      name: () => translations.getTranslations().t('replicas.title', {}),
      icon: faDiagramProject,
      path: '/replicas',
      element: ReplicasPage,
      permission: 'databases-everywhere.replicas-read',
      filter: replicasRouteVisible,
    });

    ctx.extensionRegistry.routes.addServerRouteInterceptor((routes) => {
      const from = routes.findIndex((route) => route.path === '/replicas' && route.element === ReplicasPage);
      const databases = routes.findIndex((route) => route.path === '/databases');
      if (from < 0 || databases < 0) {
        return;
      }
      const [replicas] = routes.splice(from, 1);
      routes.splice(routes.findIndex((route) => route.path === '/databases') + 1, 0, replicas);
    });

    initializeReplicaAvailability(ctx.extensionRegistry);

    ctx.extensionRegistry.permissionIcons.addServerPermissionIcon('databases-everywhere', this.cardIcon);
    ctx.extensionRegistry.permissionIcons.addAdminPermissionIcon(
      'databases-everywhere-nodes',
      <FontAwesomeIcon icon={faServer} />,
    );
  }
}

export default new DatabasesEverywhereExtension();
