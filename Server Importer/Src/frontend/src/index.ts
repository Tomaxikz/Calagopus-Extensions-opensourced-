import { faFileImport } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { createElement } from 'react';
import { Extension, type ExtensionContext } from 'shared';
import AdminServerImporter, { ImporterSettingsWithNotice } from './components/AdminServerImporter.tsx';
import ServerImporter from './components/ServerImporter.tsx';
import { registerImporterParts } from './parts.ts';
import { registerSettings } from './sdk/contract';

class ServerImporterExtension extends Extension {
  public initialize(ctx: ExtensionContext): void {
    const settings = {
      slug: 'server-importer',
      packageName: this.packageName,
      dedicatedPath: '/server-importer',
      name: 'Server Importer',
      icon: faFileImport,
      permission: 'extensions.manage',
      component: AdminServerImporter,
    };
    this.cardConfigurationPage = ImporterSettingsWithNotice;

    try {
      if (registerSettings(ctx, settings)) {
        this.cardConfigurationPage = null;
      }
    } catch (error) {
      console.warn('Server Importer could not register its settings with Extension Core.', error);
    }

    registerImporterParts(ctx, this.packageName);

    ctx.extensionRegistry.routes.addServerRoute({
      path: '/importer',
      name: 'Importer',
      icon: faFileImport,
      permission: 'importer.read',
      element: ServerImporter,
    });
    ctx.extensionRegistry.permissionIcons.addServerPermissionIcon(
      'importer',
      createElement(FontAwesomeIcon, { icon: faFileImport }),
    );
  }
}

export default new ServerImporterExtension();
