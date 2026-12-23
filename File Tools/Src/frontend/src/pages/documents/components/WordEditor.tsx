import {
  faAlignCenter,
  faAlignJustify,
  faAlignLeft,
  faAlignRight,
  faBold,
  faFloppyDisk,
  faFont,
  faHighlighter,
  faItalic,
  faRemoveFormat,
  faRotateLeft,
  faRotateRight,
  faStrikethrough,
  faUnderline,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import classNames from 'classnames';
import {
  type ClipboardEvent,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Button from '@/elements/buttons/Button.tsx';
import Select from '@/elements/input/Select.tsx';
import SegmentedControl from '@/elements/layout/SegmentedControl.tsx';
import Text from '@/elements/typography/Text.tsx';
import type {
  ParagraphEdit,
  RunEdit,
  WordBlock,
  WordChanges,
  WordDocument,
  WordParagraph,
  WordRun,
  WordStyle,
  WordTable,
} from '../api/api.ts';
import { useExtTranslations } from '../../../translations.ts';
import {
  type DocumentIndex,
  expandToWord,
  type Look,
  type LookPatch,
  lookAt,
  type ParagraphSnapshot,
  paintRun,
  paragraphOf,
  restore,
  restoreSelection,
  restyle,
  runStyle,
  type SavedSelection,
  saveSelection,
  segmentsOf,
  snapshot,
  splitAtEdges,
  styleableText,
} from '../lib/wordDom.ts';
import { ColorButton, ComboField, FONT_SIZES, FONTS, ToolButton, ToolGroup } from './FormatControls.tsx';

function Run({ run }: { run: WordRun }) {
  if (run.image) {
    return (
      <img
        className='ft-word-image'
        src={run.image.src}
        width={run.image.width}
        height={run.image.height}
        alt=''
        contentEditable={false}
        draggable={false}
      />
    );
  }

  return (
    <span
      data-run={run.id}
      data-editable={run.editable ? '1' : '0'}
      data-link={run.link}
      contentEditable={run.editable ? undefined : false}
      className={classNames(run.link && 'ft-word-link', !run.editable && 'ft-word-locked')}
      title={run.link}
      style={runStyle(run)}
    >
      {run.text}
    </span>
  );
}

function Paragraph({ paragraph, editable }: { paragraph: WordParagraph; editable: boolean }) {
  const canEdit = editable && (paragraph.rich || paragraph.runs.some((run) => run.editable));
  const style: CSSProperties = {
    marginTop: paragraph.space_before,
    marginBottom: paragraph.space_after,
    paddingLeft: paragraph.indent,
    paddingRight: paragraph.indent_right,
    textIndent: paragraph.first_line,
    textAlign: (paragraph.align as CSSProperties['textAlign']) ?? undefined,
    lineHeight: (paragraph.line_height ?? 1) * 1.16,
    minHeight: `${paragraph.size * 1.16}pt`,
    fontSize: `${paragraph.size}pt`,
    background: paragraph.shading,
  };

  return (
    <p
      data-paragraph=''
      data-paragraph-id={paragraph.id}
      data-rich={paragraph.rich ? '1' : '0'}
      className={classNames('ft-word-paragraph', paragraph.heading && `ft-word-h${paragraph.heading}`)}
      style={style}
      contentEditable={canEdit}
      suppressContentEditableWarning
      spellCheck={canEdit}
    >
      {paragraph.marker && (
        <span
          className='ft-word-marker'
          contentEditable={false}
          style={{ minWidth: Math.max(18, -(paragraph.first_line ?? 0)) }}
        >
          {paragraph.marker}
        </span>
      )}
      {paragraph.runs.map((run, index) => (
        <Run key={`${run.id}-${index}`} run={run} />
      ))}
    </p>
  );
}

function Table({ table, editable }: { table: WordTable; editable: boolean }) {
  return (
    <table className={classNames('ft-word-table', table.borders && 'ft-word-table-borders')}>
      {table.columns.length > 0 && (
        <colgroup>
          {table.columns.map((width, index) => (
            <col key={index} style={{ width }} />
          ))}
        </colgroup>
      )}
      <tbody>
        {table.rows.map((row, r) => (
          <tr key={r}>
            {row.cells.map((cell, c) =>
              cell.covered ? null : (
                <td
                  key={c}
                  colSpan={cell.span > 1 ? cell.span : undefined}
                  rowSpan={cell.rowspan > 1 ? cell.rowspan : undefined}
                  style={{
                    background: cell.fill,
                    verticalAlign: cell.valign === 'center' ? 'middle' : (cell.valign ?? 'top'),
                  }}
                >
                  <Blocks blocks={cell.blocks} editable={editable} />
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Blocks({ blocks, editable }: { blocks: WordBlock[]; editable: boolean }) {
  return (
    <>
      {blocks.map((block, index) =>
        block.type === 'paragraph' ? (
          <Paragraph key={index} paragraph={block} editable={editable} />
        ) : block.type === 'table' ? (
          <Table key={index} table={block} editable={editable} />
        ) : null,
      )}
    </>
  );
}

const Pages = memo(function Pages({ document, editable }: { document: WordDocument; editable: boolean }) {
  const pages = useMemo(() => {
    const out: WordBlock[][] = [[]];
    for (const block of document.blocks) {
      if (block.type === 'page_break') {
        out.push([]);
      } else {
        out[out.length - 1].push(block);
      }
    }

    return out;
  }, [document]);
  const { page } = document;
  return (
    <>
      {pages.map((blocks, index) => (
        <div
          key={index}
          className='ft-word-page'
          style={{
            width: page.width,
            minHeight: page.height,
            padding: `${page.margin_top}px ${page.margin_right}px ${page.margin_bottom}px ${page.margin_left}px`,
          }}
        >
          <Blocks blocks={blocks} editable={editable} />
        </div>
      ))}
    </>
  );
});

function textOf(node: Node, skipTrailingBreak: boolean): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node as CharacterData).data.replace(/\u200b/g, '');
  }
  if (node.nodeName === 'BR') {
    return '\n';
  }

  let out = '';
  const children = Array.from(node.childNodes);
  children.forEach((child, index) => {
    if (skipTrailingBreak && index === children.length - 1 && child.nodeName === 'BR') {
      return;
    }

    out += textOf(child, false);
  });

  return out;
}

function collectParagraph(paragraph: HTMLElement, out: Map<number, string>) {
  const editableIds = Array.from(paragraph.querySelectorAll<HTMLElement>('[data-run][data-editable="1"]'))
    .filter((el) => el.dataset.run)
    .map((el) => Number(el.dataset.run));
  for (const id of editableIds) out.set(id, '');
  let current: number | null = null;
  let leading = '';
  const children = Array.from(paragraph.childNodes);
  children.forEach((child, index) => {
    const isLast = index === children.length - 1;
    if (child instanceof HTMLElement && child.dataset.run) {
      if (child.dataset.editable === '1') {
        current = Number(child.dataset.run);
        out.set(current, (out.get(current) ?? '') + leading + textOf(child, false));
        leading = '';
      }

      return;
    }
    if (child instanceof HTMLElement && (child.classList.contains('ft-word-marker') || child.tagName === 'IMG')) {
      return;
    }
    if (isLast && child.nodeName === 'BR') {
      return;
    }

    const text = textOf(child, true);
    if (current !== null) {
      out.set(current, (out.get(current) ?? '') + text);
    } else {
      leading += text;
    }
  });
  if (leading && editableIds.length) {
    out.set(editableIds[0], leading + (out.get(editableIds[0]) ?? ''));
  }
}

function indexBlocks(blocks: WordBlock[], runs: Map<number, WordRun>, paragraphs: Map<number, WordParagraph>) {
  for (const block of blocks) {
    if (block.type === 'paragraph') {
      paragraphs.set(block.id, block);
      for (const run of block.runs) runs.set(run.id, run);
    } else if (block.type === 'table') {
      for (const row of block.rows) for (const cell of row.cells) indexBlocks(cell.blocks, runs, paragraphs);
    }
  }
}

const ALIGNMENTS = [
  { value: 'left', icon: faAlignLeft, label: 'alignLeft' },
  { value: 'center', icon: faAlignCenter, label: 'alignCenter' },
  { value: 'right', icon: faAlignRight, label: 'alignRight' },
  { value: 'justify', icon: faAlignJustify, label: 'justify' },
] as const;

interface Snapshot {
  paragraphs: ParagraphSnapshot[];
  selection: SavedSelection | null;
}

interface ToolbarState {
  look: Look;
  canStyle: boolean;
  locked: boolean;
  align: string;
  style: string | null;
}

export interface WordEditorProps {
  document: WordDocument;
  readOnly?: boolean;
  saving: boolean;
  onSave: (changes: WordChanges) => void;
  onDirtyChange: (dirty: boolean) => void;
}

export default function WordEditor({ document, readOnly, saving, onSave, onDirtyChange }: WordEditorProps) {
  const { t } = useExtTranslations();
  const pagesRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [dirty, setDirty] = useState(false);
  const [zoom, setZoom] = useState<'fit' | '100'>('fit');
  const [fitScale, setFitScale] = useState(1);
  const [toolbar, setToolbar] = useState<ToolbarState | null>(null);
  const savedRange = useRef<Range | null>(null);
  const history = useRef<{ undo: Snapshot[]; redo: Snapshot[] }>({ undo: [], redo: [] });
  const [historySize, setHistorySize] = useState({ undo: 0, redo: 0 });
  const typing = useRef<{ paragraph: HTMLElement; time: number } | null>(null);

  const { runs, paragraphs, originals } = useMemo(() => {
    const runMap = new Map<number, WordRun>();
    const paragraphMap = new Map<number, WordParagraph>();
    indexBlocks(document.blocks, runMap, paragraphMap);

    const texts = new Map<number, string>();
    for (const run of runMap.values()) {
      if (run.editable) {
        texts.set(run.id, run.text ?? '');
      }
    }

    return { runs: runMap, paragraphs: paragraphMap, originals: texts };
  }, [document]);

  const stylesById = useMemo(() => new Map(document.styles.map((style) => [style.id, style])), [document]);

  const index: DocumentIndex = useMemo(
    () => ({
      runs,
      paragraphSize: (paragraph) => paragraphs.get(Number(paragraph.dataset.paragraphId))?.size ?? 11,
      previewStyle: (paragraph) =>
        paragraph.dataset.styleId !== undefined ? stylesById.get(paragraph.dataset.styleId) : undefined,
    }),
    [runs, paragraphs, stylesById],
  );

  const modelOf = (paragraph: HTMLElement) => paragraphs.get(Number(paragraph.dataset.paragraphId));
  const isRich = (paragraph: HTMLElement) =>
    paragraph.dataset.rich === '1' && paragraph.getAttribute('contenteditable') === 'true';
  const isEditable = (paragraph: HTMLElement) => paragraph.getAttribute('contenteditable') === 'true';

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) {
      return;
    }

    const update = () => setFitScale(Math.min(1.25, (element.clientWidth - 4) / (document.page.width + 34)));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);

    return () => observer.disconnect();
  }, [document]);

  const dirtyRef = useRef(false);
  const markDirty = () => {
    if (dirtyRef.current) {
      return;
    }

    dirtyRef.current = true;
    setDirty(true);
    onDirtyChange(true);
  };

  const currentRange = () => {
    const selection = window.getSelection();
    if (selection?.rangeCount) {
      const range = selection.getRangeAt(0);
      if (pagesRef.current?.contains(range.commonAncestorContainer)) {
        return range;
      }
    }

    const saved = savedRange.current;
    return saved?.startContainer.isConnected && saved.endContainer.isConnected ? saved : null;
  };

  const paragraphsIn = (range: Range) => {
    const root = pagesRef.current;
    if (!root) {
      return [];
    }
    if (range.collapsed) {
      const paragraph = paragraphOf(range.startContainer);
      return paragraph ? [paragraph] : [];
    }

    return Array.from(root.querySelectorAll<HTMLElement>('[data-paragraph]')).filter((paragraph) =>
      range.intersectsNode(paragraph),
    );
  };

  const refreshToolbar = () => {
    const range = currentRange();
    if (!range) {
      return;
    }

    const inside = paragraphsIn(range).filter(isEditable);
    const first = inside[0];
    if (!first) {
      setToolbar(null);
      return;
    }

    let node: Node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE && node.childNodes[range.startOffset]) {
      node = node.childNodes[range.startOffset];
    }
    const look = lookAt(node, first, index, true).look;
    const model = modelOf(first);
    setToolbar({
      look,
      canStyle: inside.some(isRich),
      locked: !inside.some(isRich),
      align: first.dataset.align ?? model?.align ?? 'left',
      style: first.dataset.styleId ?? model?.style ?? null,
    });
  };
  const refreshRef = useRef(refreshToolbar);
  refreshRef.current = refreshToolbar;

  useEffect(() => {
    const onSelection = () => {
      const selection = window.getSelection();
      if (!selection?.rangeCount) {
        return;
      }

      const range = selection.getRangeAt(0);
      if (!pagesRef.current?.contains(range.commonAncestorContainer)) {
        return;
      }

      savedRange.current = range.cloneRange();
      refreshRef.current();
    };
    window.document.addEventListener('selectionchange', onSelection);

    return () => window.document.removeEventListener('selectionchange', onSelection);
  }, []);

  const select = (range: Range, focus = true) => {
    const paragraph = paragraphOf(range.startContainer);
    if (focus && paragraph && window.document.activeElement !== paragraph) {
      paragraph.focus({ preventScroll: true });
    }
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    savedRange.current = range.cloneRange();
  };

  const syncHistory = () => setHistorySize({ undo: history.current.undo.length, redo: history.current.redo.length });

  const record = (list: HTMLElement[]) => {
    if (!list.length) {
      return;
    }

    const range = currentRange();
    history.current.undo.push({ paragraphs: list.map(snapshot), selection: range ? saveSelection(range) : null });
    if (history.current.undo.length > 300) {
      history.current.undo.shift();
    }
    history.current.redo = [];
    syncHistory();
    markDirty();
  };

  const step = (from: Snapshot[], to: Snapshot[]) => {
    const entry = from.pop();
    if (!entry) {
      return;
    }

    const range = currentRange();
    to.push({
      paragraphs: entry.paragraphs.map((item) => snapshot(item.paragraph)),
      selection: range ? saveSelection(range) : null,
    });
    for (const item of entry.paragraphs) restore(item);
    typing.current = null;
    if (entry.selection) {
      select(restoreSelection(entry.selection));
    }
    syncHistory();
    markDirty();
    refreshToolbar();
  };
  const undo = () => step(history.current.undo, history.current.redo);
  const redo = () => step(history.current.redo, history.current.undo);

  useEffect(() => {
    const root = pagesRef.current;
    if (!root) {
      return;
    }

    const onBeforeInput = (event: InputEvent) => {
      if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
        event.preventDefault();
        if (event.inputType === 'historyUndo') {
          undo();
        } else {
          redo();
        }
        return;
      }
      if (event.inputType.startsWith('format')) {
        event.preventDefault();
        return;
      }

      const range = currentRange();
      const list = range ? paragraphsIn(range) : [];
      const now = Date.now();
      const burst = typing.current;
      const continuing =
        event.inputType === 'insertText' &&
        burst &&
        list.length === 1 &&
        burst.paragraph === list[0] &&
        now - burst.time < 1500;
      if (!continuing) {
        record(list);
      }
      typing.current = event.inputType === 'insertText' && list.length === 1 ? { paragraph: list[0], time: now } : null;
    };
    root.addEventListener('beforeinput', onBeforeInput);

    return () => root.removeEventListener('beforeinput', onBeforeInput);
  });

  const applyLook = (patch: LookPatch) => {
    const root = pagesRef.current;
    const live = currentRange();
    if (!root || !live) {
      return;
    }

    const range = live.cloneRange();
    const list = paragraphsIn(range).filter(isRich);
    if (!list.length) {
      return;
    }

    record(list);
    typing.current = null;
    if (range.collapsed && !expandToWord(range)) {
      const marker = window.document.createTextNode('\u200b');
      range.insertNode(marker);
      restyle(marker, patch, index);
      const caret = window.document.createRange();
      caret.setStart(marker, 1);
      caret.collapse(true);
      select(caret);
      refreshToolbar();
      return;
    }

    splitAtEdges(range);
    const texts = styleableText(range, root, isRich);
    for (const text of texts) restyle(text, patch, index);
    if (texts.length) {
      const next = window.document.createRange();
      next.setStart(texts[0], 0);
      const last = texts[texts.length - 1];
      next.setEnd(last, last.length);
      select(next);
    }

    refreshToolbar();
  };

  const setParagraphs = (change: (paragraph: HTMLElement) => void) => {
    const range = currentRange();
    if (!range) {
      return;
    }

    const list = paragraphsIn(range).filter(isEditable);
    if (!list.length) {
      return;
    }

    record(list);
    typing.current = null;
    for (const paragraph of list) change(paragraph);
    select(range);
    refreshToolbar();
  };

  const setAlign = (align: string) =>
    setParagraphs((paragraph) => {
      const original = modelOf(paragraph)?.align ?? 'left';
      paragraph.style.textAlign = align === 'left' ? '' : align;
      if (align === original) {
        delete paragraph.dataset.align;
      } else {
        paragraph.dataset.align = align;
      }
    });

  const setStyle = (styleId: string) =>
    setParagraphs((paragraph) => {
      if (styleId === (modelOf(paragraph)?.style ?? null)) {
        delete paragraph.dataset.styleId;
      } else {
        paragraph.dataset.styleId = styleId;
      }
      const heading = stylesById.get(styleId)?.heading;
      paragraph.className = classNames('ft-word-paragraph', heading && `ft-word-h${heading}`);
      for (const run of paragraph.querySelectorAll<HTMLElement>('[data-run][data-editable="1"]')) {
        paintRun(run, paragraph, index);
      }
    });

  const toggle = (key: 'bold' | 'italic' | 'underline' | 'strike') => {
    if (toolbar?.canStyle) {
      applyLook({ [key]: !toolbar.look[key] });
    }
  };

  const clearFormatting = () => {
    const range = currentRange();
    const paragraph = range && paragraphsIn(range).find(isRich);
    if (!paragraph) {
      return;
    }

    const styleId = paragraph.dataset.styleId ?? modelOf(paragraph)?.style;
    const style: WordStyle | undefined = (styleId && stylesById.get(styleId)) || stylesById.get('Normal');
    applyLook({
      bold: !!style?.bold,
      italic: !!style?.italic,
      underline: false,
      strike: false,
      color: style?.color,
      highlight: undefined,
      ...(style ? { size: style.size, font: style.font } : {}),
    });
  };

  const backToPage = () => {
    const range = currentRange();
    if (range) {
      select(range);
    }
  };

  const save = () => {
    const root = pagesRef.current;
    if (readOnly || saving || !root) {
      return;
    }

    const texts = new Map<number, string>();
    const paragraphEdits: ParagraphEdit[] = [];
    const rewritten = new Set<number>();
    for (const paragraph of root.querySelectorAll<HTMLElement>('[data-paragraph]')) {
      const id = Number(paragraph.dataset.paragraphId);
      const edit: ParagraphEdit = { paragraph: id };
      if (paragraph.dataset.align !== undefined) {
        edit.align = paragraph.dataset.align;
      }
      if (paragraph.dataset.styleId !== undefined) {
        edit.style = paragraph.dataset.styleId;
      }
      if (isRich(paragraph)) {
        const { segments, plain } = segmentsOf(paragraph, index);
        if (plain) {
          collectParagraph(paragraph, texts);
        } else {
          edit.runs = segments;
          for (const run of modelOf(paragraph)?.runs ?? []) rewritten.add(run.id);
        }
      } else if (isEditable(paragraph)) {
        collectParagraph(paragraph, texts);
      }
      if (edit.runs || edit.align !== undefined || edit.style !== undefined) {
        paragraphEdits.push(edit);
      }
    }

    const edits: RunEdit[] = [];
    for (const [run, text] of texts) {
      if (originals.has(run) && originals.get(run) !== text && !rewritten.has(run)) {
        edits.push({ run, text });
      }
    }
    if (!edits.length && !paragraphEdits.length) {
      dirtyRef.current = false;
      setDirty(false);
      onDirtyChange(false);
      return;
    }

    onSave({ edits, paragraphs: paragraphEdits });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (mod && key === 's') {
      event.preventDefault();
      save();
      return;
    }
    if (readOnly || saving) {
      return;
    }
    if (mod && (key === 'z' || key === 'y')) {
      event.preventDefault();
      if (key === 'y' || event.shiftKey) {
        redo();
      } else {
        undo();
      }
      return;
    }

    const looks: Record<string, 'bold' | 'italic' | 'underline'> = { b: 'bold', i: 'italic', u: 'underline' };
    if (mod && !event.altKey && looks[key]) {
      event.preventDefault();
      toggle(looks[key]);
      return;
    }

    const aligns: Record<string, string> = { l: 'left', e: 'center', r: 'right', j: 'justify' };
    if (mod && !event.altKey && !event.shiftKey && aligns[key]) {
      event.preventDefault();
      setAlign(aligns[key]);
      return;
    }
    if (mod && key === ' ') {
      event.preventDefault();
      clearFormatting();
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      window.document.execCommand('insertLineBreak');
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (readOnly || saving) {
      return;
    }

    typing.current = null;
    window.document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
    typing.current = null;
  };

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const link = (event.target as HTMLElement).closest<HTMLElement>('[data-link]')?.dataset.link;
    if (link && (event.ctrlKey || event.metaKey) && /^https?:/i.test(link)) {
      window.open(link, '_blank', 'noopener,noreferrer');
    }
  };

  const scale = zoom === 'fit' ? fitScale : 1;
  const look = toolbar?.look;
  const canStyle = !!toolbar?.canStyle;
  const fontName = look?.font ?? 'Calibri';
  const styleData = document.styles.map((style) => ({ value: style.id, label: style.name }));

  return (
    <div className='ft-word'>
      <div className='ft-format-bar'>
        {!readOnly && (
          <>
            <ToolGroup>
              <ToolButton
                label={t('documents.undo', {})}
                icon={faRotateLeft}
                disabled={!historySize.undo}
                onClick={undo}
              />
              <ToolButton
                label={t('documents.redo', {})}
                icon={faRotateRight}
                disabled={!historySize.redo}
                onClick={redo}
              />
            </ToolGroup>
            {styleData.length > 0 && (
              <ToolGroup>
                <Select
                  size='xs'
                  className='ft-format-style'
                  aria-label={t('documents.word.style', {})}
                  placeholder={t('documents.word.style', {})}
                  data={styleData}
                  value={toolbar?.style ?? null}
                  disabled={!toolbar}
                  searchable
                  maxDropdownHeight={320}
                  comboboxProps={{ withinPortal: true, width: 220, position: 'bottom-start' }}
                  onChange={(value) => {
                    if (value) {
                      setStyle(value);
                    }
                    backToPage();
                  }}
                />
              </ToolGroup>
            )}
            <ToolGroup>
              <ComboField
                label={t('documents.format.font', {})}
                value={canStyle ? fontName : ''}
                options={FONTS.includes(fontName) ? FONTS : [fontName, ...FONTS]}
                width={150}
                disabled={!canStyle}
                onCommit={(font) => {
                  applyLook({ font });
                  return undefined;
                }}
                onDone={backToPage}
              />
              <ComboField
                label={t('documents.format.size', {})}
                value={canStyle && look ? String(look.size) : ''}
                options={FONT_SIZES.map(String)}
                width={64}
                disabled={!canStyle}
                onCommit={(text) => {
                  const size = Number(text.replace(',', '.'));
                  if (!Number.isFinite(size) || size < 1 || size > 1638) {
                    return false;
                  }

                  applyLook({ size: Math.round(size * 2) / 2 });

                  return undefined;
                }}
                onDone={backToPage}
              />
            </ToolGroup>
            <ToolGroup>
              <ToolButton
                label={t('documents.format.bold', {})}
                icon={faBold}
                active={canStyle && look?.bold}
                disabled={!canStyle}
                onClick={() => toggle('bold')}
              />
              <ToolButton
                label={t('documents.format.italic', {})}
                icon={faItalic}
                active={canStyle && look?.italic}
                disabled={!canStyle}
                onClick={() => toggle('italic')}
              />
              <ToolButton
                label={t('documents.format.underline', {})}
                icon={faUnderline}
                active={canStyle && look?.underline}
                disabled={!canStyle}
                onClick={() => toggle('underline')}
              />
              <ToolButton
                label={t('documents.format.strike', {})}
                icon={faStrikethrough}
                active={canStyle && look?.strike}
                disabled={!canStyle}
                onClick={() => toggle('strike')}
              />
              <ColorButton
                label={t('documents.format.textColor', {})}
                icon={faFont}
                value={canStyle ? look?.color : undefined}
                noneLabel={t('documents.format.automatic', {})}
                disabled={!canStyle}
                onChange={(color) => {
                  applyLook({ color: color || undefined });
                  backToPage();
                }}
              />
              <ColorButton
                label={t('documents.format.highlight', {})}
                icon={faHighlighter}
                value={canStyle ? look?.highlight : undefined}
                noneLabel={t('documents.format.noHighlight', {})}
                disabled={!canStyle}
                onChange={(color) => {
                  applyLook({ highlight: color || undefined });
                  backToPage();
                }}
              />
            </ToolGroup>
            <ToolGroup>
              {ALIGNMENTS.map((item) => (
                <ToolButton
                  key={item.value}
                  label={t(`documents.format.${item.label}`, {})}
                  icon={item.icon}
                  active={toolbar?.align === item.value}
                  disabled={!toolbar}
                  onClick={() => setAlign(item.value)}
                />
              ))}
            </ToolGroup>
            <ToolGroup>
              <ToolButton
                label={t('documents.format.clear', {})}
                icon={faRemoveFormat}
                disabled={!canStyle}
                onClick={clearFormatting}
              />
            </ToolGroup>
            {toolbar?.locked && (
              <Text size='xs' c='dimmed' className='ft-word-hint'>
                {t('documents.word.locked', {})}
              </Text>
            )}
          </>
        )}
        <span className='ft-format-spacer' />
        <SegmentedControl
          size='xs'
          value={zoom}
          onChange={(value) => setZoom(value as 'fit' | '100')}
          data={[
            { value: 'fit', label: t('documents.word.fit', {}) },
            { value: '100', label: '100%' },
          ]}
        />
        {!readOnly && (
          <Button
            size='compact-sm'
            leftSection={<FontAwesomeIcon icon={faFloppyDisk} />}
            disabled={!dirty}
            loading={saving}
            onClick={save}
          >
            {t('documents.save', {})}
          </Button>
        )}
      </div>
      <div ref={scrollRef} className='ft-word-scroll'>
        <div
          ref={pagesRef}
          className='ft-word-pages'
          style={{ zoom: scale }}
          onInput={markDirty}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onClick={onClick}
          onDrop={(event) => event.preventDefault()}
        >
          <Pages document={document} editable={!readOnly} />
        </div>
      </div>
    </div>
  );
}
