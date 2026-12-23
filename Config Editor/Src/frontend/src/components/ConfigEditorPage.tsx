import { faFileCirclePlus, faFileCode, faFolderTree } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Text, type TreeNodeData, useTree } from '@mantine/core';
import { type MouseEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { httpErrorToHuman } from '@/api/axios.ts';
import Button from '@/elements/buttons/Button.tsx';
import { ServerCan } from '@/elements/Can.tsx';
import ServerContentContainer from '@/elements/containers/ServerContentContainer.tsx';
import Notification from '@/elements/feedback/Notification.tsx';
import ConfirmationModal from '@/elements/modals/ConfirmationModal.tsx';
import Popover from '@/elements/overlays/Popover.tsx';
import { useServerStore } from '@/stores/server.ts';
import type { EditMode } from './EditorHeader.tsx';
import addFavoriteFile from '../api/addFavoriteFile.ts';
import deleteFavoriteFile from '../api/deleteFavoriteFile.ts';
import getConfigTree from '../api/getConfigTree.ts';
import getFavoriteFiles from '../api/getFavoriteFiles.ts';
import NewMenuModal from '../gui/components/NewMenuModal.tsx';
import { entriesToNodes, fileLabel, replaceNodeChildren } from '../lib/configEditor.ts';
import { useExtTranslations } from '../translations.ts';
import ConfigFileSearch from './ConfigFileSearch.tsx';
import ConfigFileTree from './ConfigFileTree.tsx';
import FileEditor, { type OpenOptions } from './FileEditor.tsx';
import OpenConfigTabs from './OpenConfigTabs.tsx';

const MODES: EditMode[] = ['form', 'text', 'menu'];
const RECENT_KEY = 'ce:recent';
const RECENT_LIMIT = 10;

function readRecent(serverUuid: string): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(`${RECENT_KEY}:${serverUuid}`) ?? '[]');
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter((entry): entry is string => typeof entry === 'string');
  } catch {
    return [];
  }
}

export default function ConfigEditorPage() {
  const serverUuid = useServerStore((state) => state.server.uuid);

  return <EditorWorkspace key={serverUuid} serverUuid={serverUuid} />;
}

function EditorWorkspace({ serverUuid }: { serverUuid: string }) {
  const { t } = useExtTranslations();

  const [treeData, setTreeData] = useState<TreeNodeData[]>([]);
  const [treeLoading, setTreeLoading] = useState(true);

  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [openedFiles, setOpenedFiles] = useState<string[]>([]);
  const [openOptions, setOpenOptions] = useState<Record<string, OpenOptions>>({});
  const [dirtyFiles, setDirtyFiles] = useState<Set<string>>(() => new Set());
  const [favoriteFiles, setFavoriteFiles] = useState<string[]>([]);

  const [error, setError] = useState<string | null>(null);
  const [pendingClose, setPendingClose] = useState<string | null>(null);
  const [creatingMenu, setCreatingMenu] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [recentFiles, setRecentFiles] = useState<string[]>(() => readRecent(serverUuid));

  useEffect(() => {
    try {
      localStorage.setItem(`${RECENT_KEY}:${serverUuid}`, JSON.stringify(recentFiles));
    } catch {
      return;
    }
  }, [recentFiles, serverUuid]);

  const favoriteSet = useMemo(() => new Set(favoriteFiles), [favoriteFiles]);

  const loadDirectory = useCallback(
    async (directory: string) => {
      const entries = await getConfigTree(serverUuid, directory);

      return entriesToNodes(entries);
    },
    [serverUuid],
  );

  const tree = useTree({
    selectedState: selectedFile ? [selectedFile] : [],
    onLoadChildren: async (nodeValue) => {
      const children = await loadDirectory(nodeValue);
      setTreeData((current) => replaceNodeChildren(current, nodeValue, children));
    },
  });

  const openFile = useCallback((file: string, options?: OpenOptions) => {
    setRecentFiles((current) => {
      const remaining = current.filter((entry) => entry !== file);

      return [file, ...remaining].slice(0, RECENT_LIMIT);
    });
    setSelectedFile(file);
    setOpenedFiles((current) => (current.includes(file) ? current : [...current, file]));

    if (options) {
      setOpenOptions((all) => (file in all ? all : { ...all, [file]: options }));
    }
  }, []);

  useEffect(() => {
    setTreeLoading(true);
    loadDirectory('/')
      .then(setTreeData)
      .catch((err) => setError(httpErrorToHuman(err)))
      .finally(() => setTreeLoading(false));
  }, [loadDirectory]);

  useEffect(() => {
    getFavoriteFiles(serverUuid)
      .then(setFavoriteFiles)
      .catch((err) => setError(httpErrorToHuman(err)));
  }, [serverUuid]);

  const [searchParams, setSearchParams] = useSearchParams();
  const requestedFile = searchParams.get('file');
  const requestedMode = searchParams.get('mode');
  useEffect(() => {
    if (!requestedFile) {
      return;
    }

    const file = requestedFile.startsWith('/') ? requestedFile : `/${requestedFile}`;
    const mode = MODES.find((entry) => entry === requestedMode);
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete('file');
        next.delete('mode');

        return next;
      },
      { replace: true },
    );
    openFile(file, mode ? { mode } : undefined);
  }, [requestedFile, requestedMode, openFile, setSearchParams]);

  const onDirtyChange = useCallback((file: string, dirty: boolean) => {
    setDirtyFiles((current) => {
      if (current.has(file) === dirty) {
        return current;
      }

      const next = new Set(current);
      if (dirty) {
        next.add(file);
      } else {
        next.delete(file);
      }

      return next;
    });
  }, []);

  const performCloseFile = (file: string) => {
    const closedIndex = openedFiles.indexOf(file);
    const remaining = openedFiles.filter((entry) => entry !== file);
    setOpenedFiles(remaining);
    setOpenOptions((current) => {
      const remainingOptions = { ...current };
      delete remainingOptions[file];

      return remainingOptions;
    });
    onDirtyChange(file, false);

    if (file === selectedFile) {
      const nextIndex = Math.min(closedIndex, remaining.length - 1);
      setSelectedFile(remaining[nextIndex] ?? null);
    }
  };

  const closeFile = (file: string) => {
    if (dirtyFiles.has(file)) {
      setPendingClose(file);
      return;
    }

    performCloseFile(file);
  };

  const discardAndCloseFile = () => {
    const file = pendingClose;
    setPendingClose(null);

    if (file) {
      performCloseFile(file);
    }
  };

  const toggleFavorite = useCallback(
    async (file: string, event?: MouseEvent) => {
      event?.stopPropagation();

      const wasFavorite = favoriteSet.has(file);
      const removeFavorite = (current: string[]) => current.filter((favorite) => favorite !== file);
      const addFavorite = (current: string[]) => [file, ...removeFavorite(current)];
      const saveFavorite = wasFavorite ? deleteFavoriteFile : addFavoriteFile;
      setFavoriteFiles(wasFavorite ? removeFavorite : addFavorite);

      try {
        await saveFavorite(serverUuid, file);
      } catch (err) {
        setFavoriteFiles(wasFavorite ? addFavorite : removeFavorite);
        setError(httpErrorToHuman(err));
      }
    },
    [favoriteSet, serverUuid],
  );

  const contentRight = (
    <ServerCan action='files.create'>
      <Button variant='light' onClick={() => setCreatingMenu(true)}>
        <FontAwesomeIcon icon={faFileCirclePlus} className='ce-icon-gap' />
        {t('button.newMenu', {})}
      </Button>
    </ServerCan>
  );

  return (
    <ServerContentContainer title={t('pages.server.configEditor.title', {})} contentRight={contentRight}>
      <ConfirmationModal
        opened={pendingClose !== null}
        onClose={() => setPendingClose(null)}
        title={t('modal.discardChanges.title', {})}
        confirm={t('button.discard', {})}
        onConfirmed={discardAndCloseFile}
      >
        {t('modal.discardChanges.content', { file: pendingClose ? fileLabel(pendingClose) : '' })}
      </ConfirmationModal>

      <NewMenuModal
        serverUuid={serverUuid}
        opened={creatingMenu}
        onClose={() => setCreatingMenu(false)}
        onCreated={(path, pluginId) => openFile(path, { mode: 'menu', pluginId })}
      />

      <div className='ce-layout'>
        <div className='ce-topbar'>
          <ConfigFileSearch
            serverUuid={serverUuid}
            favoriteFiles={favoriteFiles}
            recentFiles={recentFiles}
            onOpen={openFile}
          />
          <Popover opened={browsing} onChange={setBrowsing} position='bottom-end' width={380}>
            <Popover.Target>
              <Button variant='default' onClick={() => setBrowsing((open) => !open)}>
                <FontAwesomeIcon icon={faFolderTree} className='ce-icon-gap' />
                {t('button.browse', {})}
              </Button>
            </Popover.Target>
            <Popover.Dropdown className='ce-browse-dropdown'>
              <ConfigFileTree
                favoriteFiles={favoriteFiles}
                favoriteSet={favoriteSet}
                loadFile={openFile}
                loading={treeLoading}
                toggleFavorite={toggleFavorite}
                tree={tree}
                treeData={treeData}
                onPicked={() => setBrowsing(false)}
              />
            </Popover.Dropdown>
          </Popover>
        </div>

        <OpenConfigTabs
          closeFile={closeFile}
          dirtyFiles={dirtyFiles}
          files={openedFiles}
          selectedFile={selectedFile}
          selectFile={setSelectedFile}
        />

        {error && (
          <Notification color='red' className='ce-notice'>
            {error}
          </Notification>
        )}

        {openedFiles.length === 0 && (
          <div className='ce-empty-state'>
            <FontAwesomeIcon icon={faFileCode} size='2x' className='ce-dimmed' />
            <Text fw={600}>{t('pages.server.configEditor.noFileOpen', {})}</Text>
            <Text size='sm' c='dimmed'>
              {t('pages.server.configEditor.noFileSelected', {})}
            </Text>
          </div>
        )}

        {openedFiles.map((file) => (
          <div key={file} className='ce-editor' hidden={file !== selectedFile}>
            <FileEditor
              serverUuid={serverUuid}
              file={file}
              active={file === selectedFile}
              initial={openOptions[file]}
              favorite={favoriteSet.has(file)}
              onToggleFavorite={toggleFavorite}
              onDirtyChange={onDirtyChange}
            />
          </div>
        ))}
      </div>
    </ServerContentContainer>
  );
}
