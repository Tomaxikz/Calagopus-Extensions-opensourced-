import type { ExtensionContext } from 'shared';
import { EmptyHeaderSection } from '../../shared/components/gated.tsx';
import { isEditableImageFile } from '../../shared/lib/formats.ts';
import { featureOn } from '../../shared/stores/settings.ts';
import { getExtTranslations } from '../../translations.ts';
import ImageEditorAction from './components/ImageEditorAction.tsx';

const action = 'ft-image';

export function registerImage(ctx: ExtensionContext) {
  ctx.extensionRegistry.pages.server.files
    .addFileOpenableHandler((file) =>
      isEditableImageFile(file) && featureOn('image')
        ? { openable: true, handleOpen: ({ handleFileOpen }) => handleFileOpen(file.name, action, {}) }
        : { openable: false },
    )
    .addFileEditorAction({
      name: action,
      title: (file) => getExtTranslations().t('image.title', { file }),
      header: { rightSection: EmptyHeaderSection },
      contentType: 'blob',
      content: ImageEditorAction,
    });
}
