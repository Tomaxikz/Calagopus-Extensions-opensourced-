import type { ExtensionContext } from 'shared';
import { EmptyHeaderSection } from '../../shared/components/gated.tsx';
import { isPdfFile, isSpreadsheetFile, isWordFile } from '../../shared/lib/formats.ts';
import { featureOn } from '../../shared/stores/settings.ts';
import { getExtTranslations } from '../../translations.ts';
import { PdfViewerAction, SheetEditorAction, WordEditorAction } from './components/DocumentEditorActions.tsx';
import { FileDocumentMenuItems, SelectionDocumentMenuItems } from './components/DocumentMenuItems.tsx';
import DocumentModals from './components/DocumentModals.tsx';

const sheetAction = 'ft-sheet';
const wordAction = 'ft-word';
const pdfAction = 'ft-pdf';

export function registerDocuments(ctx: ExtensionContext) {
  ctx.extensionRegistry.pages.server.appendComponent(DocumentModals);

  ctx.extensionRegistry.pages.server.files
    .enterFileContextMenu((registry) => registry.addComponentItemInterceptor(FileDocumentMenuItems))
    .enterFileMassContextMenu((registry) => registry.addComponentItemInterceptor(SelectionDocumentMenuItems))
    .addFileOpenableHandler((file) => {
      let action: string;
      if (isSpreadsheetFile(file) && featureOn('spreadsheet')) {
        action = sheetAction;
      } else if (isWordFile(file) && featureOn('word')) {
        action = wordAction;
      } else if (isPdfFile(file) && featureOn('pdf')) {
        action = pdfAction;
      } else {
        return { openable: false };
      }

      return { openable: true, handleOpen: ({ handleFileOpen }) => handleFileOpen(file.name, action, {}) };
    })
    .addFileEditorAction({
      name: sheetAction,
      title: (file) => getExtTranslations().t('documents.sheet.title', { file }),
      header: { rightSection: EmptyHeaderSection },
      contentType: 'blob',
      content: SheetEditorAction,
    })
    .addFileEditorAction({
      name: wordAction,
      title: (file) => getExtTranslations().t('documents.word.title', { file }),
      header: { rightSection: EmptyHeaderSection },
      contentType: 'blob',
      content: WordEditorAction,
    })
    .addFileEditorAction({
      name: pdfAction,
      title: (file) => getExtTranslations().t('documents.pdf.title', { file }),
      header: { rightSection: EmptyHeaderSection },
      contentType: 'blob',
      content: PdfViewerAction,
    });
}
