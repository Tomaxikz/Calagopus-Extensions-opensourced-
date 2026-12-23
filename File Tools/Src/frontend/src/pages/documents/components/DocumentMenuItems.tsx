import type { z } from 'zod';
import { faFilePdf, faLayerGroup, faObjectGroup } from '@fortawesome/free-solid-svg-icons';
import type { ContextMenuItem } from '@/elements/overlays/ContextMenu.tsx';
import type { serverDirectoryEntrySchema } from '@/lib/schemas/server/files.ts';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useFileManagerApi } from '@/stores/fileManager.ts';
import { useFeature } from '../../../shared/hooks/useFeature.ts';
import { canCombineIntoPdf, isPdfExportable, isPdfFile } from '../../../shared/lib/formats.ts';
import { useExtTranslations } from '../../../translations.ts';
import { joinPath, useDocumentTools } from '../stores/store.ts';

type DirectoryEntry = z.infer<typeof serverDirectoryEntrySchema>;

const hasItem = (items: ContextMenuItem[], label: string) =>
  items.some((item) => item.type === 'action' && item.label === label);

export function FileDocumentMenuItems({
  items,
  file,
  directory,
}: {
  items: ContextMenuItem[];
  file: DirectoryEntry;
  directory: string;
}) {
  const { t } = useExtTranslations();
  const canRead = useServerCan('files.read-content');
  const canCreate = useServerCan('files.create');
  const fileManager = useFileManagerApi();
  const open = useDocumentTools((state) => state.open);
  const pdfOn = useFeature('pdf');
  if (!canRead || !canCreate || !pdfOn) {
    return null;
  }

  const path = joinPath(directory, file.name);
  const refresh = () => fileManager.getState().invalidateFilemanager();
  const exportLabel = t('documents.pdf.exportMenu', {});
  const pagesLabel = t('documents.pdf.editPages', {});
  if (isPdfExportable(file) && !hasItem(items, exportLabel)) {
    items.push({
      type: 'action',
      icon: faFilePdf,
      label: exportLabel,
      color: 'gray',
      onClick: () => open({ kind: 'export', file: path }, refresh),
    });
  }
  if (isPdfFile(file) && !hasItem(items, pagesLabel)) {
    items.push({
      type: 'action',
      icon: faLayerGroup,
      label: pagesLabel,
      color: 'gray',
      onClick: () => open({ kind: 'pages', file: path }, refresh),
    });
  }

  return null;
}

export function SelectionDocumentMenuItems({ items }: { items: ContextMenuItem[] }) {
  const { t } = useExtTranslations();
  const canRead = useServerCan('files.read-content');
  const canCreate = useServerCan('files.create');
  const fileManager = useFileManagerApi();
  const open = useDocumentTools((state) => state.open);
  const pdfOn = useFeature('pdf');
  const label = t('documents.pdf.combineMenu', {});
  if (!canRead || !canCreate || !pdfOn || hasItem(items, label)) {
    return null;
  }

  const { selectedFiles, browsingDirectory } = fileManager.getState();
  const files = selectedFiles.values();
  if (files.length < 2 || !files.every(canCombineIntoPdf)) {
    return null;
  }

  items.push({
    type: 'action',
    icon: faObjectGroup,
    label,
    color: 'gray',
    onClick: () =>
      open(
        {
          kind: 'combine',
          files: files
            .map((file) => joinPath(browsingDirectory, file.name))
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
        },
        () => fileManager.getState().invalidateFilemanager(),
      ),
  });

  return null;
}
