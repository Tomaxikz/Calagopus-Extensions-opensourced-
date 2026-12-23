import type { ExtensionContext } from 'shared';
import { EmptyHeaderSection, gated } from '../../shared/components/gated.tsx';
import { isVideoFile } from '../../shared/lib/formats.ts';
import { featureOn } from '../../shared/stores/settings.ts';
import { getExtTranslations } from '../../translations.ts';
import VideoEditorAction from './components/VideoEditorAction.tsx';
import VideoPage from './components/VideoPage.tsx';

const action = 'ft-video';

export function registerVideo(ctx: ExtensionContext) {
  ctx.extensionRegistry.routes.addServerRoute({
    name: undefined,
    path: `/files/${action}`,
    element: gated('video', VideoPage),
    permission: 'files.read-content',
  });

  ctx.extensionRegistry.pages.server.files
    .addFileOpenableHandler((file) =>
      isVideoFile(file) && featureOn('video')
        ? { openable: true, handleOpen: ({ handleFileOpen }) => handleFileOpen(file.name, action, {}) }
        : { openable: false },
    )
    .addFileEditorAction({
      name: action,
      title: (file) => getExtTranslations().t('video.title', { file }),
      header: { rightSection: EmptyHeaderSection },
      contentType: 'blob',
      content: VideoEditorAction,
    });
}
