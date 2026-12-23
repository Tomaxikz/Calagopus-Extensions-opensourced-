import { Extension, type ExtensionContext } from 'shared';
import { registerAudio } from './pages/audio/register.ts';
import { registerDocuments } from './pages/documents/register.ts';
import { registerGit } from './pages/git/register.ts';
import { registerImage } from './pages/image/register.ts';
import { registerLogs } from './pages/logs/register.ts';
import { registerMarkdown } from './pages/markdown/register.ts';
import { registerNbt } from './pages/nbt/register.ts';
import { registerProviderEditor } from './pages/providerEditor/register.tsx';
import {
  FallbackSettings,
  ManagerSettings,
  settingsRoutePermission,
} from './pages/settings/components/FileToolsSettings.tsx';
import { registerSettings as registerFilePreferences } from './pages/settings/register.ts';
import { registerSprite } from './pages/sprite/register.ts';
import { registerVideo } from './pages/video/register.ts';
import { registerLogHelp } from './parts/aiAssistant.ts';
import { registerSettings } from './sdk/contract.ts';
import { registerIcons } from './shared/icons/register.ts';
import { registerMedia } from './shared/media/register.ts';
import { loadPublicSettings } from './shared/stores/settings.ts';
import './app.css';

class DevTomaxikzFileToolsExtension extends Extension {
  public cardConfigurationPage: React.FC | null = FallbackSettings;

  public initialize(ctx: ExtensionContext): void {
    loadPublicSettings();
    let registered = false;

    try {
      registered = registerSettings(ctx, {
        slug: 'file-tools',
        name: 'File Tools',
        packageName: 'dev.tomaxikz.filetools',
        permission: settingsRoutePermission,
        component: ManagerSettings,
      });
    } catch (error) {
      console.warn('File Tools settings registration failed', error);
    }

    this.cardConfigurationPage = registered ? null : FallbackSettings;

    registerProviderEditor(ctx);
    registerMedia(ctx);
    registerIcons(ctx);
    registerFilePreferences(ctx);
    registerGit(ctx);
    registerSprite(ctx);
    registerVideo(ctx);
    registerAudio(ctx);
    registerImage(ctx);
    registerNbt(ctx);
    registerDocuments(ctx);
    registerLogs(ctx);
    registerLogHelp(ctx);
    registerMarkdown(ctx);
  }
}

export default new DevTomaxikzFileToolsExtension();
