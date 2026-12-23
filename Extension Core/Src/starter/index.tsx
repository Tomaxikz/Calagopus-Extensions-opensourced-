// Copy frontend/src/sdk to ./sdk beside this extension entry point.
import { faPuzzlePiece } from '@fortawesome/free-solid-svg-icons';
import { Extension, type ExtensionContext } from 'shared';
import { Settings, settingsPermission } from './components/Settings.tsx';
import { registerSettings } from './sdk/contract.ts';
import { CoreNotice } from './sdk/CoreNotice.tsx';

class Example extends Extension {
  private registered = false;

  public cardConfigurationPage = () => (
    <>
      {!this.registered && <CoreNotice packageName={this.packageName} />}
      <Settings />
    </>
  );

  public initialize(ctx: ExtensionContext) {
    this.registered = registerSettings(ctx, {
      name: 'Example',
      slug: 'example',
      packageName: this.packageName,
      permission: settingsPermission,
      icon: faPuzzlePiece,
      component: Settings,
      dedicatedPath: '/example',
    });
  }
}

export default new Example();
