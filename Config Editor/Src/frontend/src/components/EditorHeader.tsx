import type { MouseEvent, ReactNode } from 'react';
import { faFileCode, faFloppyDisk, faRotateRight } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Group, Text } from '@mantine/core';
import Button from '@/elements/buttons/Button.tsx';
import Badge from '@/elements/data-display/Badge.tsx';
import SegmentedControl from '@/elements/layout/SegmentedControl.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import type { useFileActions } from '../hooks/useFileActions.ts';
import { fileLabel } from '../lib/configEditor.ts';
import { useExtTranslations } from '../translations.ts';
import FavoriteFileButton from './FavoriteFileButton.tsx';

export type EditMode = 'form' | 'text' | 'menu';

export interface EditorHeaderBase {
  file: string;
  favorite: boolean;
  onToggleFavorite: (file: string, event?: MouseEvent) => void;
  mode: EditMode;
  modes: EditMode[];
  onModeChange: (mode: EditMode) => void;
}

interface Props extends EditorHeaderBase {
  dirty: boolean;
  actions?: ReactNode;
  search?: ReactNode;
}

export default function EditorHeader({
  file,
  favorite,
  onToggleFavorite,
  mode,
  modes,
  onModeChange,
  dirty,
  actions,
  search,
}: Props) {
  const { t } = useExtTranslations();

  return (
    <div className='ce-header'>
      <div className='ce-header-left'>
        <div className='ce-badge-icon'>
          <FontAwesomeIcon icon={faFileCode} />
        </div>
        <div className='ce-minw0'>
          <Text fw={600} truncate>
            {fileLabel(file)}
          </Text>
          <Text size='xs' c='dimmed' truncate>
            {file}
          </Text>
        </div>
        <FavoriteFileButton className='ce-shrink0' file={file} favorite={favorite} onToggle={onToggleFavorite} />
        {modes.length > 1 && (
          <SegmentedControl
            size='xs'
            className='ce-shrink0'
            value={mode}
            onChange={(value) => onModeChange(value as EditMode)}
            data={modes.map((value) => ({ value, label: t(`mode.${value}`, {}) }))}
          />
        )}
      </div>
      <div className='ce-header-right'>
        {dirty && (
          <Badge size='sm' variant='light' color='yellow' className='ce-shrink0'>
            {t('pages.server.configEditor.dirty', {})}
          </Badge>
        )}
        {search && <div className='ce-header-search'>{search}</div>}
        <Group gap='xs' wrap='nowrap' className='ce-shrink0'>
          {actions}
        </Group>
      </div>
    </div>
  );
}

export function FileActions({ dirty, canUpdate, loading, saving, reload, save }: ReturnType<typeof useFileActions>) {
  const { t } = useExtTranslations();

  return (
    <>
      <Tooltip label={t('button.reload', {})}>
        <Button variant='subtle' onClick={reload} disabled={loading || saving}>
          <FontAwesomeIcon icon={faRotateRight} />
        </Button>
      </Tooltip>
      {canUpdate && (
        <Button onClick={save} loading={saving} disabled={!dirty || loading}>
          <FontAwesomeIcon icon={faFloppyDisk} className='ce-icon-gap' />
          {t('button.save', {})}
        </Button>
      )}
    </>
  );
}
