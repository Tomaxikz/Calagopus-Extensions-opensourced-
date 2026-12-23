import type { ExtensionContext } from 'shared';
import { createSearchParams } from 'react-router';
import { LOG_SEARCH } from '../../parts/fileTools.ts';
import { declarePartUse } from '../../sdk/parts.tsx';
import { EmptyHeaderSection, gated } from '../../shared/components/gated.tsx';
import { isLogFile } from '../../shared/lib/formats.ts';
import { featureOn } from '../../shared/stores/settings.ts';
import { getExtTranslations } from '../../translations.ts';
import LogEditorAction from './components/LogEditorAction.tsx';
import { LogMenuItems } from './components/LogMenuItems.tsx';
import LogPage from './components/LogPage.tsx';

const action = 'ft-log';
const LOG_TAB_LIMIT = 32 * 1024 * 1024;

export function registerLogs(ctx: ExtensionContext) {
  declarePartUse(ctx, LOG_SEARCH, 'dev.tomaxikz.filetools');

  ctx.extensionRegistry.routes.addServerRoute({
    name: undefined,
    path: `/files/${action}`,
    element: gated('logs', LogPage),
    permission: 'files.read-content',
  });

  ctx.extensionRegistry.pages.server.files
    .enterFileContextMenu((registry) => registry.addComponentItemInterceptor(LogMenuItems))
    .addFileOpenableHandler((file) => {
      if (!isLogFile(file) || !featureOn('logs')) {
        return { openable: false };
      }

      return {
        openable: true,
        handleOpen: ({ handleFileOpen, navigate, server, fileManagerContext }) => {
          if (file.size <= LOG_TAB_LIMIT) {
            handleFileOpen(file.name, action, {});
            return;
          }

          const params = createSearchParams({ directory: fileManagerContext.browsingDirectory, file: file.name });
          navigate(`/server/${server.uuidShort}/files/${action}?${params}`);
        },
      };
    })
    .addFileEditorAction({
      name: action,
      title: (file) => getExtTranslations().t('logs.title', { file }),
      header: { rightSection: EmptyHeaderSection },
      contentType: 'blob',
      content: LogEditorAction,
    });
}
