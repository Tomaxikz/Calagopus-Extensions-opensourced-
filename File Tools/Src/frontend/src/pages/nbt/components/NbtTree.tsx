import {
  faArrowDown,
  faArrowUp,
  faChevronRight,
  faClone,
  faCompress,
  faCopy,
  faEllipsisVertical,
  faExpand,
  faFont,
  faICursor,
  faMagnifyingGlass,
  faMinus,
  faPlus,
  faRotateLeft,
  faRotateRight,
  faRoute,
  faTrash,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Menu } from '@mantine/core';
import { useVirtualizer } from '@tanstack/react-virtual';
import classNames from 'classnames';
import {
  type KeyboardEvent,
  memo,
  type ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import TextArea from '@/elements/input/TextArea.tsx';
import TextInput from '@/elements/input/TextInput.tsx';
import SegmentedControl from '@/elements/layout/SegmentedControl.tsx';
import { Modal, ModalFooter } from '@/elements/modals/Modal.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { handleRawCopyToClipboard } from '@/lib/clipboard/copy.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import { useExtTranslations } from '../../../translations.ts';
import {
  defaultTag,
  duplicateChild,
  EditError,
  insertChild,
  integerRange,
  moveChild,
  nbtPath,
  type Path,
  parseNumber,
  pathKey,
  removeChild,
  renameEntry,
  resizeArray,
  setArrayItem,
  setTag,
  tagAt,
  uuidFromInts,
} from '../lib/edit.ts';
import {
  type ArrayTag,
  type ContainerTag,
  countTags,
  isArrayTag,
  isContainerTag,
  type NbtTag,
  TAG_TYPES,
  type TagType,
} from '../lib/nbt.ts';
import { allContainerKeys, buildRows, shiftExpanded, swapExpanded, type TreeRow, VALUES_PER_ROW } from '../lib/rows.ts';
import { formatValue, toSnbt } from '../lib/snbt.ts';

const ROW_HEIGHT = 30;
const INDENT = 18;
const MAX_HISTORY = 200;
const SNBT_SHOWN = 400_000;

export const TYPE_LABELS: Record<TagType, string> = {
  byte: 'B',
  short: 'S',
  int: 'I',
  long: 'L',
  float: 'F',
  double: 'D',
  byteArray: 'B[]',
  string: 'T',
  list: '[ ]',
  compound: '{ }',
  intArray: 'I[]',
  longArray: 'L[]',
};

type Translate = ReturnType<typeof useExtTranslations>['t'];

export const TypeBadge = memo(function TypeBadge({ type }: { type: TagType }) {
  const { t } = useExtTranslations();
  return (
    <span className={`ft-nbt-badge ft-nbt-badge-${type}`} title={t(`nbt.types.${type}`, {})}>
      {TYPE_LABELS[type]}
    </span>
  );
});

const highlight = (text: string, query: string): ReactNode => {
  if (!query) {
    return text;
  }

  const lower = text.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  for (let at = lower.indexOf(query); at >= 0 && parts.length < 20; at = lower.indexOf(query, from)) {
    if (at > from) {
      parts.push(text.slice(from, at));
    }
    parts.push(<mark key={at}>{text.slice(at, at + query.length)}</mark>);
    from = at + query.length;
  }
  if (!parts.length) {
    return text;
  }

  parts.push(text.slice(from));

  return parts;
};

const arrayValue = (tag: ArrayTag, index: number) => String(tag.value[index]);

const ARRAY_ITEM_TYPE = {
  byteArray: 'byte',
  intArray: 'int',
  longArray: 'long',
} as const;

const numberError = (t: Translate, type: TagType, text: string) => {
  const parsed = parseNumber(type, text);
  if ('value' in parsed) {
    return null;
  }

  const range = integerRange(type);
  if (parsed.error === 'outOfRange') {
    return range ? t('nbt.errors.outOfRange', { min: range[0], max: range[1] }) : t('nbt.errors.floatRange', {});
  }

  return t(range ? 'nbt.errors.notInteger' : 'nbt.errors.notNumber', {});
};

const editErrorText = (t: Translate, error: unknown, listType?: TagType | null) => {
  if (!(error instanceof EditError)) {
    return String(error);
  }
  if (error.code === 'wrongListType') {
    return t('nbt.errors.wrongListType', { type: t(`nbt.types.${listType ?? 'byte'}`, {}) });
  }

  return t(`nbt.errors.${error.code}`, {});
};

interface InlineInputProps {
  initial: string;
  validate: (text: string) => string | null;
  onCommit: (text: string) => void;
  onCancel: () => void;
  className?: string;
}

function InlineInput({ initial, validate, onCommit, onCancel, className }: InlineInputProps) {
  const [text, setText] = useState(initial);
  const done = useRef(false);
  const error = validate(text);
  const finish = (commit: boolean) => {
    if (done.current) {
      return;
    }

    done.current = true;
    if (commit && !error && text !== initial) {
      onCommit(text);
    } else {
      onCancel();
    }
  };

  return (
    <Tooltip label={error} opened={!!error} color='red' position='bottom-start' withinPortal>
      <input
        autoFocus
        className={classNames('ft-nbt-input', error && 'ft-nbt-input-error', className)}
        value={text}
        spellCheck={false}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') {
            finish(true);
          }
          if (event.key === 'Escape') {
            finish(false);
          }
        }}
        onBlur={() => finish(true)}
      />
    </Tooltip>
  );
}

type Editing = { key: string; field: 'value' | 'name' | number } | null;

export interface NbtTreeProps {
  rootName: string;
  root: NbtTag;
  readOnly?: boolean;
  status?: ReactNode;
  saveButton?: ReactNode;
  onChange: (root: NbtTag) => void;
}

export default function NbtTree({ rootName, root, readOnly, status, saveButton, onChange }: NbtTreeProps) {
  const { t, tItem } = useExtTranslations();
  const { addToast } = useToast();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() =>
    root.type === 'compound' && root.value.length === 1 && isContainerTag(root.value[0].tag)
      ? new Set(['', '0'])
      : new Set(['']),
  );
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search).trim().toLowerCase();
  const [view, setView] = useState<'tree' | 'snbt'>('tree');
  const [history, setHistory] = useState<{ past: NbtTag[]; future: NbtTag[] }>({ past: [], future: [] });
  const [editing, setEditing] = useState<Editing>(null);
  const [textEdit, setTextEdit] = useState<{ path: Path; value: string } | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const rows = useMemo(() => buildRows(rootName, root, expanded, query), [rootName, root, expanded, query]);
  const tagCount = useMemo(() => countTags(root), [root]);
  const matchCount = useMemo(
    () => (query ? rows.filter((row) => row.kind === 'tag' && row.match).length : 0),
    [rows, query],
  );
  const snbt = useMemo(() => (view === 'snbt' ? toSnbt(root, '  ') : ''), [view, root]);
  const tagCountShown = useDeferredValue(tagCount);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
    getItemKey: (index) => rows[index].key,
  });

  useEffect(() => {
    if (!focusKey) {
      return;
    }

    const index = rows.findIndex((row) => row.key === focusKey);
    if (index >= 0) {
      virtualizer.scrollToIndex(index, { align: 'auto' });
    }
    setFocusKey(null);
  }, [focusKey, rows, virtualizer]);

  const commit = useCallback(
    (change: () => NbtTag, nextExpanded?: ReadonlySet<string>, listType?: TagType | null) => {
      if (readOnly) {
        return false;
      }

      let next: NbtTag;

      try {
        next = change();
      } catch (error) {
        addToast(editErrorText(t, error, listType), 'error');
        return false;
      }

      setHistory((current) => ({ past: [...current.past.slice(1 - MAX_HISTORY), root], future: [] }));
      if (nextExpanded) {
        setExpanded(nextExpanded);
      }
      onChange(next);

      return true;
    },
    [addToast, onChange, readOnly, root, t],
  );

  const undo = () => {
    const previous = history.past.at(-1);
    if (!previous) {
      return;
    }

    setHistory({ past: history.past.slice(0, -1), future: [root, ...history.future] });
    setEditing(null);
    onChange(previous);
  };

  const redo = () => {
    const [next, ...future] = history.future;
    if (!next) {
      return;
    }

    setHistory({ past: [...history.past, root], future });
    setEditing(null);
    onChange(next);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest('input, textarea')) {
      return;
    }

    const mod = event.ctrlKey || event.metaKey;
    if (!mod) {
      return;
    }

    const key = event.key.toLowerCase();
    if (key === 'f') {
      event.preventDefault();
      searchRef.current?.focus();
    } else if (!readOnly && key === 'z' && !event.shiftKey) {
      event.preventDefault();
      undo();
    } else if (!readOnly && (key === 'y' || (key === 'z' && event.shiftKey))) {
      event.preventDefault();
      redo();
    }
  };

  const toggle = (key: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(key)) {
        next.add(key);
      }

      return next;
    });

  const copy = (text: string) => handleRawCopyToClipboard(text, addToast);

  const addChild = (row: Extract<TreeRow, { kind: 'tag' }>, type: TagType) => {
    const container = row.tag;
    if (!isContainerTag(container)) {
      return;
    }

    const index = container.value.length;
    const childKey = pathKey([...row.path, index]);
    const opened = new Set(expanded);
    opened.add(row.key);
    if (
      commit(
        () => insertChild(root, row.path, index, defaultTag(type)),
        opened,
        container.type === 'list' ? container.itemType : null,
      )
    ) {
      setFocusKey(childKey);
      if (container.type === 'compound') {
        setEditing({ key: childKey, field: 'name' });
      } else if (!isContainerTag(defaultTag(type)) && !isArrayTag(defaultTag(type))) {
        setEditing({ key: childKey, field: 'value' });
      }
    }
  };

  const addArrayValue = (row: Extract<TreeRow, { kind: 'tag' }>) => {
    const array = row.tag as ArrayTag;
    const index = array.value.length;
    const opened = new Set(expanded);
    opened.add(row.key);
    if (commit(() => resizeArray(root, row.path, index, false), opened)) {
      const rowKey = `${row.key}#${index - (index % VALUES_PER_ROW)}`;
      setFocusKey(rowKey);
      setEditing({ key: row.key, field: index });
    }
  };

  const parentPath = (row: TreeRow) => row.path.slice(0, -1);

  const renderMenu = (row: Extract<TreeRow, { kind: 'tag' }>) => {
    const { tag, parent, index, siblings, path } = row;
    const child = parent !== null;
    const editable = !readOnly;
    const listType = tag.type === 'list' && tag.value.length ? tag.itemType : null;
    const addTypes = tag.type === 'list' && listType ? [listType] : TAG_TYPES;

    const button = (
      <ActionIcon
        variant='subtle'
        color='gray'
        size='sm'
        className='ft-nbt-more'
        aria-label={t('nbt.actions.more', {})}
        aria-haspopup='menu'
        onClick={() => setMenuKey(row.key)}
      >
        <FontAwesomeIcon icon={faEllipsisVertical} />
      </ActionIcon>
    );
    if (menuKey !== row.key) {
      return button;
    }

    return (
      <Menu
        opened
        onChange={(opened) => !opened && setMenuKey(null)}
        position='bottom-end'
        withinPortal
        shadow='md'
        width={210}
        returnFocus={false}
      >
        <Menu.Target>{button}</Menu.Target>
        <Menu.Dropdown>
          {editable && isContainerTag(tag) && (
            <Menu.Sub>
              <Menu.Sub.Target>
                <Menu.Sub.Item leftSection={<FontAwesomeIcon icon={faPlus} fixedWidth />}>
                  {t('nbt.actions.add', {})}
                </Menu.Sub.Item>
              </Menu.Sub.Target>
              <Menu.Sub.Dropdown>
                {addTypes.map((type) => (
                  <Menu.Item
                    key={type}
                    leftSection={<span className={`ft-nbt-badge ft-nbt-badge-${type}`}>{TYPE_LABELS[type]}</span>}
                    onClick={() => addChild(row, type)}
                  >
                    {t(`nbt.types.${type}`, {})}
                  </Menu.Item>
                ))}
              </Menu.Sub.Dropdown>
            </Menu.Sub>
          )}
          {editable && isArrayTag(tag) && (
            <>
              <Menu.Item leftSection={<FontAwesomeIcon icon={faPlus} fixedWidth />} onClick={() => addArrayValue(row)}>
                {t('nbt.actions.addValue', {})}
              </Menu.Item>
              {tag.value.length > 0 && (
                <Menu.Item
                  leftSection={<FontAwesomeIcon icon={faMinus} fixedWidth />}
                  onClick={() => commit(() => resizeArray(root, path, tag.value.length - 1, true))}
                >
                  {t('nbt.actions.removeLastValue', {})}
                </Menu.Item>
              )}
            </>
          )}
          {editable && parent === 'compound' && (
            <Menu.Item
              leftSection={<FontAwesomeIcon icon={faICursor} fixedWidth />}
              onClick={() => setEditing({ key: row.key, field: 'name' })}
            >
              {t('nbt.actions.rename', {})}
            </Menu.Item>
          )}
          {editable && tag.type === 'string' && (
            <Menu.Item
              leftSection={<FontAwesomeIcon icon={faFont} fixedWidth />}
              onClick={() => setTextEdit({ path, value: tag.value })}
            >
              {t('nbt.actions.editText', {})}
            </Menu.Item>
          )}
          {editable && child && (
            <>
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={faArrowUp} fixedWidth />}
                disabled={index === 0}
                onClick={() =>
                  commit(
                    () => moveChild(root, parentPath(row), index, index - 1),
                    swapExpanded(expanded, parentPath(row), index, index - 1),
                  )
                }
              >
                {t('nbt.actions.moveUp', {})}
              </Menu.Item>
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={faArrowDown} fixedWidth />}
                disabled={index >= siblings - 1}
                onClick={() =>
                  commit(
                    () => moveChild(root, parentPath(row), index, index + 1),
                    swapExpanded(expanded, parentPath(row), index, index + 1),
                  )
                }
              >
                {t('nbt.actions.moveDown', {})}
              </Menu.Item>
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={faClone} fixedWidth />}
                onClick={() =>
                  commit(
                    () => duplicateChild(root, parentPath(row), index),
                    shiftExpanded(expanded, parentPath(row), index + 1, 1),
                  )
                }
              >
                {t('nbt.actions.duplicate', {})}
              </Menu.Item>
            </>
          )}
          {editable && <Menu.Divider />}
          <Menu.Item leftSection={<FontAwesomeIcon icon={faCopy} fixedWidth />} onClick={() => copy(toSnbt(tag))}>
            {t('nbt.actions.copySnbt', {})}
          </Menu.Item>
          {child && (
            <Menu.Item
              leftSection={<FontAwesomeIcon icon={faRoute} fixedWidth />}
              onClick={() => copy(nbtPath(root, path))}
            >
              {t('nbt.actions.copyPath', {})}
            </Menu.Item>
          )}
          {editable && child && (
            <>
              <Menu.Divider />
              <Menu.Item
                color='red'
                leftSection={<FontAwesomeIcon icon={faTrash} fixedWidth />}
                onClick={() =>
                  commit(
                    () => removeChild(root, parentPath(row), index),
                    shiftExpanded(expanded, parentPath(row), index, -1),
                  )
                }
              >
                {t('nbt.actions.delete', {})}
              </Menu.Item>
            </>
          )}
        </Menu.Dropdown>
      </Menu>
    );
  };

  const summary = (tag: ContainerTag | ArrayTag) => {
    const count = tag.value.length;
    switch (tag.type) {
      case 'compound':
        return tItem('nbtEntry', count);
      case 'list':
        return tItem('nbtItem', count);
      default:
        return tItem('nbtValue', count);
    }
  };

  const renderValue = (row: Extract<TreeRow, { kind: 'tag' }>) => {
    const { tag, key, path } = row;
    if (isContainerTag(tag) || isArrayTag(tag)) {
      const uuid =
        tag.type === 'intArray' && tag.value.length === 4 && /uuid/i.test(row.name ?? '')
          ? uuidFromInts(tag.value)
          : null;
      return (
        <>
          <span className='ft-nbt-summary'>{summary(tag)}</span>
          {uuid && <span className='ft-nbt-hint'>{t('nbt.uuid', { uuid })}</span>}
        </>
      );
    }

    const shown = formatValue(tag);
    if (editing?.key === key && editing.field === 'value') {
      return (
        <InlineInput
          initial={shown}
          className={`ft-nbt-input-${tag.type}`}
          validate={(text) => (tag.type === 'string' ? null : numberError(t, tag.type, text))}
          onCancel={() => setEditing(null)}
          onCommit={(text) => {
            setEditing(null);
            if (tag.type === 'string') {
              commit(() => setTag(root, path, { type: 'string', value: text }));
              return;
            }

            const parsed = parseNumber(tag.type, text);
            if ('value' in parsed) {
              commit(() => setTag(root, path, { type: tag.type, value: parsed.value } as NbtTag));
            }
          }}
        />
      );
    }

    return (
      <button
        type='button'
        className={classNames('ft-nbt-value', `ft-nbt-value-${tag.type}`, readOnly && 'ft-nbt-readonly')}
        title={tag.type === 'string' ? tag.value : undefined}
        disabled={readOnly}
        onClick={() => setEditing({ key, field: 'value' })}
      >
        {highlight(shown, query)}
      </button>
    );
  };

  const renderTagRow = (row: Extract<TreeRow, { kind: 'tag' }>) => {
    const { tag, parent, name, index, key, path } = row;
    let label: ReactNode;
    if (parent === 'compound' && editing?.key === key && editing.field === 'name') {
      const siblings = tagAt(root, path.slice(0, -1));
      label = (
        <InlineInput
          initial={name ?? ''}
          className='ft-nbt-input-name'
          validate={(text) =>
            !text
              ? t('nbt.errors.nameEmpty', {})
              : siblings.type === 'compound' && siblings.value.some((entry, i) => i !== index && entry.name === text)
                ? t('nbt.errors.nameTaken', {})
                : null
          }
          onCancel={() => setEditing(null)}
          onCommit={(text) => {
            setEditing(null);
            commit(() => renameEntry(root, path.slice(0, -1), index, text));
          }}
        />
      );
    } else if (parent === 'compound') {
      label = (
        <span className='ft-nbt-name' onDoubleClick={readOnly ? undefined : () => setEditing({ key, field: 'name' })}>
          {highlight(name ?? '', query)}
        </span>
      );
    } else if (parent === 'list') {
      label = <span className='ft-nbt-index'>{index}</span>;
    } else {
      label = <span className='ft-nbt-name ft-nbt-root'>{name || t('nbt.root', {})}</span>;
    }

    return (
      <>
        <button
          type='button'
          className={classNames('ft-nbt-toggle', row.open && 'ft-nbt-open')}
          disabled={!row.expandable}
          tabIndex={row.expandable ? 0 : -1}
          onClick={() => toggle(key)}
        >
          {row.expandable && <FontAwesomeIcon icon={faChevronRight} />}
        </button>
        <TypeBadge type={tag.type} />
        {label}
        {renderValue(row)}
        <span className='ft-nbt-spacer' />
        {renderMenu(row)}
      </>
    );
  };

  const renderValuesRow = (row: Extract<TreeRow, { kind: 'values' }>) => {
    const { tag, start, path } = row;
    const arrayKey = pathKey(path);
    const itemType = ARRAY_ITEM_TYPE[tag.type];
    const cells: ReactNode[] = [];
    const end = Math.min(start + VALUES_PER_ROW, tag.value.length);
    for (let i = start; i < end; i++) {
      const isEditing = editing?.key === arrayKey && editing.field === i;
      cells.push(
        <span key={i} className='ft-nbt-cell'>
          <span className='ft-nbt-cell-index'>{i}</span>
          {isEditing ? (
            <InlineInput
              initial={arrayValue(tag, i)}
              className='ft-nbt-input-cell'
              validate={(text) => numberError(t, itemType, text)}
              onCancel={() => setEditing(null)}
              onCommit={(text) => {
                setEditing(null);
                const parsed = parseNumber(itemType, text);
                if ('value' in parsed) {
                  commit(() => setArrayItem(root, path, i, parsed.value));
                }
              }}
            />
          ) : (
            <button
              type='button'
              className={classNames('ft-nbt-value', `ft-nbt-value-${itemType}`, readOnly && 'ft-nbt-readonly')}
              disabled={readOnly}
              onClick={() => setEditing({ key: arrayKey, field: i })}
            >
              {arrayValue(tag, i)}
            </button>
          )}
        </span>,
      );
    }

    return <div className='ft-nbt-cells'>{cells}</div>;
  };

  return (
    <div className='ft-nbt' onKeyDown={onKeyDown}>
      <div className='ft-nbt-toolbar'>
        <TextInput
          ref={searchRef}
          className='ft-nbt-search'
          size='sm'
          placeholder={t('nbt.search', {})}
          leftSection={<FontAwesomeIcon icon={faMagnifyingGlass} />}
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
        <SegmentedControl
          size='sm'
          value={view}
          onChange={(value) => setView(value as 'tree' | 'snbt')}
          data={[
            { value: 'tree', label: t('nbt.tree', {}) },
            { value: 'snbt', label: t('nbt.snbt', {}) },
          ]}
        />
        <div className='ft-nbt-toolbar-group'>
          <Tooltip label={t('nbt.expandAll', {})}>
            <ActionIcon
              variant='default'
              size='lg'
              disabled={view !== 'tree'}
              onClick={() => setExpanded(allContainerKeys(root))}
            >
              <FontAwesomeIcon icon={faExpand} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t('nbt.collapseAll', {})}>
            <ActionIcon
              variant='default'
              size='lg'
              disabled={view !== 'tree'}
              onClick={() => setExpanded(new Set(['']))}
            >
              <FontAwesomeIcon icon={faCompress} />
            </ActionIcon>
          </Tooltip>
        </div>
        {!readOnly && (
          <div className='ft-nbt-toolbar-group'>
            <Tooltip label={t('nbt.undo', {})}>
              <ActionIcon variant='default' size='lg' disabled={!history.past.length} onClick={undo}>
                <FontAwesomeIcon icon={faRotateLeft} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={t('nbt.redo', {})}>
              <ActionIcon variant='default' size='lg' disabled={!history.future.length} onClick={redo}>
                <FontAwesomeIcon icon={faRotateRight} />
              </ActionIcon>
            </Tooltip>
          </div>
        )}
        {saveButton}
      </div>

      {view === 'tree' ? (
        <div ref={scrollRef} className='ft-nbt-scroll'>
          {query && !matchCount ? (
            <Text size='sm' c='dimmed' className='ft-nbt-empty'>
              {t('nbt.noMatches', {})}
            </Text>
          ) : (
            <div className='ft-nbt-rows' style={{ height: virtualizer.getTotalSize() }}>
              {virtualizer.getVirtualItems().map((item) => {
                const row = rows[item.index];
                return (
                  <div
                    key={item.key}
                    className={classNames('ft-nbt-row', row.kind === 'tag' && row.match && 'ft-nbt-match')}
                    style={{ transform: `translateY(${item.start}px)`, height: ROW_HEIGHT }}
                  >
                    <span
                      className='ft-nbt-indent'
                      style={{ width: row.depth * INDENT + (row.kind === 'values' ? INDENT : 0) }}
                    />
                    {row.kind === 'tag' ? renderTagRow(row) : renderValuesRow(row)}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className='ft-nbt-snbt'>
          <Button
            size='xs'
            variant='default'
            className='ft-nbt-snbt-copy'
            leftSection={<FontAwesomeIcon icon={faCopy} />}
            onClick={() => copy(toSnbt(root))}
          >
            {t('nbt.copySnbt', {})}
          </Button>
          {snbt.length > SNBT_SHOWN && (
            <Text size='xs' c='dimmed' className='ft-nbt-snbt-note'>
              {t('nbt.snbtTruncated', {
                shown: SNBT_SHOWN.toLocaleString(),
                total: snbt.length.toLocaleString(),
              })}
            </Text>
          )}
          <pre>{snbt.length > SNBT_SHOWN ? `${snbt.slice(0, SNBT_SHOWN)}\n…` : snbt}</pre>
        </div>
      )}

      <div className='ft-nbt-status'>
        {status}
        <span>{tItem('nbtTag', tagCountShown)}</span>
        {query && <span>{tItem('nbtMatch', matchCount)}</span>}
      </div>

      <Modal opened={!!textEdit} onClose={() => setTextEdit(null)} title={t('nbt.text.title', {})} size='lg'>
        {textEdit && (
          <>
            <TextArea
              autosize
              minRows={4}
              maxRows={18}
              value={textEdit.value}
              spellCheck={false}
              className='ft-nbt-textarea'
              onChange={(event) => setTextEdit({ ...textEdit, value: event.currentTarget.value })}
            />
            <ModalFooter>
              <Button
                onClick={() => {
                  commit(() => setTag(root, textEdit.path, { type: 'string', value: textEdit.value }));
                  setTextEdit(null);
                }}
              >
                {t('nbt.text.apply', {})}
              </Button>
              <Button variant='default' onClick={() => setTextEdit(null)}>
                {t('nbt.text.cancel', {})}
              </Button>
            </ModalFooter>
          </>
        )}
      </Modal>
    </div>
  );
}
