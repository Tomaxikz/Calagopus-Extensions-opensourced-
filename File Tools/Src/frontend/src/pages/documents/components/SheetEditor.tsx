import {
  faAlignCenter,
  faAlignLeft,
  faAlignRight,
  faArrowsDownToLine,
  faArrowsUpToLine,
  faArrowTurnDown,
  faBold,
  faBorderStyle,
  faChevronDown,
  faFillDrip,
  faFloppyDisk,
  faFont,
  faGripLines,
  faItalic,
  faMinus,
  faPlus,
  faRemoveFormat,
  faRotateLeft,
  faRotateRight,
  faStrikethrough,
  faTableCellsLarge,
  faUnderline,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import classNames from 'classnames';
import {
  type ClipboardEvent,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type UIEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import Menu from '@/elements/overlays/Menu.tsx';
import Popover from '@/elements/overlays/Popover.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import type { Book, CellStyle, Sheet, SheetCell, SheetChanges, StylePatch } from '../api/api.ts';
import { useExtTranslations } from '../../../translations.ts';
import { type Change, type Pending, beginChanges, replayChanges, sheetChanges } from '../lib/sheetChanges.ts';
import {
  BORDER_LINES,
  type BorderKind,
  borderPatch,
  formatNumber,
  isDateCode,
  mergePatch,
  NUMBER_FORMATS,
  parseTyped,
  prunePatch,
  serialFromDate,
  serialFromIso,
  shiftDecimals,
  withPatch,
} from '../lib/sheetFormat.ts';
import {
  BorderGlyph,
  ColorButton,
  ComboField,
  FONT_SIZES,
  FONTS,
  keepSelection,
  ToolButton,
  ToolGroup,
} from './FormatControls.tsx';

const HEADER_HEIGHT = 24;
const HEADER_WIDTH = 52;
const EXTRA_ROWS = 50;
const EXTRA_COLS = 8;
const KEY = 20000;
const MAX_FORMAT_CELLS = 100000;

export function columnName(col: number) {
  let name = '';
  let n = col;
  do {
    name = String.fromCharCode(65 + (n % 26)) + name;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);

  return name;
}

const BORDER_STYLES: Record<string, string> = {
  thin: '1px solid',
  hair: '1px solid',
  medium: '2px solid',
  thick: '3px solid',
  dashed: '1px dashed',
  mediumDashed: '2px dashed',
  dashDot: '1px dashed',
  mediumDashDot: '2px dashed',
  dashDotDot: '1px dotted',
  slantDashDot: '2px dashed',
  dotted: '1px dotted',
  double: '3px double',
};

const border = (value: CellStyle['border_top']) =>
  value ? `${BORDER_STYLES[value.style] ?? '1px solid'} ${value.color ?? 'var(--ft-sheet-ink)'}` : undefined;

function cellCss(style: CellStyle | undefined, kind: SheetCell['k'] | undefined, text: string): CSSProperties {
  const css: CSSProperties = {};
  const align =
    style?.align ?? (kind === 'n' || kind === 'd' ? 'right' : kind === 'b' || kind === 'e' ? 'center' : undefined);
  if (align === 'center' || align === 'centerContinuous') {
    css.justifyContent = 'center';
  } else if (align === 'right') {
    css.justifyContent = 'flex-end';
  }
  if (style?.valign === 'top') {
    css.alignItems = 'flex-start';
  } else if (style?.valign === 'center') {
    css.alignItems = 'center';
  }
  if (style?.fill) {
    css.background = style.fill;
  }
  if (style?.color) {
    css.color = style.color;
  }
  if (style?.bold) {
    css.fontWeight = 700;
  }
  if (style?.italic) {
    css.fontStyle = 'italic';
  }
  const decorations = [style?.underline && 'underline', style?.strike && 'line-through'].filter(Boolean);
  if (decorations.length) {
    css.textDecoration = decorations.join(' ');
  }
  if (style?.size) {
    css.fontSize = `${style.size}pt`;
  }
  if (style?.font) {
    css.fontFamily = `"${style.font}", var(--ft-sheet-font)`;
  }
  if (style?.wrap) {
    css.whiteSpace = 'pre-wrap';
    css.wordBreak = 'break-word';
    if (align === 'center') {
      css.textAlign = 'center';
    } else if (align === 'right') {
      css.textAlign = 'right';
    }
  }
  if (style?.indent) {
    css.paddingLeft = 4 + style.indent * 9;
  }
  const top = border(style?.border_top);
  const right = border(style?.border_right);
  const bottom = border(style?.border_bottom);
  const left = border(style?.border_left);
  if (top) {
    css.borderTop = top;
  }
  if (right) {
    css.borderRight = right;
  }
  if (bottom) {
    css.borderBottom = bottom;
  }
  if (left) {
    css.borderLeft = left;
  }
  if (!text) {
    css.color = 'transparent';
  }

  return css;
}

function offsets(count: number, size: (index: number) => number) {
  const start = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) start[i + 1] = start[i] + size(i);

  return start;
}

function itemAt(start: Float64Array, position: number) {
  let low = 0;
  let high = start.length - 2;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (start[mid] <= position) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  return Math.max(0, low);
}

type Merge = Sheet['merges'][number];

interface Range {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

const normalized = (anchor: { r: number; c: number }, focus: { r: number; c: number }): Range => ({
  r1: Math.min(anchor.r, focus.r),
  c1: Math.min(anchor.c, focus.c),
  r2: Math.max(anchor.r, focus.r),
  c2: Math.max(anchor.c, focus.c),
});

const overlaps = (merge: Merge, range: Range) =>
  merge[0] <= range.r2 && merge[2] >= range.r1 && merge[1] <= range.c2 && merge[3] >= range.c1;

function coverMerges(range: Range, merges: Merge[]): Range {
  const out = { ...range };
  for (let changed = true; changed;) {
    changed = false;
    for (const merge of merges) {
      if (!overlaps(merge, out)) {
        continue;
      }

      if (merge[0] < out.r1 || merge[1] < out.c1 || merge[2] > out.r2 || merge[3] > out.c2) {
        out.r1 = Math.min(out.r1, merge[0]);
        out.c1 = Math.min(out.c1, merge[1]);
        out.r2 = Math.max(out.r2, merge[2]);
        out.c2 = Math.max(out.c2, merge[3]);
        changed = true;
      }
    }
  }

  return out;
}

const sameMerges = (a: Merge[], b: Merge[]) => {
  const keys = (list: Merge[]) =>
    list
      .map((merge) => merge.join(','))
      .sort()
      .join(';');
  return keys(a) === keys(b);
};

const VALIGN_ICONS: Record<string, IconDefinition> = {
  top: faArrowsUpToLine,
  center: faGripLines,
  bottom: faArrowsDownToLine,
};

export interface SheetEditorProps {
  book: Book;
  readOnly?: boolean;
  saving: boolean;
  onSave: (changes: SheetChanges) => void;
  onDirtyChange: (dirty: boolean) => void;
}

export default function SheetEditor({ book, readOnly, saving, onSave, onDirtyChange }: SheetEditorProps) {
  const { t, tItem } = useExtTranslations();
  const [sheetIndex, setSheetIndex] = useState(() =>
    Math.max(
      0,
      book.sheets.findIndex((sheet) => !sheet.hidden),
    ),
  );
  const sheet: Sheet = book.sheets[sheetIndex] ?? book.sheets[0];
  const [anchor, setAnchor] = useState({ r: 0, c: 0 });
  const [focus, setFocus] = useState({ r: 0, c: 0 });
  const [editing, setEditing] = useState<{ r: number; c: number; value: string } | null>(null);
  const [pending, setPending] = useState<Pending>(() => ({
    edits: new Map(),
    formats: new Map(),
    merges: new Map(),
    sizes: new Map(),
  }));
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const [history, setHistory] = useState<{ undo: Change[][]; redo: Change[][] }>({ undo: [], redo: [] });
  const [scroll, setScroll] = useState({ top: 0, left: 0 });
  const [viewport, setViewport] = useState({ width: 800, height: 500 });
  const [barValue, setBarValue] = useState<string | null>(null);
  const [resizing, setResizing] = useState<{ kind: 'c' | 'r'; index: number; size: number } | null>(null);
  const [borderLine, setBorderLine] = useState<(typeof BORDER_LINES)[number]>('thin');
  const [borderColor, setBorderColor] = useState('');
  const [bordersOpen, setBordersOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const captureRef = useRef<HTMLTextAreaElement>(null);
  const focusGrid = () => captureRef.current?.focus({ preventScroll: true });
  const canFormat = !readOnly && book.format === 'xlsx';

  const changeCount = pending.edits.size + pending.formats.size + pending.merges.size + pending.sizes.size;
  useEffect(() => {
    captureRef.current?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) {
      return;
    }

    const observer = new ResizeObserver(() =>
      setViewport({ width: element.clientWidth, height: element.clientHeight }),
    );
    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  const cells = useMemo(() => {
    const map = new Map<number, SheetCell>();
    for (const cell of sheet.cells) map.set(cell.r * KEY + cell.c, cell);

    return map;
  }, [sheet]);

  const rowCount = Math.max(sheet.rows + EXTRA_ROWS, 100);
  const colCount = Math.min(16384, Math.max(sheet.cols + EXTRA_COLS, 26));

  const colStart = useMemo(() => {
    const widths = new Map(sheet.col_widths);
    const hidden = new Set(sheet.hidden_cols);
    return offsets(colCount, (c) => {
      if (resizing?.kind === 'c' && resizing.index === c) {
        return resizing.size;
      }

      const changed = pending.sizes.get(`c:${sheetIndex}:${c}`);
      if (changed !== undefined) {
        return changed;
      }

      return hidden.has(c) ? 0 : (widths.get(c) ?? sheet.default_col_width);
    });
  }, [sheet, sheetIndex, colCount, pending.sizes, resizing]);

  const rowStart = useMemo(() => {
    const heights = new Map(sheet.row_heights);
    const hidden = new Set(sheet.hidden_rows);
    return offsets(rowCount, (r) => {
      if (resizing?.kind === 'r' && resizing.index === r) {
        return resizing.size;
      }

      const changed = pending.sizes.get(`r:${sheetIndex}:${r}`);
      if (changed !== undefined) {
        return changed;
      }

      return hidden.has(r) ? 0 : (heights.get(r) ?? sheet.default_row_height);
    });
  }, [sheet, sheetIndex, rowCount, pending.sizes, resizing]);

  const merges: Merge[] = pending.merges.get(sheetIndex) ?? sheet.merges;

  const mergeAt = useMemo(() => {
    const map = new Map<number, Merge>();
    for (const merge of merges) {
      for (let r = merge[0]; r <= Math.min(merge[2], merge[0] + 500); r++) {
        for (let c = merge[1]; c <= Math.min(merge[3], merge[1] + 200); c++) map.set(r * KEY + c, merge);
      }
    }

    return map;
  }, [merges]);

  const editKey = useCallback((r: number, c: number) => `${sheetIndex}:${r}:${c}`, [sheetIndex]);

  const rawOf = useCallback(
    (r: number, c: number) => {
      const cell = cells.get(r * KEY + c);
      if (!cell) {
        return '';
      }
      if (cell.f) {
        return `=${cell.f}`;
      }

      return cell.v ?? cell.d ?? '';
    },
    [cells],
  );

  const cellValue = useCallback(
    (r: number, c: number) => pending.edits.get(editKey(r, c)) ?? rawOf(r, c),
    [pending.edits, editKey, rawOf],
  );

  const input = editing ?? (barValue === null ? null : { ...anchor, value: barValue });
  const inputChanged = input && input.value !== cellValue(input.r, input.c);
  const dirty = changeCount > 0 || !!inputChanged;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const baseStyleOf = useCallback(
    (r: number, c: number) => {
      const cell = cells.get(r * KEY + c);
      return cell?.s ? book.styles[cell.s] : undefined;
    },
    [cells, book.styles],
  );

  const styleOf = useCallback(
    (r: number, c: number): CellStyle | undefined => {
      const patch = pending.formats.get(editKey(r, c));
      const base = baseStyleOf(r, c);
      if (!patch) {
        return base;
      }

      return withPatch(patch.clear ? book.styles[0] : base, patch);
    },
    [pending.formats, editKey, baseStyleOf, book.styles],
  );

  const numberOf = useCallback(
    (r: number, c: number) => {
      const edit = pending.edits.get(editKey(r, c));
      if (edit !== undefined) {
        return parseTyped(edit)?.value ?? null;
      }

      const cell = cells.get(r * KEY + c);
      if (!cell) {
        return null;
      }
      if (cell.k === 'd') {
        return serialFromIso(cell.v ?? '');
      }
      if (cell.k !== 'n' || (cell.v === undefined && !cell.d)) {
        return null;
      }

      const value = Number((cell.v ?? cell.d ?? '').replace(/,/g, ''));
      return Number.isFinite(value) ? value : null;
    },
    [cells, pending.edits, editKey],
  );

  const shownOf = useCallback(
    (r: number, c: number) => {
      const key = editKey(r, c);
      const edit = pending.edits.get(key);
      const patch = pending.formats.get(key);
      const cell = cells.get(r * KEY + c);
      const formatChanged = patch && (patch.num_format !== undefined || patch.clear);
      if (edit === undefined && !formatChanged) {
        return cell?.d ?? (cell?.f ? `=${cell.f}` : '');
      }

      const code = styleOf(r, c)?.num_format;
      if (edit !== undefined) {
        const typed = parseTyped(edit);
        if (!typed || !code || code === '@' || (typed.date && !isDateCode(code))) {
          return edit;
        }

        return formatNumber(code, typed.value);
      }

      if (cell?.k === 'n' || cell?.k === 'd') {
        const value = numberOf(r, c);
        if (value !== null) {
          return code ? formatNumber(code, value) : formatNumber('General', value);
        }
      }

      return cell?.d ?? '';
    },
    [cells, pending.edits, pending.formats, editKey, styleOf, numberOf],
  );

  const range = coverMerges(normalized(anchor, focus), merges);

  const begin = () => {
    const { draft, batch, set } = beginChanges(pendingRef.current);

    const setValue = (r: number, c: number, value: string) =>
      set('edits', editKey(r, c), value === rawOf(r, c) ? undefined : value);

    const finish = () => {
      if (!batch.length) {
        return;
      }

      pendingRef.current = draft;
      setPending(draft);
      setHistory((current) => ({ undo: [...current.undo.slice(-199), batch], redo: [] }));
    };

    return { draft, set, setValue, finish };
  };

  const apply = (changes: { r: number; c: number; value: string }[]) => {
    if (readOnly || !changes.length) {
      return;
    }

    const batch = begin();
    for (const { r, c, value } of changes) batch.setValue(r, c, value);
    batch.finish();
  };

  const replay = (batch: Change[], forward: boolean) => {
    const next = replayChanges(pendingRef.current, batch, forward);
    pendingRef.current = next;
    setPending(next);
  };

  const undo = () => {
    const batch = history.undo.at(-1);
    if (readOnly || saving || !batch) {
      return;
    }

    replay(batch, false);
    setHistory({ undo: history.undo.slice(0, -1), redo: [batch, ...history.redo] });
  };

  const redo = () => {
    const [batch, ...rest] = history.redo;
    if (readOnly || saving || !batch) {
      return;
    }

    replay(batch, true);
    setHistory({ undo: [...history.undo, batch], redo: rest });
  };

  const save = () => {
    if (readOnly || saving || !dirty) {
      return;
    }

    if (input) {
      apply([input]);
      setEditing(null);
      setBarValue(null);
    }

    const changes = sheetChanges(book.sheets, pendingRef.current);
    if (changes.edits.length || changes.formats.length || changes.merges.length || changes.sizes.length) {
      onSave(changes);
    }
  };

  const format = (patchFor: StylePatch | ((r: number, c: number) => StylePatch | null)) => {
    if (!canFormat) {
      return;
    }

    const batch = begin();
    let count = 0;
    for (let r = range.r1; r <= range.r2; r++) {
      for (let c = range.c1; c <= range.c2; c++) {
        if (++count > MAX_FORMAT_CELLS) {
          break;
        }

        const patch = typeof patchFor === 'function' ? patchFor(r, c) : patchFor;
        if (!patch) {
          continue;
        }

        const key = editKey(r, c);
        const before = batch.draft.formats.get(key);
        batch.set('formats', key, prunePatch(mergePatch(before, patch), baseStyleOf(r, c)));
      }
    }

    batch.finish();
    focusGrid();
  };

  const active: CellStyle = styleOf(anchor.r, anchor.c) ?? {};
  const defaultStyle = book.styles[0] ?? {};
  const toggle = (key: 'bold' | 'italic' | 'underline' | 'strike' | 'wrap') => format({ [key]: !active[key] });

  const merge = (center: boolean) => {
    if (!canFormat || (range.r1 === range.r2 && range.c1 === range.c2)) {
      return;
    }

    const batch = begin();
    const next = [
      ...merges.filter((item) => !overlaps(item, range)),
      [range.r1, range.c1, range.r2, range.c2] as Merge,
    ];
    batch.set('merges', sheetIndex, sameMerges(next, sheet.merges) ? undefined : next);
    let kept = cellValue(range.r1, range.c1);
    for (let r = range.r1; r <= range.r2; r++) {
      for (let c = range.c1; c <= range.c2; c++) {
        if (r === range.r1 && c === range.c1) {
          continue;
        }

        const value = cellValue(r, c);
        if (value === '') {
          continue;
        }

        if (kept === '') {
          kept = value;
          batch.setValue(range.r1, range.c1, value);
        }

        batch.setValue(r, c, '');
      }
    }
    if (center) {
      const key = editKey(range.r1, range.c1);
      const patch = mergePatch(batch.draft.formats.get(key), { align: 'center' });
      batch.set('formats', key, prunePatch(patch, baseStyleOf(range.r1, range.c1)));
    }

    batch.finish();
    focusGrid();
  };

  const unmerge = () => {
    const next = merges.filter((item) => !overlaps(item, range));
    if (next.length === merges.length) {
      return;
    }

    const batch = begin();
    batch.set('merges', sheetIndex, sameMerges(next, sheet.merges) ? undefined : next);
    batch.finish();
    focusGrid();
  };

  const setSize = (kind: 'c' | 'r', index: number, size: number) => {
    const sizes = new Map(kind === 'c' ? sheet.col_widths : sheet.row_heights);
    const fallback = kind === 'c' ? sheet.default_col_width : sheet.default_row_height;
    const [first, last] = kind === 'c' ? [range.c1, range.c2] : [range.r1, range.r2];
    const fullSpan =
      kind === 'c' ? range.r1 === 0 && range.r2 === rowCount - 1 : range.c1 === 0 && range.c2 === colCount - 1;
    const resizeSelection = fullSpan && first <= index && index <= last;
    const [from, to] = resizeSelection ? [first, last] : [index, index];
    const batch = begin();
    for (let i = from; i <= to; i++) {
      batch.set('sizes', `${kind}:${sheetIndex}:${i}`, size === (sizes.get(i) ?? fallback) ? undefined : size);
    }

    batch.finish();
  };

  const resizeDrag = useRef<AbortController | null>(null);
  useEffect(() => () => resizeDrag.current?.abort(), []);

  const startResize = (kind: 'c' | 'r', index: number, size: number) => (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
    resizeDrag.current?.abort();
    const drag = new AbortController();
    resizeDrag.current = drag;
    const start = kind === 'c' ? event.clientX : event.clientY;
    let current = size;
    const move = (moveEvent: globalThis.MouseEvent) => {
      const position = kind === 'c' ? moveEvent.clientX : moveEvent.clientY;
      current = Math.max(kind === 'c' ? 16 : 10, Math.round(size + position - start));
      setResizing({ kind, index, size: current });
    };

    const up = () => {
      drag.abort();
      setResizing(null);
      if (current !== size) {
        setSize(kind, index, current);
      }
      focusGrid();
    };

    window.addEventListener('mousemove', move, { signal: drag.signal });
    window.addEventListener('mouseup', up, { signal: drag.signal });
  };

  const autoFit = (c: number) => {
    const canvas = document.createElement('canvas').getContext('2d');
    if (!canvas) {
      return;
    }

    let widest = 0;
    const rows = new Set<number>();
    for (const cell of sheet.cells) {
      if (cell.c === c) {
        rows.add(cell.r);
      }
    }

    for (const key of pending.edits.keys()) {
      const [s, r, col] = key.split(':').map(Number);
      if (s === sheetIndex && col === c) {
        rows.add(r);
      }
    }

    for (const r of rows) {
      if (mergeAt.has(r * KEY + c)) {
        continue;
      }

      const text = shownOf(r, c);
      if (!text) {
        continue;
      }

      const style = styleOf(r, c);
      const font = style?.font ?? defaultStyle.font ?? 'Calibri';
      canvas.font = `${style?.italic ? 'italic ' : ''}${style?.bold ? '700 ' : ''}${style?.size ?? defaultStyle.size ?? 11}pt "${font}", Carlito, "Liberation Sans", Arial, sans-serif`;
      for (const line of text.split('\n')) widest = Math.max(widest, canvas.measureText(line).width);
    }
    if (widest > 0) {
      setSize('c', c, Math.min(600, Math.ceil(widest + 12)));
    }
  };

  const scrollIntoView = (r: number, c: number) => {
    const element = scrollRef.current;
    if (!element) {
      return;
    }

    const top = rowStart[r];
    const bottom = rowStart[r + 1];
    const left = colStart[c];
    const right = colStart[c + 1];
    const viewHeight = element.clientHeight - HEADER_HEIGHT;
    const viewWidth = element.clientWidth - HEADER_WIDTH;
    if (top < element.scrollTop) {
      element.scrollTop = top;
    } else if (bottom > element.scrollTop + viewHeight) {
      element.scrollTop = bottom - viewHeight;
    }
    if (left < element.scrollLeft) {
      element.scrollLeft = left;
    } else if (right > element.scrollLeft + viewWidth) {
      element.scrollLeft = right - viewWidth;
    }
  };

  const select = (r: number, c: number, extend = false) => {
    const target = { r: Math.max(0, Math.min(rowCount - 1, r)), c: Math.max(0, Math.min(colCount - 1, c)) };
    if (!extend) {
      setAnchor(target);
    }
    setFocus(target);
    setBarValue(null);
    scrollIntoView(target.r, target.c);
  };

  const startEditing = (initial?: string) => {
    if (readOnly) {
      return;
    }

    setEditing({ r: anchor.r, c: anchor.c, value: initial ?? cellValue(anchor.r, anchor.c) });
  };

  const commitEditing = (move?: [number, number]) => {
    if (!editing) {
      return;
    }

    apply([{ r: editing.r, c: editing.c, value: editing.value }]);
    setEditing(null);
    if (move) {
      select(editing.r + move[0], editing.c + move[1]);
    }
    focusGrid();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (editing) {
      return;
    }

    const mod = event.ctrlKey || event.metaKey;
    const key = event.key;
    const lower = key.toLowerCase();
    if (mod && lower === 'z') {
      event.preventDefault();
      if (event.shiftKey) {
        redo();
      } else {
        undo();
      }
      return;
    }
    if (mod && lower === 'y') {
      event.preventDefault();
      redo();
      return;
    }
    if (mod && lower === 'a') {
      event.preventDefault();
      setAnchor({ r: 0, c: 0 });
      setFocus({ r: Math.max(0, sheet.rows - 1), c: Math.max(0, sheet.cols - 1) });
      return;
    }

    const shortcuts: Record<string, 'bold' | 'italic' | 'underline' | 'strike'> = {
      b: 'bold',
      i: 'italic',
      u: 'underline',
      '5': 'strike',
    };
    if (mod && !event.altKey && shortcuts[lower]) {
      event.preventDefault();
      toggle(shortcuts[lower]);
      return;
    }

    const moves: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
      Enter: [event.shiftKey ? -1 : 1, 0],
      Tab: [0, event.shiftKey ? -1 : 1],
    };
    if (key in moves) {
      event.preventDefault();
      const [dr, dc] = moves[key];
      if (event.shiftKey && key.startsWith('Arrow')) {
        select(focus.r + dr, focus.c + dc, true);
      } else if (mod && key.startsWith('Arrow')) {
        select(
          dr ? (dr > 0 ? Math.max(0, sheet.rows - 1) : 0) : anchor.r,
          dc ? (dc > 0 ? Math.max(0, sheet.cols - 1) : 0) : anchor.c,
        );
      } else {
        const block = mergeAt.get(anchor.r * KEY + anchor.c);
        const r = dr > 0 && block ? block[2] + 1 : dr < 0 && block ? block[0] - 1 : anchor.r + dr;
        const c = dc > 0 && block ? block[3] + 1 : dc < 0 && block ? block[1] - 1 : anchor.c + dc;
        const target = mergeAt.get(r * KEY + c);
        select(target ? target[0] : dr ? r : anchor.r, target ? target[1] : dc ? c : anchor.c);
      }

      return;
    }
    if (key === 'PageDown' || key === 'PageUp') {
      event.preventDefault();
      const rows = Math.max(1, Math.floor((viewport.height - HEADER_HEIGHT) / sheet.default_row_height) - 1);
      select(anchor.r + (key === 'PageDown' ? rows : -rows), anchor.c);
      return;
    }
    if (key === 'Home') {
      event.preventDefault();
      select(mod ? 0 : anchor.r, 0);
      return;
    }
    if (key === 'F2') {
      event.preventDefault();
      startEditing();
      return;
    }
    if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault();
      const changes = [];
      for (let r = range.r1; r <= Math.min(range.r2, range.r1 + 5000); r++) {
        for (let c = range.c1; c <= Math.min(range.c2, range.c1 + 500); c++) {
          if (cellValue(r, c) !== '') {
            changes.push({ r, c, value: '' });
          }
        }
      }

      apply(changes);
      return;
    }
  };

  const onCaptureInput = (event: FormEvent<HTMLTextAreaElement>) => {
    const text = event.currentTarget.value;
    event.currentTarget.value = '';
    if (text && !editing) {
      startEditing(text);
    }
  };

  const onCopy = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (editing) {
      return;
    }

    event.preventDefault();
    const lines = [];
    for (let r = range.r1; r <= Math.min(range.r2, range.r1 + 10000); r++) {
      const values = [];
      for (let c = range.c1; c <= Math.min(range.c2, range.c1 + 500); c++) values.push(shownOf(r, c));
      lines.push(values.join('\t'));
    }

    event.clipboardData.setData('text/plain', lines.join('\n'));
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (editing || readOnly) {
      return;
    }

    event.preventDefault();
    const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n').replace(/\n$/, '');
    const rows = text.split('\n').map((line) => line.split('\t'));
    const changes = [];
    for (let i = 0; i < rows.length && i < 10000; i++) {
      for (let j = 0; j < rows[i].length && j < 500; j++) {
        changes.push({ r: range.r1 + i, c: range.c1 + j, value: rows[i][j] });
      }
    }

    apply(changes);
    setFocus({ r: range.r1 + rows.length - 1, c: range.c1 + Math.max(...rows.map((row) => row.length)) - 1 });
  };

  const cellFromEvent = (event: MouseEvent) => {
    const element = (event.target as HTMLElement).closest<HTMLElement>('[data-r]');
    if (!element) {
      return null;
    }

    return { r: Number(element.dataset.r), c: Number(element.dataset.c) };
  };

  const onMouseDown = (event: MouseEvent) => {
    const cell = cellFromEvent(event);
    if (!cell || event.button !== 0) {
      return;
    }

    if (editing) {
      commitEditing();
    }
    dragging.current = true;
    event.preventDefault();
    select(cell.r, cell.c, event.shiftKey);
    focusGrid();
  };

  const onMouseOver = (event: MouseEvent) => {
    if (!dragging.current || !(event.buttons & 1)) {
      return;
    }

    const cell = cellFromEvent(event);
    if (cell) {
      setFocus(cell);
    }
  };

  useEffect(() => {
    const stop = () => {
      dragging.current = false;
    };
    window.addEventListener('mouseup', stop);

    return () => window.removeEventListener('mouseup', stop);
  }, []);

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollLeft } = event.currentTarget;
    setScroll({ top: scrollTop, left: scrollLeft });
  };

  const changeSheet = (index: number) => {
    if (editing) {
      commitEditing();
    }
    setSheetIndex(index);
    setAnchor({ r: 0, c: 0 });
    setFocus({ r: 0, c: 0 });
    scrollRef.current?.scrollTo({ top: 0, left: 0 });
  };

  const firstRow = itemAt(rowStart, scroll.top);
  const lastRow = Math.min(rowCount - 1, itemAt(rowStart, scroll.top + viewport.height) + 2);
  const firstCol = itemAt(colStart, scroll.left);
  const lastCol = Math.min(colCount - 1, itemAt(colStart, scroll.left + viewport.width) + 1);

  const statusText = useMemo(() => {
    let count = 0;
    let numbers = 0;
    let sum = 0;
    const cellsInRange = (range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1);
    if (cellsInRange < 2 || cellsInRange > 200000) {
      return null;
    }

    for (let r = range.r1; r <= range.r2; r++) {
      for (let c = range.c1; c <= range.c2; c++) {
        const value = cellValue(r, c);
        if (value === '') {
          continue;
        }

        count++;
        const number = Number(value.replace(/,/g, ''));
        if (!Number.isNaN(number) && value.trim() !== '' && !value.startsWith('=')) {
          numbers++;
          sum += number;
        }
      }
    }
    if (!count) {
      return null;
    }

    const pretty = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 6 });
    const parts = [t('documents.sheet.count', { value: count.toLocaleString() })];
    if (numbers) {
      parts.unshift(
        t('documents.sheet.sum', { value: pretty(sum) }),
        t('documents.sheet.average', { value: pretty(sum / numbers) }),
      );
    }

    return parts;
  }, [range.r1, range.r2, range.c1, range.c2, cellValue, t]);

  const totalWidth = HEADER_WIDTH + colStart[colCount];
  const totalHeight = HEADER_HEIGHT + rowStart[rowCount];

  const cellsOut = [];
  for (let r = firstRow; r <= lastRow; r++) {
    const height = rowStart[r + 1] - rowStart[r];
    if (!height) {
      continue;
    }

    for (let c = firstCol; c <= lastCol; c++) {
      const width = colStart[c + 1] - colStart[c];
      if (!width || mergeAt.has(r * KEY + c)) {
        continue;
      }

      cellsOut.push(renderCell(r, c, r, c));
    }
  }

  for (const block of merges) {
    if (block[2] < firstRow || block[0] > lastRow || block[3] < firstCol || block[1] > lastCol) {
      continue;
    }

    cellsOut.push(renderCell(block[0], block[1], block[2], block[3]));
  }

  function renderCell(r: number, c: number, r2: number, c2: number) {
    const cell = cells.get(r * KEY + c);
    const edit = pending.edits.get(editKey(r, c));
    const edited = edit !== undefined;
    const text = shownOf(r, c);
    let style = styleOf(r, c);
    if (r2 !== r || c2 !== c) {
      style = {
        ...style,
        border_bottom: styleOf(r2, c)?.border_bottom ?? style?.border_bottom,
        border_right: styleOf(r, c2)?.border_right ?? style?.border_right,
      };
    }

    const kind = edited ? (parseTyped(edit) ? 'n' : 's') : cell?.k;
    const overflow =
      !style?.wrap && kind === 's' && text && !cells.has(r * KEY + c + 1) && !pending.edits.has(editKey(r, c + 1));

    return (
      <div
        key={`${r}:${c}`}
        data-r={r}
        data-c={c}
        className={classNames(
          'ft-sheet-cell',
          edited && 'ft-sheet-edited',
          overflow && 'ft-sheet-overflow',
          text.startsWith('=') && edited && 'ft-sheet-formula',
        )}
        style={{
          left: HEADER_WIDTH + colStart[c],
          top: HEADER_HEIGHT + rowStart[r],
          width: colStart[c2 + 1] - colStart[c],
          height: rowStart[r2 + 1] - rowStart[r],
          ...cellCss(style, kind, text),
        }}
      >
        <span>{text}</span>
      </div>
    );
  }

  const selectionStyle: CSSProperties = {
    left: HEADER_WIDTH + colStart[range.c1],
    top: HEADER_HEIGHT + rowStart[range.r1],
    width: colStart[range.c2 + 1] - colStart[range.c1],
    height: rowStart[range.r2 + 1] - rowStart[range.r1],
  };

  const activeMerge = mergeAt.get(anchor.r * KEY + anchor.c);
  const activeBox = activeMerge ?? [anchor.r, anchor.c, anchor.r, anchor.c];

  const activeStyle: CSSProperties = {
    left: HEADER_WIDTH + colStart[activeBox[1]],
    top: HEADER_HEIGHT + rowStart[activeBox[0]],
    width: colStart[activeBox[3] + 1] - colStart[activeBox[1]],
    height: rowStart[activeBox[2] + 1] - rowStart[activeBox[0]],
  };

  const single = range.r1 === range.r2 && range.c1 === range.c2;
  const reference = single
    ? `${columnName(anchor.c)}${anchor.r + 1}`
    : `${columnName(range.c1)}${range.r1 + 1}:${columnName(range.c2)}${range.r2 + 1}`;
  const barShown = barValue ?? cellValue(anchor.r, anchor.c);
  const hasMerge = merges.some((item) => overlaps(item, range));

  const fontName = active.font ?? defaultStyle.font ?? 'Calibri';
  const fontSize = active.size ?? defaultStyle.size ?? 11;
  const activeFormat = active.num_format ?? 'General';
  const activePreset = NUMBER_FORMATS.find((preset) => preset.code === activeFormat);
  const valign = active.valign === 'top' || active.valign === 'center' ? active.valign : 'bottom';
  const now = new Date();
  const today = serialFromDate(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), 14, 30)));
  const exampleOf = (code: string) =>
    code === '@' ? 'abc' : formatNumber(code, isDateCode(code) ? today : code.includes('%') ? 0.125 : 1234.5);

  const undoRedo = (
    <ToolGroup>
      <ToolButton label={t('documents.undo', {})} icon={faRotateLeft} disabled={!history.undo.length} onClick={undo} />
      <ToolButton label={t('documents.redo', {})} icon={faRotateRight} disabled={!history.redo.length} onClick={redo} />
    </ToolGroup>
  );

  const saveButton = (
    <Button
      size='compact-sm'
      leftSection={<FontAwesomeIcon icon={faFloppyDisk} />}
      disabled={!dirty}
      loading={saving}
      onClick={save}
    >
      {t('documents.save', {})}
    </Button>
  );

  const borderOptions: { kind: BorderKind; sides: Parameters<typeof BorderGlyph>[0]['sides'] }[] = [
    { kind: 'all', sides: ['top', 'right', 'bottom', 'left', 'insideH', 'insideV'] },
    { kind: 'outside', sides: ['top', 'right', 'bottom', 'left'] },
    { kind: 'inside', sides: ['insideH', 'insideV'] },
    { kind: 'none', sides: [] },
    { kind: 'top', sides: ['top'] },
    { kind: 'bottom', sides: ['bottom'] },
    { kind: 'left', sides: ['left'] },
    { kind: 'right', sides: ['right'] },
  ];

  const borderLabels: Record<BorderKind, string> = {
    all: t('documents.format.borderAll', {}),
    outside: t('documents.format.borderOutside', {}),
    inside: t('documents.format.borderInside', {}),
    none: t('documents.format.borderNone', {}),
    top: t('documents.format.borderTop', {}),
    bottom: t('documents.format.borderBottom', {}),
    left: t('documents.format.borderLeft', {}),
    right: t('documents.format.borderRight', {}),
  };

  const applyBorders = (kind: BorderKind) => {
    const line = { style: borderLine, color: borderColor || undefined };
    format((r, c) => borderPatch(kind, range, r, c, line));
    setBordersOpen(false);
  };

  const formatBar = canFormat && (
    <div className='ft-format-bar'>
      {undoRedo}
      <ToolGroup>
        <ComboField
          label={t('documents.format.font', {})}
          value={fontName}
          options={FONTS.includes(fontName) ? FONTS : [fontName, ...FONTS]}
          width={150}
          onCommit={(font) => {
            format({ font });
            return undefined;
          }}
          onDone={focusGrid}
        />
        <ComboField
          label={t('documents.format.size', {})}
          value={String(fontSize)}
          options={FONT_SIZES.map(String)}
          width={64}
          onCommit={(text) => {
            const size = Number(text.replace(',', '.'));
            if (!Number.isFinite(size) || size < 1 || size > 409) {
              return false;
            }

            format({ size: Math.round(size * 2) / 2 });

            return undefined;
          }}
          onDone={focusGrid}
        />
      </ToolGroup>
      <ToolGroup>
        <ToolButton
          label={t('documents.format.bold', {})}
          icon={faBold}
          active={active.bold}
          onClick={() => toggle('bold')}
        />
        <ToolButton
          label={t('documents.format.italic', {})}
          icon={faItalic}
          active={active.italic}
          onClick={() => toggle('italic')}
        />
        <ToolButton
          label={t('documents.format.underline', {})}
          icon={faUnderline}
          active={active.underline}
          onClick={() => toggle('underline')}
        />
        <ToolButton
          label={t('documents.format.strike', {})}
          icon={faStrikethrough}
          active={active.strike}
          onClick={() => toggle('strike')}
        />
        <ColorButton
          label={t('documents.format.textColor', {})}
          icon={faFont}
          value={active.color}
          noneLabel={t('documents.format.automatic', {})}
          onChange={(color) => format({ color })}
        />
        <ColorButton
          label={t('documents.format.fill', {})}
          icon={faFillDrip}
          value={active.fill}
          noneLabel={t('documents.format.noFill', {})}
          onChange={(fill) => format({ fill })}
        />
      </ToolGroup>
      <ToolGroup>
        <Popover
          opened={bordersOpen}
          onChange={setBordersOpen}
          position='bottom-start'
          shadow='md'
          width={232}
          trapFocus={false}
          returnFocus={false}
        >
          <Popover.Target>
            <Tooltip label={t('documents.format.borders', {})} disabled={bordersOpen}>
              <ActionIcon
                variant={bordersOpen ? 'light' : 'subtle'}
                color={bordersOpen ? undefined : 'gray'}
                size='md'
                onMouseDown={keepSelection}
                onClick={() => setBordersOpen((open) => !open)}
              >
                <BorderGlyph sides={['bottom']} />
              </ActionIcon>
            </Tooltip>
          </Popover.Target>
          <Popover.Dropdown className='ft-format-palette'>
            <div className='ft-format-borders'>
              {borderOptions.map((option) => (
                <Tooltip key={option.kind} label={borderLabels[option.kind]}>
                  <ActionIcon variant='default' size='lg' onClick={() => applyBorders(option.kind)}>
                    <BorderGlyph sides={option.sides} />
                  </ActionIcon>
                </Tooltip>
              ))}
            </div>
            <Text size='xs' c='dimmed'>
              {t('documents.format.borderLine', {})}
            </Text>
            <div className='ft-format-lines'>
              {BORDER_LINES.map((line) => (
                <button
                  key={line}
                  type='button'
                  className={classNames('ft-format-line', line === borderLine && 'ft-format-line-active')}
                  title={t(`documents.format.lines.${line}`, {})}
                  aria-label={t(`documents.format.lines.${line}`, {})}
                  onClick={() => setBorderLine(line)}
                >
                  <span style={{ borderBottom: `${BORDER_STYLES[line]} ${borderColor || 'currentColor'}` }} />
                </button>
              ))}
            </div>
            <div className='ft-format-border-color'>
              <Text size='xs' c='dimmed'>
                {t('documents.format.borderColor', {})}
              </Text>
              <ColorButton
                label={t('documents.format.borderColor', {})}
                icon={faBorderStyle}
                value={borderColor || undefined}
                noneLabel={t('documents.format.automatic', {})}
                withinPortal={false}
                onChange={setBorderColor}
              />
            </div>
          </Popover.Dropdown>
        </Popover>
        <Menu position='bottom-start' shadow='md' returnFocus={false}>
          <Menu.Target>
            <Tooltip label={t('documents.format.merge', {})}>
              <ActionIcon
                variant={activeMerge ? 'light' : 'subtle'}
                color={activeMerge ? undefined : 'gray'}
                size='md'
                onMouseDown={keepSelection}
              >
                <FontAwesomeIcon icon={faTableCellsLarge} />
              </ActionIcon>
            </Tooltip>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item disabled={single} onClick={() => merge(true)}>
              {t('documents.format.mergeCenter', {})}
            </Menu.Item>
            <Menu.Item disabled={single} onClick={() => merge(false)}>
              {t('documents.format.merge', {})}
            </Menu.Item>
            <Menu.Item disabled={!hasMerge} onClick={unmerge}>
              {t('documents.format.unmerge', {})}
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </ToolGroup>
      <ToolGroup>
        {(
          [
            ['left', faAlignLeft, 'alignLeft'],
            ['center', faAlignCenter, 'alignCenter'],
            ['right', faAlignRight, 'alignRight'],
          ] as const
        ).map(([value, icon, label]) => (
          <ToolButton
            key={value}
            label={t(`documents.format.${label}`, {})}
            icon={icon}
            active={active.align === value}
            onClick={() => format({ align: active.align === value ? '' : value })}
          />
        ))}
        <Menu position='bottom-start' shadow='md' returnFocus={false}>
          <Menu.Target>
            <Tooltip label={t('documents.format.verticalAlign', {})}>
              <ActionIcon variant='subtle' color='gray' size='md' onMouseDown={keepSelection}>
                <FontAwesomeIcon icon={VALIGN_ICONS[valign]} />
              </ActionIcon>
            </Tooltip>
          </Menu.Target>
          <Menu.Dropdown>
            {(
              [
                ['top', 'alignTop'],
                ['center', 'alignMiddle'],
                ['bottom', 'alignBottom'],
              ] as const
            ).map(([value, label]) => (
              <Menu.Item
                key={value}
                leftSection={<FontAwesomeIcon icon={VALIGN_ICONS[value]} fixedWidth />}
                className={classNames(valign === value && 'ft-format-menu-active')}
                onClick={() => format({ valign: value === 'bottom' ? '' : value })}
              >
                {t(`documents.format.${label}`, {})}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
        <ToolButton
          label={t('documents.format.wrap', {})}
          icon={faArrowTurnDown}
          active={active.wrap}
          onClick={() => toggle('wrap')}
        />
      </ToolGroup>
      <ToolGroup>
        <Menu position='bottom-start' shadow='md' returnFocus={false} width={250}>
          <Menu.Target>
            <Tooltip label={t('documents.format.numberFormat', {})}>
              <Button
                size='compact-sm'
                variant='subtle'
                color='gray'
                className='ft-format-number'
                rightSection={<FontAwesomeIcon icon={faChevronDown} size='xs' />}
              >
                {activePreset ? t(`documents.format.numberFormats.${activePreset.key}`, {}) : activeFormat}
              </Button>
            </Tooltip>
          </Menu.Target>
          <Menu.Dropdown>
            {NUMBER_FORMATS.map((preset) => (
              <Menu.Item
                key={preset.key}
                className={classNames(preset.code === activeFormat && 'ft-format-menu-active')}
                rightSection={
                  <Text size='xs' c='dimmed'>
                    {exampleOf(preset.code)}
                  </Text>
                }
                onClick={() => format({ num_format: preset.code })}
              >
                {t(`documents.format.numberFormats.${preset.key}`, {})}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
        <ToolButton
          label={t('documents.format.fewerDecimals', {})}
          onClick={() =>
            format((r, c) => ({
              num_format: shiftDecimals(styleOf(r, c)?.num_format, -1, numberOf(r, c) ?? undefined),
            }))
          }
        >
          <span className='ft-format-decimals'>
            .0
            <FontAwesomeIcon icon={faMinus} />
          </span>
        </ToolButton>
        <ToolButton
          label={t('documents.format.moreDecimals', {})}
          onClick={() =>
            format((r, c) => ({ num_format: shiftDecimals(styleOf(r, c)?.num_format, 1, numberOf(r, c) ?? undefined) }))
          }
        >
          <span className='ft-format-decimals'>
            .00
            <FontAwesomeIcon icon={faPlus} />
          </span>
        </ToolButton>
      </ToolGroup>
      <ToolGroup>
        <ToolButton
          label={t('documents.format.clear', {})}
          icon={faRemoveFormat}
          onClick={() => format({ clear: true })}
        />
      </ToolGroup>
      <span className='ft-format-spacer' />
      {saveButton}
    </div>
  );

  return (
    <div
      className='ft-sheet'
      onKeyDownCapture={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          event.stopPropagation();
          save();
        }
      }}
    >
      {formatBar}
      <div className='ft-sheet-toolbar'>
        <span className='ft-sheet-reference'>{reference}</span>
        <input
          className='ft-sheet-bar'
          value={barShown}
          readOnly={readOnly}
          spellCheck={false}
          placeholder={readOnly ? undefined : t('documents.sheet.barPlaceholder', {})}
          onChange={(event) => setBarValue(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              apply([{ r: anchor.r, c: anchor.c, value: barShown }]);
              setBarValue(null);
              select(anchor.r + 1, anchor.c);
              focusGrid();
            } else if (event.key === 'Escape') {
              setBarValue(null);
              focusGrid();
            }
          }}
          onBlur={() => {
            if (barValue !== null) {
              apply([{ r: anchor.r, c: anchor.c, value: barValue }]);
              setBarValue(null);
            }
          }}
        />
        {!readOnly && !canFormat && (
          <>
            {undoRedo}
            {saveButton}
          </>
        )}
      </div>

      <div
        ref={scrollRef}
        className={classNames(
          'ft-sheet-scroll',
          resizing && (resizing.kind === 'c' ? 'ft-sheet-resizing-col' : 'ft-sheet-resizing-row'),
        )}
        onScroll={onScroll}
        onMouseDown={onMouseDown}
        onMouseOver={onMouseOver}
        onDoubleClick={(event) => cellFromEvent(event) && startEditing()}
      >
        <div className='ft-sheet-canvas' style={{ width: totalWidth, height: totalHeight }}>
          <div className='ft-sheet-cells'>
            {cellsOut}
            <div className='ft-sheet-selection' style={selectionStyle} />
            <div className='ft-sheet-active' style={activeStyle} />
            <textarea
              ref={captureRef}
              className='ft-sheet-capture'
              style={{ left: activeStyle.left, top: activeStyle.top }}
              aria-label={reference}
              autoComplete='off'
              autoCorrect='off'
              spellCheck={false}
              onKeyDown={onKeyDown}
              onInput={onCaptureInput}
              onCopy={onCopy}
              onPaste={onPaste}
            />
            {editing && (
              <input
                autoFocus
                className='ft-sheet-input'
                style={{
                  left: HEADER_WIDTH + colStart[editing.c],
                  top: HEADER_HEIGHT + rowStart[editing.r],
                  minWidth: colStart[editing.c + 1] - colStart[editing.c],
                  height: rowStart[editing.r + 1] - rowStart[editing.r],
                }}
                value={editing.value}
                readOnly={readOnly}
                spellCheck={false}
                onFocus={(event) => {
                  const end = event.currentTarget.value.length;
                  event.currentTarget.setSelectionRange(end, end);
                }}
                onChange={(event) => setEditing({ ...editing, value: event.currentTarget.value })}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitEditing([event.shiftKey ? -1 : 1, 0]);
                  } else if (event.key === 'Tab') {
                    event.preventDefault();
                    commitEditing([0, event.shiftKey ? -1 : 1]);
                  } else if (event.key === 'Escape') {
                    setEditing(null);
                    focusGrid();
                  }
                }}
                onBlur={() => commitEditing()}
              />
            )}
          </div>

          <div className='ft-sheet-col-headers' style={{ width: totalWidth }}>
            <div className='ft-sheet-corner' />
            {Array.from({ length: lastCol - firstCol + 1 }, (_, i) => firstCol + i).map((c) => {
              const width = colStart[c + 1] - colStart[c];
              if (!width) {
                return null;
              }

              return (
                <div
                  key={c}
                  className={classNames('ft-sheet-header', c >= range.c1 && c <= range.c2 && 'ft-sheet-header-active')}
                  style={{ left: HEADER_WIDTH + colStart[c], width }}
                  onMouseDown={(event) => {
                    event.stopPropagation();
                    event.preventDefault();
                    if (event.shiftKey) {
                      setFocus({ r: rowCount - 1, c });
                    } else {
                      setAnchor({ r: 0, c });
                      setFocus({ r: rowCount - 1, c });
                    }

                    focusGrid();
                  }}
                >
                  {columnName(c)}
                  {canFormat && (
                    <div
                      className='ft-sheet-resize ft-sheet-resize-col'
                      title={t('documents.format.resize', {})}
                      onMouseDown={startResize('c', c, width)}
                      onDoubleClick={(event) => {
                        event.stopPropagation();
                        autoFit(c);
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
          <div className='ft-sheet-row-headers' style={{ height: totalHeight - HEADER_HEIGHT }}>
            {Array.from({ length: lastRow - firstRow + 1 }, (_, i) => firstRow + i).map((r) => {
              const height = rowStart[r + 1] - rowStart[r];
              if (!height) {
                return null;
              }

              return (
                <div
                  key={r}
                  className={classNames('ft-sheet-header', r >= range.r1 && r <= range.r2 && 'ft-sheet-header-active')}
                  style={{ top: rowStart[r], height }}
                  onMouseDown={(event) => {
                    event.stopPropagation();
                    event.preventDefault();
                    if (event.shiftKey) {
                      setFocus({ r, c: colCount - 1 });
                    } else {
                      setAnchor({ r, c: 0 });
                      setFocus({ r, c: colCount - 1 });
                    }

                    focusGrid();
                  }}
                >
                  {r + 1}
                  {canFormat && (
                    <div
                      className='ft-sheet-resize ft-sheet-resize-row'
                      title={t('documents.format.resize', {})}
                      onMouseDown={startResize('r', r, height)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className='ft-sheet-footer'>
        <div className='ft-sheet-tabs'>
          {book.sheets.map((entry, index) => (
            <button
              key={entry.name}
              type='button'
              className={classNames(
                'ft-sheet-tab',
                index === sheetIndex && 'ft-sheet-tab-active',
                entry.hidden && 'ft-sheet-tab-hidden',
              )}
              title={entry.hidden ? t('documents.sheet.hiddenSheet', {}) : undefined}
              onClick={() => changeSheet(index)}
            >
              {entry.name}
            </button>
          ))}
        </div>
        <div className='ft-sheet-status'>
          {statusText?.map((part) => (
            <span key={part}>{part}</span>
          ))}
          {changeCount > 0 && <span className='ft-sheet-unsaved'>{tItem('documentsChange', changeCount)}</span>}
        </div>
      </div>
    </div>
  );
}
