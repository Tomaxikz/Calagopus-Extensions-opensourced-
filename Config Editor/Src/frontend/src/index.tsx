import { faSliders } from '@fortawesome/free-solid-svg-icons';
import { Extension, type ExtensionContext } from 'shared';
import ConfigEditorPage from './components/ConfigEditorPage.tsx';
import EmbeddedConfigEditor from './components/EmbeddedConfigEditor.tsx';
import { CardSettings, ManagerSettings, settingsPermission } from './components/IntegrationSettings.tsx';
import { menuFileHelp } from './gui/components/MenuFileHelp.tsx';
import { hasFormEditor } from './lib/configEditor.ts';
import { FILE_HELP, MENU_MATERIALS, MENU_PLACEHOLDERS } from './parts.ts';
import { registerSettings } from './sdk/contract.ts';
import { declarePartUse, FILE_EDITOR, providePart } from './sdk/parts.tsx';
import { getExtTranslations } from './translations.ts';
import './app.css';

class DevTomaxikzConfigEditorExtension extends Extension {
  public initialize(ctx: ExtensionContext): void {
    declarePartUse(ctx, FILE_HELP, this.packageName);
    declarePartUse(ctx, MENU_MATERIALS, this.packageName);
    declarePartUse(ctx, MENU_PLACEHOLDERS, this.packageName);

    providePart(ctx, FILE_HELP, {
      id: this.packageName,
      label: 'Menu plugin project pages',
      value: menuFileHelp,
    });
    providePart(ctx, FILE_EDITOR, {
      id: this.packageName,
      label: 'Config Editor',
      value: { matches: hasFormEditor, component: EmbeddedConfigEditor },
    });

    this.cardConfigurationPage = CardSettings;

    try {
      const registered = registerSettings(ctx, {
        slug: 'config-editor',
        name: 'Config Editor',
        packageName: this.packageName,
        permission: settingsPermission,
        icon: faSliders,
        component: ManagerSettings,
      });
      if (registered) {
        this.cardConfigurationPage = null;
      }
    } catch (error) {
      console.warn('[Config Editor] Core settings registration failed', error);
    }

    ctx.extensionRegistry.routes.addServerRoute({
      name: () => getExtTranslations().t('pages.server.configEditor.title', {}),
      icon: faSliders,
      path: '/config-editor',
      element: ConfigEditorPage,
      permission: ['files.read', 'files.read-content'],
    });
  }
}

export default new DevTomaxikzConfigEditorExtension();
