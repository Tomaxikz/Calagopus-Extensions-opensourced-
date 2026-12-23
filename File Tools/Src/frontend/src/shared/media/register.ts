import type { ExtensionContext } from 'shared';
import BackgroundMediaPlayer from './components/BackgroundMediaPlayer.tsx';
import { installNowPlayingIndicator } from './components/NowPlayingIndicator.tsx';

export function registerMedia(ctx: ExtensionContext) {
  installNowPlayingIndicator();
  ctx.extensionRegistry.pages.server.appendComponent(BackgroundMediaPlayer);
}
