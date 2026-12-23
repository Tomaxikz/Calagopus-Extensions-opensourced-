import type { ExtensionContext } from 'shared';
import UserIconPackSetting from './components/UserIconPackSetting.tsx';

export function registerSettings(ctx: ExtensionContext) {
  ctx.extensionRegistry.pages.server.files.enterFileSettings((registry) =>
    registry.appendComponent(UserIconPackSetting),
  );
}
