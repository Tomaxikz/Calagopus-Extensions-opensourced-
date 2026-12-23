import type { ExtensionContext } from 'shared';
import { getGlobalStore } from '@/stores/global.ts';
import { MARKDOWN_SNIPPET } from '../../parts/fileTools.ts';
import { declarePartUse } from '../../sdk/parts.tsx';
import { EmptyHeaderSection } from '../../shared/components/gated.tsx';
import { isMarkdownFile } from '../../shared/lib/formats.ts';
import { featureOn } from '../../shared/stores/settings.ts';
import { getExtTranslations } from '../../translations.ts';
import MarkdownReaderAction from './components/MarkdownReaderAction.tsx';

const action = 'ft-md';

export function registerMarkdown(ctx: ExtensionContext) {
  declarePartUse(ctx, MARKDOWN_SNIPPET, 'dev.tomaxikz.filetools');

  ctx.extensionRegistry.pages.server.files
    .addFileOpenableHandler((file) =>
      isMarkdownFile(file) &&
      featureOn('markdown') &&
      file.size <= getGlobalStore().settings.server.maxFileManagerViewSize
        ? { openable: true, handleOpen: ({ handleFileOpen }) => handleFileOpen(file.name, action, {}) }
        : { openable: false },
    )
    .addFileEditorAction({
      name: action,
      title: (file) => getExtTranslations().t('markdown.title', { file }),
      header: { rightSection: EmptyHeaderSection },
      contentType: 'string',
      content: MarkdownReaderAction,
    });
}
