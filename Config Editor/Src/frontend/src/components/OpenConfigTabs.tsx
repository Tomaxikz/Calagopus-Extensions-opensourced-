import { Group, Tabs, Text } from '@mantine/core';
import CloseButton from '@/elements/buttons/CloseButton.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import { fileLabel } from '../lib/configEditor.ts';
import { useExtTranslations } from '../translations.ts';

interface Props {
  closeFile: (file: string) => void;
  dirtyFiles: Set<string>;
  files: string[];
  selectedFile: string | null;
  selectFile: (file: string) => void;
}

export default function OpenConfigTabs({ closeFile, dirtyFiles, files, selectedFile, selectFile }: Props) {
  const { t } = useExtTranslations();

  if (files.length === 0) {
    return null;
  }

  return (
    <Tabs value={selectedFile} onChange={(value) => value && selectFile(value)} className='ce-tabs'>
      <Tabs.List>
        {files.map((file) => (
          <Tabs.Tab key={file} value={file}>
            <Group gap={6} wrap='nowrap'>
              <Text size='sm' truncate className='ce-ellipsis-tab'>
                {fileLabel(file)}
              </Text>
              {dirtyFiles.has(file) && (
                <Badge size='xs' variant='light' color='yellow'>
                  {t('pages.server.configEditor.dirty', {})}
                </Badge>
              )}
              <Tooltip label={t('button.close', {})}>
                <CloseButton
                  size='xs'
                  onClick={(event) => {
                    event.stopPropagation();
                    closeFile(file);
                  }}
                />
              </Tooltip>
            </Group>
          </Tabs.Tab>
        ))}
      </Tabs.List>
    </Tabs>
  );
}
