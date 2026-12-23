import type { ExtensionContext } from 'shared';
import { NewSpriteFile, NewSpriteMenuItem } from './components/NewSpriteFile.tsx';

export function registerSprite(ctx: ExtensionContext) {
  ctx.extensionRegistry.pages.server.appendComponent(NewSpriteFile);
  ctx.extensionRegistry.pages.server.files.enterNewFileContextMenu((registry) =>
    registry.addComponentItemInterceptor(NewSpriteMenuItem),
  );
}
