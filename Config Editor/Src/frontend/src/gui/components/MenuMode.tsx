import { faFloppyDisk, faPlus, faRotateLeft, faRotateRight } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { ScrollArea, Text } from '@mantine/core';
import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Notification from '@/elements/feedback/Notification.tsx';
import Spinner from '@/elements/feedback/Spinner.tsx';
import Select from '@/elements/input/Select.tsx';
import SegmentedControl from '@/elements/layout/SegmentedControl.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import { useServerCan } from '@/plugins/usePermissions.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import type { ModeProps } from '../../components/FileEditor.tsx';
import type { GuiItem, GuiMenu, GuiPluginId } from '../../types/menu.ts';
import EditorHeader from '../../components/EditorHeader.tsx';
import { useSaveShortcut } from '../../hooks/useSaveShortcut.ts';
import { fileLabel } from '../../lib/configEditor.ts';
import { useExtTranslations } from '../../translations.ts';
import { useMenuDocument } from '../hooks/useMenuDocument.ts';
import { cloneDeep, emptyItem, inventorySize, uniqueKey } from '../model.ts';
import { adapterFor, adapters } from '../plugins/index.ts';
import { firstFreeSlot, moveItemSlot, toggleItemSlot } from '../slots.ts';
import InventoryPreview from './InventoryPreview.tsx';
import ItemInspector, { type InspectorTab } from './ItemInspector.tsx';
import MenuSettings from './MenuSettings.tsx';
import SaveDiffModal from './SaveDiffModal.tsx';
import '../gui.css';

interface MenuModeProps extends ModeProps {
  pluginId: GuiPluginId | null;
  onPluginChange: (id: GuiPluginId) => void;
}

type SidePanel = 'item' | 'menu';

const PLUGIN_OPTIONS = adapters.map((adapter) => ({ value: adapter.id, label: adapter.name }));

export default function MenuMode({
  serverUuid,
  header,
  active,
  onDirtyChange,
  confirmDiscard,
  pluginId,
  onPluginChange,
}: MenuModeProps) {
  const { t } = useExtTranslations();
  const { addToast } = useToast();
  const file = header.file;

  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [emptySlot, setEmptySlot] = useState<number | null>(null);
  const [diffText, setDiffText] = useState<string | null>(null);
  const [tab, setTab] = useState<InspectorTab>('appearance');
  const [panel, setPanel] = useState<SidePanel>('item');
  const adapter = adapterFor(pluginId ?? adapters[0].id);
  const doc = useMenuDocument(serverUuid, adapter, pluginId ? file : null);
  const { menu, dirty, undo, redo } = doc;
  const canUpdate = useServerCan('files.update');
  const editing = canUpdate && doc.status !== 'loading' && diffText === null;
  const canSave = editing && menu !== null && dirty;
  const update = useCallback<typeof doc.update>(
    (updater, key) => {
      if (editing) {
        doc.update(updater, key);
      }
    },
    [editing, doc.update],
  );

  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const previewSave = () => {
    if (!canSave) {
      return;
    }

    try {
      setDiffText(doc.buildText());
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    }
  };
  useSaveShortcut(active, previewSave);

  const deleteSelected = useEffectEvent((event: KeyboardEvent) => {
    if (selectedIndex !== null && selectedItem) {
      event.preventDefault();
      deleteItem(selectedIndex);
    }
  });

  useEffect(() => {
    if (!active || !editing) {
      return;
    }

    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target && target !== document.body && !target.closest('.cegui-root')) {
        return;
      }
      if (target?.closest('input, textarea, [contenteditable="true"]')) {
        return;
      }
      if (event.key === 'Delete' && !event.ctrlKey && !event.metaKey) {
        deleteSelected(event);
        return;
      }
      if (!(event.ctrlKey || event.metaKey)) {
        return;
      }

      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, [active, editing, undo, redo]);

  const patchMenu = useCallback(
    (change: Partial<GuiMenu>, key?: string) => update((current) => ({ ...current, ...change }), key),
    [update],
  );

  const patchItem = useCallback(
    (index: number, change: Partial<GuiItem>, key?: string) =>
      update(
        (current) => ({
          ...current,
          items: current.items.map((item, position) => (position === index ? { ...item, ...change } : item)),
        }),
        key ? `item-${index}-${key}` : undefined,
      ),
    [update],
  );

  const addItem = (slot: number, source?: GuiItem) => {
    if (!menu) {
      return;
    }

    const item = source ? cloneDeep(source) : emptyItem();
    const ids = menu.items.map((entry) => entry.id);
    item.id = uniqueKey(ids, item.id);
    item.slots = [slot];

    update((current) => ({ ...current, items: [...current.items, item] }));
    setSelectedIndex(menu.items.length);
    if (!source) {
      setEmptySlot(null);
    }
  };

  const deleteItem = (index: number) => {
    update((current) => ({ ...current, items: current.items.filter((_, position) => position !== index) }));
    setSelectedIndex(null);
  };

  const duplicateItem = (source: GuiItem) => {
    if (!menu) {
      return;
    }

    const slot = firstFreeSlot(menu.items, inventorySize(menu));
    if (slot === null) {
      addToast(t('menu.noFreeSlot', {}), 'error');
      return;
    }

    addItem(slot, source);
  };

  const moveItem = useCallback(
    (itemIndex: number, from: number, to: number) => {
      update((current) => ({
        ...current,
        items: moveItemSlot(current.items, itemIndex, from, to),
      }));
      setSelectedIndex(itemIndex);
    },
    [update],
  );

  const toggleSlot = useCallback(
    (itemIndex: number, slot: number) => {
      update((current) => ({
        ...current,
        items: toggleItemSlot(current.items, itemIndex, slot),
      }));
    },
    [update],
  );

  const onSelect = useCallback((index: number | null, slot: number | null) => {
    setSelectedIndex(index);
    setEmptySlot(index === null ? slot : null);
    setPanel('item');
  }, []);

  const selectedItem = menu && selectedIndex !== null ? (menu.items[selectedIndex] ?? null) : null;

  const pluginSelect = (
    <Select
      size='xs'
      w={170}
      aria-label={t('mode.menuPlugin', {})}
      placeholder={t('mode.menuPlugin', {})}
      data={PLUGIN_OPTIONS}
      value={pluginId}
      allowDeselect={false}
      onChange={(value) => {
        if (!value || value === pluginId) {
          return;
        }

        confirmDiscard(dirty, () => onPluginChange(value as GuiPluginId));
      }}
    />
  );

  const actions = (
    <>
      {pluginSelect}
      <Tooltip label={t('menu.undo', {})}>
        <ActionIcon
          variant='default'
          disabled={!editing || !doc.canUndo}
          onClick={undo}
          aria-label={t('menu.undo', {})}
        >
          <FontAwesomeIcon icon={faRotateLeft} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label={t('menu.redo', {})}>
        <ActionIcon
          variant='default'
          disabled={!editing || !doc.canRedo}
          onClick={redo}
          aria-label={t('menu.redo', {})}
        >
          <FontAwesomeIcon icon={faRotateRight} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label={t('button.reload', {})}>
        <Button
          variant='subtle'
          disabled={!pluginId || doc.status === 'loading'}
          onClick={() => confirmDiscard(dirty, () => void doc.reload())}
        >
          <FontAwesomeIcon icon={faRotateRight} />
        </Button>
      </Tooltip>
      {canUpdate && (
        <Button disabled={!canSave} onClick={previewSave}>
          <FontAwesomeIcon icon={faFloppyDisk} className='ce-icon-gap' />
          {t('button.save', {})}
        </Button>
      )}
    </>
  );

  const showSpinner = doc.status !== 'error' && (doc.status === 'loading' || !menu);

  return (
    <>
      <EditorHeader {...header} dirty={dirty} actions={actions} />
      {doc.status === 'error' && (
        <Notification color='red' className='ce-notice'>
          {doc.error}
        </Notification>
      )}
      {!pluginId ? (
        <div className='ce-empty'>
          <Text c='dimmed' size='sm'>
            {t('mode.notMenu', {})}
          </Text>
        </div>
      ) : showSpinner ? (
        <Spinner.Centered />
      ) : menu ? (
        <div className='cegui-root'>
          <div className='cegui-split'>
            <section className='cegui-pane cegui-preview-pane' aria-label={t('menu.preview', {})}>
              <div className='cegui-stage'>
                <InventoryPreview
                  readOnly={!editing}
                  menu={menu}
                  selectedIndex={selectedIndex}
                  multiSlot={adapter.capabilities.multiSlot}
                  onSelect={onSelect}
                  onMove={moveItem}
                  onToggleSlot={toggleSlot}
                />
                <span className='cegui-dim cegui-hint'>{t('menu.previewHint', {})}</span>
              </div>
            </section>
            <section className='cegui-pane cegui-side'>
              <div className='cegui-side-head'>
                <SegmentedControl
                  fullWidth
                  size='xs'
                  value={panel}
                  onChange={(value) => setPanel(value as SidePanel)}
                  data={[
                    { value: 'item', label: t('menu.item', {}) },
                    { value: 'menu', label: t('menu.settings', {}) },
                  ]}
                />
              </div>
              <ScrollArea className='cegui-side-body' type='auto'>
                <fieldset disabled={!editing} className='m-0 min-w-0 border-0 p-0'>
                  {panel === 'menu' ? (
                    <MenuSettings menu={menu} adapter={adapter} onChange={patchMenu} />
                  ) : selectedItem && selectedIndex !== null ? (
                    <ItemInspector
                      key={selectedIndex}
                      tab={tab}
                      onTabChange={setTab}
                      item={selectedItem}
                      menu={menu}
                      adapter={adapter}
                      onChange={(change, key) => patchItem(selectedIndex, change, key)}
                      onDelete={() => deleteItem(selectedIndex)}
                      onDuplicate={() => duplicateItem(selectedItem)}
                    />
                  ) : emptySlot !== null ? (
                    <div className='cegui-pad'>
                      <span className='cegui-dim'>{t('menu.emptySlot', { slot: String(emptySlot) })}</span>
                      <Button onClick={() => addItem(emptySlot)}>
                        <FontAwesomeIcon icon={faPlus} className='ce-icon-gap' />
                        {t('button.addItem', {})}
                      </Button>
                    </div>
                  ) : (
                    <div className='cegui-pad cegui-dim'>{t('menu.selectItem', {})}</div>
                  )}
                </fieldset>
              </ScrollArea>
            </section>
          </div>
        </div>
      ) : null}

      <SaveDiffModal
        opened={active && canUpdate && diffText !== null}
        onClose={() => setDiffText(null)}
        before={doc.baseText}
        after={diffText ?? ''}
        fileName={fileLabel(file)}
        onSave={async () => {
          if (!canUpdate || diffText === null) {
            return;
          }

          await doc.save(diffText);
          addToast(t('toast.saved', {}), 'success');
        }}
      />
    </>
  );
}
