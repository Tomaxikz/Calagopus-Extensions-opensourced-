import type { ExtensionContext } from 'shared';
import { EmptyHeaderSection } from '../../shared/components/gated.tsx';
import { isNbtFile } from '../../shared/lib/formats.ts';
import { featureOn } from '../../shared/stores/settings.ts';
import { getExtTranslations } from '../../translations.ts';
import NbtEditorAction from './components/NbtEditorAction.tsx';

const action = 'ft-nbt';

export function registerNbt(ctx: ExtensionContext) {
  ctx.extensionRegistry.pages.server.files
    .addFileOpenableHandler((file) =>
      isNbtFile(file) && featureOn('nbt')
        ? { openable: true, handleOpen: ({ handleFileOpen }) => handleFileOpen(file.name, action, {}) }
        : { openable: false },
    )
    .addFileEditorAction({
      name: action,
      title: (file) => getExtTranslations().t('nbt.title', { file }),
      header: { rightSection: EmptyHeaderSection },
      contentType: 'blob',
      content: NbtEditorAction,
    });
}
