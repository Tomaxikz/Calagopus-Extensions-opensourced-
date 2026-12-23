import type { ExtensionContext } from 'shared';
import { EmptyHeaderSection, gated } from '../../shared/components/gated.tsx';
import { isAudioFile } from '../../shared/lib/formats.ts';
import { featureOn } from '../../shared/stores/settings.ts';
import { getExtTranslations } from '../../translations.ts';
import AudioEditorAction from './components/AudioEditorAction.tsx';
import AudioPage from './components/AudioPage.tsx';

const action = 'ft-audio';

export function registerAudio(ctx: ExtensionContext) {
  ctx.extensionRegistry.routes.addServerRoute({
    name: undefined,
    path: `/files/${action}`,
    element: gated('audio', AudioPage),
    permission: 'files.read-content',
  });

  ctx.extensionRegistry.pages.server.files
    .addFileOpenableHandler((file) =>
      isAudioFile(file) && featureOn('audio')
        ? { openable: true, handleOpen: ({ handleFileOpen }) => handleFileOpen(file.name, action, {}) }
        : { openable: false },
    )
    .addFileEditorAction({
      name: action,
      title: (file) => getExtTranslations().t('audio.title', { file }),
      header: { rightSection: EmptyHeaderSection },
      contentType: 'blob',
      content: AudioEditorAction,
    });
}
