import { Extension, type ExtensionContext } from 'shared';
import { SubwaySurfersOverlay } from './components/SubwaySurfersOverlay.tsx';
import { SubwaySurfersSettings } from './components/SubwaySurfersSettings.tsx';
import { registerWithCore } from './coreIntegration';
import './app.css';

class SubwaySurfersExtension extends Extension {
  public initialize(ctx: ExtensionContext): void {
    ctx.extensionRegistry.pages.global.appendComponent(() => <SubwaySurfersOverlay ctx={ctx} />);

    const managerSettings = () => <SubwaySurfersSettings ctx={ctx} />;
    const coreHostsSettings = registerWithCore(ctx, this.packageName, managerSettings);
    this.cardConfigurationPage = coreHostsSettings
      ? null
      : () => <SubwaySurfersSettings ctx={ctx} cardPackageName={this.packageName} />;
  }
}

export default new SubwaySurfersExtension();
