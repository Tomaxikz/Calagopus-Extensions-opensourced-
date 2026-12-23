import type { z } from 'zod';
import { faFileLines } from '@fortawesome/free-solid-svg-icons';
import { createSearchParams, useNavigate } from 'react-router';
import type { ContextMenuItem } from '@/elements/overlays/ContextMenu.tsx';
import type { serverDirectoryEntrySchema } from '@/lib/schemas/server/files.ts';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useServerStore } from '@/stores/server.ts';
import { useFeature } from '../../../shared/hooks/useFeature.ts';
import { isLogFile } from '../../../shared/lib/formats.ts';
import { useExtTranslations } from '../../../translations.ts';

type DirectoryEntry = z.infer<typeof serverDirectoryEntrySchema>;

export function LogMenuItems({
  items,
  file,
  directory,
}: {
  items: ContextMenuItem[];
  file: DirectoryEntry;
  directory: string;
}) {
  const { t } = useExtTranslations();
  const navigate = useNavigate();
  const uuidShort = useServerStore((state) => state.server.uuidShort);
  const canRead = useServerCan('files.read-content');
  const logsOn = useFeature('logs');
  const label = t('logs.openAsLog', {});
  const textLike =
    file.mime.startsWith('text/') || file.mime === 'application/json' || /\.(?:txt|out|err)$/i.test(file.name);
  if (!logsOn || !canRead || file.directory || isLogFile(file) || !textLike) {
    return null;
  }

  if (!items.some((item) => item.type === 'action' && item.label === label)) {
    items.push({
      type: 'action',
      icon: faFileLines,
      label,
      color: 'gray',
      onClick: () =>
        navigate(`/server/${uuidShort}/files/ft-log?${createSearchParams({ directory, file: file.name })}`),
    });
  }

  return null;
}
