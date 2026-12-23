import type { MouseEvent } from 'react';
import { faChevronRight, faFilePen, faFolder, faFolderOpen } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Loader, ScrollArea, Text, Tree, type TreeNodeData, type useTree } from '@mantine/core';
import { useState } from 'react';
import Badge from '@/elements/data-display/Badge.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import SegmentedControl from '@/elements/layout/SegmentedControl.tsx';
import type { ConfigNodeProps } from '../types/configEditor.ts';
import { useFileIconHandlers } from '../hooks/useFileIconHandlers.ts';
import { fileLabel, formatFromPath, parentDirectory } from '../lib/configEditor.ts';
import { useExtTranslations } from '../translations.ts';
import FavoriteFileButton from './FavoriteFileButton.tsx';

interface Props {
  favoriteFiles: string[];
  favoriteSet: Set<string>;
  loadFile: (file: string) => void;
  loading: boolean;
  toggleFavorite: (file: string, event?: MouseEvent) => void;
  tree: ReturnType<typeof useTree>;
  treeData: TreeNodeData[];
  onPicked?: () => void;
}

export default function ConfigFileTree({
  favoriteFiles,
  favoriteSet,
  loadFile,
  loading,
  toggleFavorite,
  tree,
  treeData,
  onPicked,
}: Props) {
  const { t } = useExtTranslations();
  const [view, setView] = useState('all');
  const fileIcon = useFileIconHandlers();
  const pick = (file: string) => {
    loadFile(file);
    onPicked?.();
  };

  const favoriteRows = favoriteFiles.map((file) => {
    const format = formatFromPath(file);
    const icon = fileIcon({ directory: false, file: true, format, path: file }, fileLabel(file)) ?? faFilePen;

    return (
      <div key={file} className='ce-tree-row' onClick={() => pick(file)}>
        <FontAwesomeIcon icon={icon} className='ce-tree-icon ce-tree-file' fixedWidth />
        <div className='ce-tree-name'>
          <Text size='sm' truncate>
            {fileLabel(file)}
          </Text>
          <Text size='xs' c='dimmed' truncate>
            {parentDirectory(file)}
          </Text>
        </div>
        {format && (
          <Badge size='xs' variant='light' className='ce-shrink0'>
            {format}
          </Badge>
        )}
        <FavoriteFileButton file={file} favorite onToggle={toggleFavorite} size='sm' className='ce-tree-star' />
      </div>
    );
  });

  return (
    <div className='ce-browse'>
      <SegmentedControl
        value={view}
        onChange={setView}
        fullWidth
        className='ce-mb3'
        data={[
          { value: 'all', label: t('label.allFiles', {}) },
          { value: 'favorites', label: t('label.favorites', {}) },
        ]}
      />
      <ScrollArea className='ce-scroll-sm' type='auto'>
        {loading ? (
          <Spinner.Centered />
        ) : view === 'all' ? (
          <Tree
            data={treeData}
            tree={tree}
            levelOffset='md'
            selectOnClick={false}
            withLines
            classNames={{ subtree: 'ce-tree-sub' }}
            renderNode={({ node, expanded, selected, isLoading, elementProps }) => {
              const props = node.nodeProps as ConfigNodeProps;
              const isFavorite = favoriteSet.has(props.path);
              const hooked = fileIcon(props, String(node.label));

              return (
                <div
                  {...elementProps}
                  className={`${elementProps.className} ce-tree-row`}
                  data-active={selected || undefined}
                  data-favorite={isFavorite || undefined}
                  onClick={(event) => {
                    elementProps.onClick(event);
                    if (props.file) {
                      pick(props.path);
                    }
                  }}
                >
                  <span className='ce-tree-caret'>
                    {props.directory &&
                      (isLoading ? (
                        <Loader size={10} />
                      ) : (
                        <FontAwesomeIcon icon={faChevronRight} data-open={expanded || undefined} />
                      ))}
                  </span>
                  <FontAwesomeIcon
                    icon={hooked ?? (props.file ? faFilePen : expanded ? faFolderOpen : faFolder)}
                    className={`ce-tree-icon ${props.file ? 'ce-tree-file' : 'ce-tree-folder'}`}
                    fixedWidth
                  />
                  <Text size='sm' truncate className='ce-tree-name'>
                    {node.label}
                  </Text>
                  {props.format && (
                    <Badge size='xs' variant='light' className='ce-shrink0'>
                      {props.format}
                    </Badge>
                  )}
                  {props.file && (
                    <FavoriteFileButton
                      file={props.path}
                      favorite={isFavorite}
                      onToggle={toggleFavorite}
                      size='sm'
                      className='ce-tree-star'
                    />
                  )}
                </div>
              );
            }}
          />
        ) : favoriteRows.length > 0 ? (
          <div className='ce-list'>{favoriteRows}</div>
        ) : (
          <Text size='sm' c='dimmed'>
            {t('pages.server.configEditor.noFavorites', {})}
          </Text>
        )}
      </ScrollArea>
    </div>
  );
}
