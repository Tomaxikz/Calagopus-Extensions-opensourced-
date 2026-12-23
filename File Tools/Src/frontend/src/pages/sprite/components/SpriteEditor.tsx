import {
  faArrowRotateLeft,
  faArrowRotateRight,
  faArrowsLeftRight,
  faArrowsUpDown,
  faArrowsUpDownLeftRight,
  faBorderAll,
  faBorderNone,
  faChevronDown,
  faCircle,
  faCrop,
  faDownload,
  faEllipsisVertical,
  faEraser,
  faExpand,
  faEyeDropper,
  faFileExport,
  faFillDrip,
  faFloppyDisk,
  faHand,
  faImage,
  faKeyboard,
  faMagnifyingGlass,
  faMinus,
  faPencil,
  faPlus,
  faRotateLeft,
  faRotateRight,
  faSlash,
  faSquare,
  faTableCells,
  faTableCellsLarge,
  faUpRightAndDownLeftFromCenter,
  faWandMagicSparkles,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Slider } from '@mantine/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import saveFileContent from '@/api/server/files/saveFileContent.ts';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import NumberInput from '@/elements/input/NumberInput.tsx';
import Menu from '@/elements/overlays/Menu.tsx';
import Popover from '@/elements/overlays/Popover.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import { ARROWS, usesArrowKeys } from '../../../shared/lib/keyboard.ts';
import { useExtTranslations } from '../../../translations.ts';
import { type ImageFileProps, useImageFiles } from '../../image/hooks/useImageFiles.ts';
import {
  canRedo,
  canUndo,
  createHistory,
  type History,
  pushHistory,
  redoHistory,
  undoHistory,
} from '../../image/lib/editorState.ts';
import { fileExtensionOf, stripExtension } from '../../image/lib/imageFormats.ts';
import {
  brushOffsets,
  cellAt,
  clearMasked,
  dropPixels,
  fillMask,
  flipPixels,
  invertMask,
  liftPixels,
  combineMasks,
  type Mask,
  type SelectionMode,
  maskBounds,
  opaqueMask,
  type Point,
  paintTiles,
  type Rect,
  rectMask,
  shiftMask,
} from '../lib/draw.ts';
import {
  compositeFrame,
  createLayer,
  DEFAULT_DURATION,
  emptyPixels,
  emptyTilemap,
  playOrder,
  renderTilemap,
  type Sprite,
  type SpriteLayer,
  spriteResources,
  type Tag,
  TILE_ID_MASK,
  type TilemapCel,
} from '../lib/model.ts';
import {
  addImageLayer,
  addTile,
  addTilemapLayer,
  canTransformSprite,
  convertToTilemap,
  duplicateLayer,
  flipSprite,
  insertFrame,
  insertLayer,
  mergeDown,
  moveFrame,
  moveLayer,
  removeFrame,
  removeLayer,
  resizeCanvas,
  reverseFrames,
  rotateSprite,
  scaleSprite,
  setCel,
  setDuration,
  setImage,
  setPalette,
  setTags,
  setTileset,
  soloLayer,
  unlinkCel,
  updateLayer,
} from '../lib/ops.ts';
import { copyPixels, PIXELS_TYPE, pastePixels, pixelClipOnlyHere } from '../lib/pixelClipboard.ts';
import {
  DEFAULT_PALETTE,
  decodeImage,
  encodeSprite,
  paletteFor,
  type SpriteFormat,
  saveFormatFor,
} from '../lib/spriteIO.ts';
import {
  applyStroke,
  DEFAULT_SPRITE_OPTIONS,
  KEY_TO_SPRITE_TOOL,
  PAINT_TOOLS,
  SPRITE_TOOL_GROUPS,
  SPRITE_TOOL_KEYS,
  type SpriteOptions,
  type SpriteTool,
} from '../lib/tools.ts';
import SpriteCanvas, { type Scene, type SpriteCanvasHandle } from './SpriteCanvas.tsx';
import {
  CanvasSizeModal,
  type SaveAsResult,
  ScaleModal,
  SpriteSaveAsModal,
  SpriteShortcutsModal,
  TilemapModal,
} from './SpriteModals.tsx';
import SpritePanel, { type TileMode } from './SpritePanel.tsx';
import Timeline from './Timeline.tsx';

export interface SpriteEditorProps extends ImageFileProps {
  initial: Sprite;
  mcmeta: Record<string, unknown> | null;
  active: boolean;
  onSwitchToPhoto?: () => void;
  isNew?: boolean;
}

const TOOL_ICONS: Record<SpriteTool, IconDefinition> = {
  pencil: faPencil,
  eraser: faEraser,
  fill: faFillDrip,
  line: faSlash,
  rect: faSquare,
  ellipse: faCircle,
  picker: faEyeDropper,
  select: faBorderNone,
  wand: faWandMagicSparkles,
  move: faArrowsUpDownLeftRight,
  hand: faHand,
};

const HISTORY_BUDGET = { bytes: 256 * 1024 * 1024, weigh: spriteResources };

const NO_TYPING = new Set(['radio', 'checkbox', 'range', 'button', 'color']);

const isTyping = (target: EventTarget | null) => {
  const element = target as HTMLElement | null;
  if (!element) {
    return false;
  }

  return (
    (element instanceof HTMLInputElement && !NO_TYPING.has(element.type)) ||
    element.tagName === 'TEXTAREA' ||
    element.tagName === 'SELECT' ||
    element.isContentEditable
  );
};

type Stroke =
  | {
      kind: 'paint';
      tool: SpriteTool;
      layer: number;
      frame: number;
      target: 'pixels' | 'tiles' | 'tilepixels';
      base: Uint32Array;
      cel: TilemapCel | null;
      positions: Point[];
      value: number;
      commit: (() => Sprite) | null;
    }
  | { kind: 'select'; start: Point; previous: Mask | null; mode: SelectionMode }
  | { kind: 'move'; start: Point; startDx: number; startDy: number; moved: boolean }
  | { kind: 'pick'; button: number };

interface Floating {
  layerId: string;
  frame: number;
  base: Uint32Array;
  pixels: Uint32Array;
  mask: Mask;
  dx: number;
  dy: number;
  selected: boolean;
}

const wrap = (value: number, size: number) => ((value % size) + size) % size;

const DEFAULT_EXPORT = { scale: 1, layout: 'horizontal', json: false } as const;

export default function SpriteEditor(props: SpriteEditorProps) {
  const { initial, mcmeta, fileName, path, readOnly, active, onSwitchToPhoto, isNew } = props;
  const { t } = useExtTranslations();
  const { addToast } = useToast();

  const [hist, setHist] = useState<History<Sprite>>(() => createHistory(initial));
  const [frame, setFrameState] = useState(0);
  const [layerId, setLayerId] = useState(() => {
    const drawable = [...initial.layers].reverse().find((layer) => layer.kind !== 'group');
    return drawable?.id ?? initial.layers[0].id;
  });
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const [tool, setToolState] = useState<SpriteTool>('pencil');
  const [options, setOptions] = useState<SpriteOptions>(DEFAULT_SPRITE_OPTIONS);
  const [primary, setPrimary] = useState(() => initial.palette[0] ?? DEFAULT_PALETTE[0]);
  const [secondary, setSecondary] = useState(0);
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [tile, setTile] = useState(1);
  const [tileMode, setTileMode] = useState<TileMode>('tiles');
  const [selection, setSelectionState] = useState<Mask | null>(null);
  const [pixelGrid, setPixelGrid] = useState(true);
  const [showGrid, setShowGrid] = useState(false);
  const [tiled, setTiled] = useState(false);
  const [onion, setOnion] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [loopTag, setLoopTag] = useState(-1);
  const [zoom, setZoom] = useState(1);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [scaleOpen, setScaleOpen] = useState(false);
  const [saveAsFormat, setSaveAsFormat] = useState<SpriteFormat>('aseprite');
  const [helpOpen, setHelpOpen] = useState(false);
  const [tilemapModal, setTilemapModal] = useState<'new' | 'convert' | null>(null);

  const sprite = hist.present;
  const files = useImageFiles(props, sprite, isNew);
  const { busy, dirty, saveAsOpen, setSaveAsOpen } = files;

  const layerIndex = Math.max(
    0,
    sprite.layers.findIndex((layer) => layer.id === layerId),
  );
  const layer: SpriteLayer | undefined = sprite.layers[layerIndex];
  const tileset = layer?.kind === 'tilemap' ? (sprite.tilesets[layer.tileset] ?? null) : null;
  const extension = fileExtensionOf(fileName);
  const saveFormat = saveFormatFor(extension, !!mcmeta);
  const canSave = files.canSave && saveFormat !== null;
  const serverIcon = fileName.toLowerCase() === 'server-icon.png' && (sprite.width !== 64 || sprite.height !== 64);
  const looksLikeTexture = !!mcmeta || /\/textures\//.test(path);

  const docRef = useRef(sprite);
  docRef.current = sprite;
  const frameRef = useRef(frame);
  frameRef.current = Math.min(frame, sprite.frames.length - 1);
  const layerRef = useRef(layerIndex);
  layerRef.current = layerIndex;
  const selectionRef = useRef<Mask | null>(selection);
  const overrideRef = useRef<Scene['override']>(null);
  const cursorRef = useRef<Scene['cursor']>(null);
  const strokeRef = useRef<Stroke | null>(null);
  const floatingRef = useRef<Floating | null>(null);
  const nudged = useRef<Sprite | null>(null);
  const canvasRef = useRef<SpriteCanvasHandle>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const hoverRef = useRef(false);
  const spaceRef = useRef(false);
  const statusRef = useRef<HTMLSpanElement>(null);
  const playPos = useRef(0);
  const live = useRef({
    tool,
    options,
    primary,
    secondary,
    tile,
    tileMode,
    tiled,
    active,
    modal: false,
    readOnly: !!readOnly,
  });
  live.current = {
    tool,
    options,
    primary,
    secondary,
    tile,
    tileMode,
    tiled,
    active,
    modal: canvasOpen || scaleOpen || saveAsOpen || helpOpen || tilemapModal !== null,
    readOnly: !!readOnly,
  };

  const currentFrame = Math.min(frame, sprite.frames.length - 1);

  const setSelection = useCallback((mask: Mask | null) => {
    selectionRef.current = mask;
    setSelectionState(mask);
  }, []);

  const dropFloating = useCallback(() => {
    floatingRef.current = null;
  }, []);

  const commitDoc = useCallback((next: Sprite, keepFloating = false) => {
    if (!keepFloating) {
      floatingRef.current = null;
    }
    docRef.current = next;
    setHist((current) => pushHistory(current, next, undefined, HISTORY_BUDGET));
  }, []);

  const commit = useCallback((change: (current: Sprite) => Sprite) => commitDoc(change(docRef.current)), [commitDoc]);

  const setFrame = useCallback(
    (next: number) => {
      dropFloating();
      setFrameState(Math.max(0, Math.min(docRef.current.frames.length - 1, next)));
    },
    [dropFloating],
  );

  const selectLayer = useCallback(
    (index: number) => {
      const target = docRef.current.layers[index];
      if (!target) {
        return;
      }

      dropFloating();
      setLayerId(target.id);
    },
    [dropFloating],
  );

  const setTool = useCallback((next: SpriteTool) => {
    setToolState(next);
  }, []);

  const undo = useCallback(() => {
    dropFloating();
    setPlaying(false);
    setHist(undoHistory);
  }, [dropFloating]);

  const redo = useCallback(() => {
    dropFloating();
    setPlaying(false);
    setHist(redoHistory);
  }, [dropFloating]);

  useEffect(() => {
    if (frame >= sprite.frames.length) {
      setFrameState(sprite.frames.length - 1);
    }
    if (!sprite.layers.some((item) => item.id === layerId)) {
      const fallback = [...sprite.layers].reverse().find((item) => item.kind !== 'group') ?? sprite.layers[0];
      if (fallback) {
        setLayerId(fallback.id);
      }
    }
    if (selectionRef.current && selectionRef.current.length !== sprite.width * sprite.height) {
      setSelection(null);
    }
  }, [sprite, frame, layerId, setSelection]);

  const gridRect = useCallback((): Rect | null => {
    const current = docRef.current;
    const active = current.layers[layerRef.current];
    if (active?.kind === 'tilemap') {
      const set = current.tilesets[active.tileset];
      const cel = active.cels[frameRef.current];
      if (set) {
        return {
          x: cel?.kind === 'tilemap' ? cel.x : 0,
          y: cel?.kind === 'tilemap' ? cel.y : 0,
          width: set.tileWidth,
          height: set.tileHeight,
        };
      }
    }

    return showGrid ? current.grid : null;
  }, [showGrid]);

  const getScene = useCallback(
    (): Scene => ({
      sprite: docRef.current,
      frame: frameRef.current,
      override: overrideRef.current,
      selection: selectionRef.current,
      onion: onion && !playing ? { before: 1, after: 1 } : null,
      tiled,
      pixelGrid,
      grid: gridRect(),
      cursor: playing ? null : cursorRef.current,
    }),
    [onion, playing, tiled, pixelGrid, gridRect],
  );

  useEffect(() => {
    canvasRef.current?.redraw();
  });

  const paintTarget = useCallback(
    (button: number): Omit<Extract<Stroke, { kind: 'paint' }>, 'positions' | 'commit' | 'tool'> | null => {
      const current = docRef.current;
      const index = layerRef.current;
      const target = current.layers[index];
      const at = frameRef.current;
      if (!target || target.kind === 'group') {
        addToast(t('sprite.messages.pickLayer', {}), 'warning');
        return null;
      }
      if (target.locked) {
        addToast(t('sprite.messages.locked', { name: target.name }), 'warning');
        return null;
      }
      if (!target.visible) {
        addToast(t('sprite.messages.hidden', { name: target.name }), 'warning');
        return null;
      }

      const { primary: first, secondary: second, tile: placing, tileMode: mode } = live.current;
      const color = button === 2 ? second : first;
      if (target.kind === 'image') {
        const cel = target.cels[at];
        const base = cel?.kind === 'image' ? cel.pixels : emptyPixels(current.width, current.height);
        return { kind: 'paint', layer: index, frame: at, target: 'pixels', base, cel: null, value: color };
      }

      const set = current.tilesets[target.tileset];
      if (!set) {
        return null;
      }

      const existing = target.cels[at];
      const cel = existing?.kind === 'tilemap' ? existing : emptyTilemap(current.width, current.height, set);
      if (mode === 'tiles') {
        return {
          kind: 'paint',
          layer: index,
          frame: at,
          target: 'tiles',
          base: cel.tiles,
          cel,
          value: button === 2 ? 0 : placing,
        };
      }

      return {
        kind: 'paint',
        layer: index,
        frame: at,
        target: 'tilepixels',
        base: renderTilemap(cel, set, current.width, current.height),
        cel,
        value: color,
      };
    },
    [addToast, t],
  );

  const runPaint = useCallback((stroke: Extract<Stroke, { kind: 'paint' }>, constrained: boolean) => {
    const current = docRef.current;
    const { options: opts } = live.current;
    const set = stroke.cel ? current.tilesets[current.layers[stroke.layer].tileset] : null;
    const tiles = stroke.target === 'tiles' && stroke.cel && set;
    const result = applyStroke({
      tool: stroke.tool,
      base: stroke.base,
      width: tiles ? stroke.cel!.cols : current.width,
      height: tiles ? stroke.cel!.rows : current.height,
      positions: stroke.positions,
      value: stroke.value,
      options: opts,
      brushSize: tiles ? 1 : opts.brushSize,
      mask: tiles ? null : selectionRef.current,
      constrained,
    });
    if (stroke.target === 'pixels') {
      overrideRef.current = { layer: stroke.layer, pixels: result };
      stroke.commit = () => setImage(docRef.current, stroke.layer, stroke.frame, result);
    } else if (stroke.target === 'tiles' && stroke.cel && set) {
      const cel = { ...stroke.cel, tiles: result };
      overrideRef.current = { layer: stroke.layer, pixels: renderTilemap(cel, set, current.width, current.height) };
      stroke.commit = () => setCel(docRef.current, stroke.layer, stroke.frame, cel);
    } else if (stroke.cel && set) {
      const painted = paintTiles(stroke.cel, set, stroke.base, result, current.width);
      overrideRef.current = {
        layer: stroke.layer,
        pixels: renderTilemap(painted.cel, painted.tileset, current.width, current.height),
      };
      const tilesetIndex = current.layers[stroke.layer].tileset;
      stroke.commit = () =>
        setTileset(setCel(docRef.current, stroke.layer, stroke.frame, painted.cel), tilesetIndex, painted.tileset);
    }

    canvasRef.current?.redraw();
  }, []);

  const strokePoint = useCallback((stroke: Extract<Stroke, { kind: 'paint' }>, x: number, y: number): Point => {
    if (stroke.target !== 'tiles' || !stroke.cel) {
      return [x, y];
    }

    const set = docRef.current.tilesets[docRef.current.layers[stroke.layer].tileset];
    if (!set) {
      return [x, y];
    }

    return [Math.floor((x - stroke.cel.x) / set.tileWidth), Math.floor((y - stroke.cel.y) / set.tileHeight)];
  }, []);

  const pick = useCallback((x: number, y: number, button: number) => {
    const current = docRef.current;
    if (x < 0 || y < 0 || x >= current.width || y >= current.height) {
      return;
    }

    const active = current.layers[layerRef.current];
    if (active?.kind === 'tilemap' && live.current.tileMode === 'tiles') {
      const cel = active.cels[frameRef.current];
      const set = current.tilesets[active.tileset];
      if (cel?.kind === 'tilemap' && set) {
        const cell = cellAt(cel, set, x, y);
        if (cell) {
          setTile(cel.tiles[cell[1] * cel.cols + cell[0]] || 0);
        }
      }

      return;
    }

    const pixel = compositeFrame(current, frameRef.current)[y * current.width + x];
    if (button === 2) {
      setSecondary(pixel);
    } else {
      setPrimary(pixel);
    }
  }, []);

  const liftFloating = useCallback((): Floating | null => {
    const current = docRef.current;
    const active = current.layers[layerRef.current];
    if (!active || active.kind !== 'image') {
      addToast(t('sprite.messages.moveImageOnly', {}), 'warning');
      return null;
    }
    if (active.locked) {
      addToast(t('sprite.messages.locked', { name: active.name }), 'warning');
      return null;
    }

    const existing = floatingRef.current;
    if (existing && existing.layerId === active.id && existing.frame === frameRef.current) {
      return existing;
    }

    const cel = active.cels[frameRef.current];
    const pixels = cel?.kind === 'image' ? cel.pixels : emptyPixels(current.width, current.height);
    const mask = selectionRef.current ?? opaqueMask(pixels);
    if (!mask.some((value) => value)) {
      return null;
    }

    const floating: Floating = {
      layerId: active.id,
      frame: frameRef.current,
      base: clearMasked(pixels, mask),
      pixels: liftPixels(pixels, mask),
      mask,
      dx: 0,
      dy: 0,
      selected: !!selectionRef.current,
    };
    floatingRef.current = floating;

    return floating;
  }, [addToast, t]);

  const placeFloating = useCallback((floating: Floating) => {
    const current = docRef.current;
    const pixels = dropPixels(floating.base, floating.pixels, current.width, current.height, floating.dx, floating.dy);
    if (floating.selected) {
      selectionRef.current = shiftMask(floating.mask, current.width, current.height, floating.dx, floating.dy);
    }

    return pixels;
  }, []);

  const onDown = useCallback(
    (rawX: number, rawY: number, event: PointerEvent) => {
      const current = docRef.current;
      const state = live.current;
      setPlaying(false);
      const x = state.tiled ? wrap(rawX, current.width) : rawX;
      const y = state.tiled ? wrap(rawY, current.height) : rawY;
      const button = event.button;
      const chosen = event.altKey && PAINT_TOOLS.has(state.tool) ? 'picker' : state.tool;
      if (chosen === 'picker') {
        pick(x, y, button);
        strokeRef.current = { kind: 'pick', button };
        return;
      }
      if (chosen === 'select' || chosen === 'wand') {
        dropFloating();
        const mode = event.shiftKey ? 'add' : event.altKey ? 'subtract' : 'replace';
        if (chosen === 'select') {
          strokeRef.current = { kind: 'select', start: [x, y], previous: selectionRef.current, mode };
          return;
        }

        const active = current.layers[layerRef.current];
        const cel = active?.cels[frameRef.current];
        const pixels =
          active && cel
            ? cel.kind === 'image'
              ? cel.pixels
              : renderTilemap(cel, current.tilesets[active.tileset], current.width, current.height)
            : emptyPixels(current.width, current.height);
        const picked = fillMask(pixels, current.width, current.height, x, y, state.options.contiguous, null);
        const mask = combineMasks(selectionRef.current, picked, mode);
        setSelection(mask.some((value) => value) ? mask : null);
        return;
      }
      if (chosen === 'move') {
        const floating = liftFloating();
        if (!floating) {
          return;
        }

        strokeRef.current = { kind: 'move', start: [x, y], startDx: floating.dx, startDy: floating.dy, moved: false };
        return;
      }
      if (!PAINT_TOOLS.has(chosen)) {
        return;
      }

      const target = paintTarget(button);
      if (!target) {
        return;
      }

      dropFloating();
      const stroke: Extract<Stroke, { kind: 'paint' }> = { ...target, tool: chosen, positions: [], commit: null };
      stroke.positions.push(strokePoint(stroke, x, y));
      strokeRef.current = stroke;
      runPaint(stroke, event.shiftKey);
    },
    [pick, dropFloating, setSelection, liftFloating, paintTarget, strokePoint, runPaint],
  );

  const onMove = useCallback(
    (rawX: number, rawY: number, event: PointerEvent) => {
      const stroke = strokeRef.current;
      if (!stroke) {
        return;
      }

      const current = docRef.current;
      const x = live.current.tiled ? wrap(rawX, current.width) : rawX;
      const y = live.current.tiled ? wrap(rawY, current.height) : rawY;
      if (stroke.kind === 'pick') {
        pick(x, y, stroke.button);
      } else if (stroke.kind === 'select') {
        const [sx, sy] = stroke.start;
        const rect = {
          x: Math.min(sx, x),
          y: Math.min(sy, y),
          width: Math.abs(x - sx) + 1,
          height: Math.abs(y - sy) + 1,
        };
        const drawn = rectMask(current.width, current.height, rect);
        selectionRef.current = combineMasks(stroke.previous, drawn, stroke.mode);
        canvasRef.current?.redraw();
      } else if (stroke.kind === 'move') {
        const floating = floatingRef.current;
        if (!floating) {
          return;
        }

        floating.dx = stroke.startDx + rawX - stroke.start[0];
        floating.dy = stroke.startDy + rawY - stroke.start[1];
        stroke.moved = true;
        overrideRef.current = { layer: layerRef.current, pixels: placeFloating(floating) };
        canvasRef.current?.redraw();
      } else {
        const point = strokePoint(stroke, x, y);
        const last = stroke.positions[stroke.positions.length - 1];
        if (stroke.tool === 'fill') {
          return;
        }

        if (stroke.tool === 'pencil' || stroke.tool === 'eraser') {
          if (last && last[0] === point[0] && last[1] === point[1]) {
            return;
          }

          stroke.positions.push(point);
        } else {
          stroke.positions = [stroke.positions[0], point];
        }

        runPaint(stroke, event.shiftKey);
      }
    },
    [pick, placeFloating, strokePoint, runPaint],
  );

  const onUp = useCallback(() => {
    const stroke = strokeRef.current;
    strokeRef.current = null;
    if (!stroke) {
      return;
    }
    if (stroke.kind === 'select') {
      const [sx, sy] = stroke.start;
      const mask = selectionRef.current;
      const single = mask && maskBounds(mask, docRef.current.width);
      if (
        stroke.mode === 'replace' &&
        single &&
        single.width === 1 &&
        single.height === 1 &&
        mask?.[sy * docRef.current.width + sx]
      ) {
        setSelection(null);
      } else {
        setSelection(mask && mask.some((value) => value) ? mask : null);
      }
      return;
    }
    if (stroke.kind === 'move') {
      const floating = floatingRef.current;
      overrideRef.current = null;
      if (!floating || !stroke.moved) {
        canvasRef.current?.redraw();
        return;
      }

      const pixels = placeFloating(floating);
      commitDoc(setImage(docRef.current, layerRef.current, frameRef.current, pixels), floating.selected);
      if (floating.selected) {
        setSelection(selectionRef.current);
      }
      return;
    }

    if (stroke.kind === 'paint' && stroke.commit) {
      const next = stroke.commit();
      overrideRef.current = null;
      if (next !== docRef.current) {
        commitDoc(next);
      } else {
        canvasRef.current?.redraw();
      }
    }
  }, [commitDoc, placeFloating, setSelection]);

  const onHover = useCallback((point: Point | null) => {
    const current = docRef.current;
    if (!point) {
      cursorRef.current = null;
      if (statusRef.current) {
        statusRef.current.textContent = '';
      }
      canvasRef.current?.redraw();
      return;
    }

    const state = live.current;
    const x = state.tiled ? wrap(point[0], current.width) : point[0];
    const y = state.tiled ? wrap(point[1], current.height) : point[1];
    const inside = x >= 0 && y >= 0 && x < current.width && y < current.height;
    if (statusRef.current) {
      statusRef.current.textContent = inside ? `${x}, ${y}` : '';
    }
    const active = current.layers[layerRef.current];
    let cell: Rect | null = null;
    if (active?.kind === 'tilemap' && state.tileMode === 'tiles' && PAINT_TOOLS.has(state.tool)) {
      const cel = active.cels[frameRef.current];
      const set = current.tilesets[active.tileset];
      const map = cel?.kind === 'tilemap' ? cel : set ? emptyTilemap(current.width, current.height, set) : null;
      const at = map && set ? cellAt(map, set, x, y) : null;
      if (at && map && set) {
        cell = {
          x: map.x + at[0] * set.tileWidth,
          y: map.y + at[1] * set.tileHeight,
          width: set.tileWidth,
          height: set.tileHeight,
        };
      }
    }

    const brush = PAINT_TOOLS.has(state.tool) && state.tool !== 'fill';
    cursorRef.current =
      inside || brush
        ? { x, y, offsets: brush ? brushOffsets(state.options.brushSize, state.options.roundBrush) : null, cell }
        : null;
    canvasRef.current?.redraw();
  }, []);

  const deselect = useCallback(() => {
    dropFloating();
    setSelection(null);
  }, [dropFloating, setSelection]);

  const selectAll = useCallback(() => {
    const current = docRef.current;
    dropFloating();
    setSelection(new Uint8Array(current.width * current.height).fill(1));
  }, [dropFloating, setSelection]);

  const invertSelection = useCallback(() => {
    const mask = selectionRef.current;
    const current = docRef.current;
    dropFloating();
    const next = mask ? invertMask(mask) : new Uint8Array(current.width * current.height).fill(1);
    setSelection(next.some((value) => value) ? next : null);
  }, [dropFloating, setSelection]);

  const layerPixels = useCallback(() => {
    const current = docRef.current;
    const active = current.layers[layerRef.current];
    const cel = active?.cels[frameRef.current];
    if (!active || !cel) {
      return emptyPixels(current.width, current.height);
    }

    return cel.kind === 'image'
      ? cel.pixels
      : renderTilemap(cel, current.tilesets[active.tileset], current.width, current.height);
  }, []);

  const clearArea = useCallback(() => {
    const current = docRef.current;
    const index = layerRef.current;
    const active = current.layers[index];
    if (!active || active.kind === 'group' || active.locked) {
      return;
    }

    const mask = selectionRef.current;
    const cel = active.cels[frameRef.current];
    if (!cel) {
      return;
    }

    dropFloating();
    if (cel.kind === 'image') {
      commitDoc(
        mask
          ? setImage(current, index, frameRef.current, clearMasked(cel.pixels, mask))
          : setCel(current, index, frameRef.current, null),
      );
      return;
    }

    const set = current.tilesets[active.tileset];
    if (!set) {
      return;
    }

    const tiles = cel.tiles.slice();
    for (let row = 0; row < cel.rows; row++) {
      for (let col = 0; col < cel.cols; col++) {
        if (!mask) {
          tiles[row * cel.cols + col] = 0;
          continue;
        }

        const area = rectMask(current.width, current.height, {
          x: cel.x + col * set.tileWidth,
          y: cel.y + row * set.tileHeight,
          width: set.tileWidth,
          height: set.tileHeight,
        });
        if (area.some((value, i) => value && mask[i])) {
          tiles[row * cel.cols + col] = 0;
        }
      }
    }

    commitDoc(setCel(current, index, frameRef.current, { ...cel, tiles }));
  }, [commitDoc, dropFloating]);

  const copySelection = useCallback(
    (cut: boolean, onSystem: boolean) => {
      const current = docRef.current;
      const pixels = layerPixels();
      const mask = selectionRef.current ?? opaqueMask(pixels);
      const bounds = maskBounds(mask, current.width);
      if (!bounds) {
        return null;
      }

      const token = copyPixels(liftPixels(pixels, mask), current.width, bounds, onSystem);
      if (cut) {
        clearArea();
      }

      return token;
    },
    [layerPixels, clearArea],
  );

  const placePasted = useCallback(
    (pixels: Uint32Array) => {
      const current = docRef.current;
      const index = layerRef.current;
      const active = current.layers[index];
      if (!active || active.kind !== 'image' || active.locked) {
        addToast(t('sprite.messages.pasteImageOnly', {}), 'warning');
        return;
      }

      const cel = active.cels[frameRef.current];
      const base = cel?.kind === 'image' ? cel.pixels : emptyPixels(current.width, current.height);
      const mask = opaqueMask(pixels);
      if (!mask.some((value) => value)) {
        return;
      }

      const floating: Floating = {
        layerId: active.id,
        frame: frameRef.current,
        base,
        pixels,
        mask,
        dx: 0,
        dy: 0,
        selected: true,
      };
      commitDoc(
        setImage(current, index, frameRef.current, dropPixels(base, pixels, current.width, current.height, 0, 0)),
        true,
      );
      floatingRef.current = floating;
      setSelection(mask);
      setToolState('move');
    },
    [addToast, t, commitDoc, setSelection],
  );

  const pasteCopied = useCallback(
    (token: string | null) => {
      const current = docRef.current;
      const pixels = pastePixels(token, current.width, current.height);
      if (!pixels) {
        return false;
      }

      placePasted(pixels);

      return true;
    },
    [placePasted],
  );

  const pasteImage = useCallback(
    async (blob: Blob) => {
      try {
        const current = docRef.current;
        const image = await decodeImage(blob);
        const pixels = emptyPixels(current.width, current.height);
        for (let y = 0; y < Math.min(image.height, current.height); y++) {
          pixels.set(
            image.pixels.subarray(y * image.width, y * image.width + Math.min(image.width, current.width)),
            y * current.width,
          );
        }

        placePasted(pixels);
      } catch {
        addToast(t('sprite.messages.pasteFailed', {}), 'error');
      }
    },
    [placePasted, addToast, t],
  );

  const nudge = useCallback(
    (dx: number, dy: number) => {
      const floating = liftFloating();
      if (!floating) {
        return;
      }

      floating.dx += dx;
      floating.dy += dy;
      const current = docRef.current;
      const next = setImage(current, layerRef.current, frameRef.current, placeFloating(floating));
      const merge = nudged.current === current;
      nudged.current = next;
      docRef.current = next;
      if (!floating.selected) {
        floatingRef.current = null;
      }
      setHist((history) =>
        merge && history.present === current
          ? { ...history, present: next }
          : pushHistory(history, next, undefined, HISTORY_BUDGET),
      );
      if (floating.selected) {
        setSelection(selectionRef.current);
      }
    },
    [liftFloating, placeFloating, setSelection],
  );

  const flipArea = useCallback(
    (horizontal: boolean) => {
      const current = docRef.current;
      const index = layerRef.current;
      const active = current.layers[index];
      const cel = active?.cels[frameRef.current];
      if (!active || active.kind !== 'image' || active.locked || cel?.kind !== 'image') {
        return;
      }

      const mask = selectionRef.current;
      const box = mask ? maskBounds(mask, current.width) : null;
      dropFloating();
      commitDoc(
        setImage(
          current,
          index,
          frameRef.current,
          flipPixels(cel.pixels, current.width, current.height, horizontal, box),
        ),
      );
      if (mask && box) {
        const flipped = new Uint8Array(mask.length);
        for (let y = box.y; y < box.y + box.height; y++) {
          for (let x = box.x; x < box.x + box.width; x++) {
            const fx = horizontal ? box.x + box.width - 1 - (x - box.x) : x;
            const fy = horizontal ? y : box.y + box.height - 1 - (y - box.y);
            flipped[y * current.width + x] = mask[fy * current.width + fx];
          }
        }

        setSelection(flipped);
      }
    },
    [commitDoc, dropFloating, setSelection],
  );

  const addFrame = useCallback(
    (copy: boolean) => {
      commit((current) => insertFrame(current, frameRef.current, copy));
      setFrameState(frameRef.current + 1);
      setRange([frameRef.current + 1, frameRef.current + 1]);
    },
    [commit],
  );

  const deleteFrame = useCallback(() => {
    const current = docRef.current;
    if (current.frames.length < 2) {
      return;
    }

    const [from, to] = [Math.min(...range), Math.max(...range)];
    const many = from !== to && frameRef.current >= from && frameRef.current <= to;
    let next = current;
    for (
      let index = many ? to : frameRef.current;
      index >= (many ? from : frameRef.current) && next.frames.length > 1;
      index--
    ) {
      next = removeFrame(next, index);
    }

    commitDoc(next);
    const after = Math.min(many ? from : frameRef.current, next.frames.length - 1);
    setFrameState(after);
    setRange([after, after]);
  }, [commitDoc, range]);

  const shiftFrame = useCallback(
    (direction: 1 | -1) => {
      const to = frameRef.current + direction;
      if (to < 0 || to >= docRef.current.frames.length) {
        return;
      }

      commit((current) => moveFrame(current, frameRef.current, to));
      setFrameState(to);
      setRange([to, to]);
    },
    [commit],
  );

  const setFrameDuration = useCallback(
    (ms: number) => {
      const [from, to] = [Math.min(...range), Math.max(...range)];
      const frames =
        from !== to && frameRef.current >= from && frameRef.current <= to
          ? Array.from({ length: to - from + 1 }, (_, i) => from + i)
          : [frameRef.current];
      commit((current) => setDuration(current, frames, ms));
    },
    [commit, range],
  );

  const toggleLink = useCallback(() => {
    const current = docRef.current;
    const index = layerRef.current;
    const at = frameRef.current;
    const active = current.layers[index];
    if (!active || active.kind === 'group' || at === 0) {
      return;
    }

    const cel = active.cels[at];
    const previousCel = active.cels[at - 1];
    if (cel && cel === previousCel) {
      commitDoc(unlinkCel(current, index, at));
    } else {
      const cels = active.cels.slice();
      cels[at] = previousCel;
      commitDoc(updateLayer(current, index, { cels }));
    }
  }, [commitDoc]);

  const reverseRange = useCallback(() => {
    const [from, to] = [Math.min(...range), Math.max(...range)];
    if (from === to || frameRef.current < from || frameRef.current > to) {
      return;
    }

    commit((current) => reverseFrames(current, from, to));
    setFrameState(from + to - frameRef.current);
  }, [commit, range]);

  const durationForAll = useCallback(() => {
    commit((current) =>
      setDuration(
        current,
        current.frames.map((_, index) => index),
        current.frames[frameRef.current]?.duration ?? DEFAULT_DURATION,
      ),
    );
  }, [commit]);

  const clearCel = useCallback(() => {
    const current = docRef.current;
    const active = current.layers[layerRef.current];
    if (!active || active.kind === 'group' || active.locked || !active.cels[frameRef.current]) {
      return;
    }

    dropFloating();
    commitDoc(setCel(current, layerRef.current, frameRef.current, null));
  }, [commitDoc, dropFloating]);

  const selectDrawn = useCallback(() => {
    dropFloating();
    const mask = opaqueMask(layerPixels());
    setSelection(mask.some((value) => value) ? mask : null);
  }, [dropFloating, layerPixels, setSelection]);

  const addTag = useCallback(() => {
    const [from, to] = [Math.min(...range), Math.max(...range)];
    const ranged = frameRef.current >= from && frameRef.current <= to;
    const tag: Tag = {
      name: t('sprite.tags.newName', { number: docRef.current.tags.length + 1 }),
      from: ranged ? from : frameRef.current,
      to: ranged ? to : frameRef.current,
      direction: 'forward',
      repeat: 0,
      color: '#5b6ee1',
    };
    commit((current) => setTags(current, [...current.tags, tag]));
  }, [commit, range, t]);

  const changeTag = useCallback(
    (index: number, tag: Tag | null) => {
      commit((current) =>
        setTags(
          current,
          tag ? current.tags.map((item, i) => (i === index ? tag : item)) : current.tags.filter((_, i) => i !== index),
        ),
      );
      if (!tag) {
        setLoopTag((value) => (value === index ? -1 : value > index ? value - 1 : value));
      }
    },
    [commit],
  );

  const layerName = useCallback(() => t('sprite.layers.newName', { number: docRef.current.layers.length + 1 }), [t]);

  const addLayer = useCallback(() => {
    const before = docRef.current;
    const next = addImageLayer(before, layerName(), layerRef.current);
    commitDoc(next);
    const added = next.layers.find((item) => !before.layers.some((old) => old.id === item.id));
    if (added) {
      setLayerId(added.id);
    }
  }, [commitDoc, layerName]);

  const addGroup = useCallback(() => {
    const group = createLayer(
      t('sprite.layers.groupName', { number: docRef.current.layers.length + 1 }),
      docRef.current.frames.length,
      {
        kind: 'group',
      },
    );
    const next = insertLayer(docRef.current, group, layerRef.current);
    commitDoc(next);
  }, [commitDoc, t]);

  const applyTilemap = useCallback(
    (width: number, height: number) => {
      const before = docRef.current;
      if (tilemapModal === 'convert') {
        commitDoc(convertToTilemap(before, layerRef.current, width, height));
        setTileMode('tiles');
      } else {
        const next = addTilemapLayer(
          before,
          t('sprite.layers.tilemapName', { number: before.layers.length + 1 }),
          layerRef.current,
          width,
          height,
        );
        commitDoc(next);
        const added = next.layers.find((item) => !before.layers.some((old) => old.id === item.id));
        if (added) {
          setLayerId(added.id);
        }
        setTile(0);
        setTileMode('pixels');
      }

      setTilemapModal(null);
    },
    [commitDoc, t, tilemapModal],
  );

  const changeLayer = useCallback(
    (index: number, patch: Partial<SpriteLayer>) => commit((current) => updateLayer(current, index, patch)),
    [commit],
  );

  useEffect(() => {
    if (!playing) {
      return;
    }

    const order = playOrder(docRef.current, docRef.current.tags[loopTag] ?? null);
    if (!order.length) {
      return;
    }

    if (order[playPos.current] !== frameRef.current) {
      playPos.current = Math.max(0, order.indexOf(frameRef.current));
    }
    const timer = setTimeout(() => {
      playPos.current = (playPos.current + 1) % order.length;
      setFrameState(order[playPos.current]);
    }, docRef.current.frames[frameRef.current]?.duration ?? 100);

    return () => clearTimeout(timer);
  }, [playing, frame, loopTag]);

  const togglePlay = useCallback(() => {
    dropFloating();
    setPlaying((value) => {
      if (!value) {
        const order = playOrder(docRef.current, docRef.current.tags[loopTag] ?? null);
        playPos.current = Math.max(0, order.indexOf(frameRef.current));
        if (!order.includes(frameRef.current)) {
          setFrameState(order[0] ?? 0);
        }
      }

      return !value;
    });
  }, [dropFloating, loopTag]);

  const step = useCallback(
    (to: 'first' | 'prev' | 'next' | 'last') => {
      setPlaying(false);
      const count = docRef.current.frames.length;
      const next =
        to === 'first' ? 0 : to === 'last' ? count - 1 : (frameRef.current + (to === 'next' ? 1 : -1) + count) % count;
      setFrame(next);
      setRange([next, next]);
    },
    [setFrame],
  );

  const pickCell = useCallback(
    (index: number | null, frameIndex: number | null, extend: boolean) => {
      setPlaying(false);
      if (index !== null) {
        selectLayer(index);
      }
      if (frameIndex !== null) {
        setFrame(frameIndex);
        setRange((current) => (extend ? [current[0], frameIndex] : [frameIndex, frameIndex]));
      }
    },
    [selectLayer, setFrame],
  );

  const pickForMenu = useCallback(
    (index: number | null, frameIndex: number | null) => {
      setPlaying(false);
      if (index !== null) {
        selectLayer(index);
      }
      if (frameIndex !== null) {
        setFrame(frameIndex);
        setRange((current) =>
          frameIndex >= Math.min(...current) && frameIndex <= Math.max(...current) ? current : [frameIndex, frameIndex],
        );
      }
    },
    [selectLayer, setFrame],
  );

  const pickRange = useCallback(
    (from: number, to: number) => {
      setPlaying(false);
      if (frameRef.current < from || frameRef.current > to) {
        setFrame(from);
      }
      setRange([from, to]);
    },
    [setFrame],
  );

  const playTag = useCallback(
    (index: number) => {
      const order = playOrder(docRef.current, docRef.current.tags[index] ?? null);
      dropFloating();
      setLoopTag(index);
      setFrameState(order[0] ?? 0);
      playPos.current = 0;
      setPlaying(true);
    },
    [dropFloating],
  );

  function openSaveAs(format: SpriteFormat) {
    setSaveAsFormat(format);
    setSaveAsOpen(true);
  }

  function save(saveAs?: SaveAsResult) {
    let format = saveAs?.format ?? saveFormat;
    if (!format || busy || (!saveAs && !canSave)) {
      return;
    }

    const snapshot = docRef.current;
    if (!saveAs && format === 'png' && snapshot.frames.length > 1) {
      if (!looksLikeTexture) {
        addToast(t('sprite.messages.framesNeedFormat', {}), 'warning');
        openSaveAs('aseprite');
        return;
      }

      format = 'texture';
    }

    const flattened =
      !saveAs && format !== 'aseprite' && snapshot.layers.filter((layer) => layer.kind !== 'group').length > 1;
    const { scale, layout, json } = saveAs ?? DEFAULT_EXPORT;

    return files.save({
      snapshot,
      saveAsName: saveAs?.name,
      message: t(flattened ? 'sprite.messages.savedFlat' : 'sprite.messages.saved', { name: saveAs?.name ?? fileName }),
      async write(serverUuid, target) {
        const name = target.split('/').pop() ?? target;
        const encoded = await encodeSprite(snapshot, format, {
          frame: frameRef.current,
          scale,
          layout,
          json,
          name,
          mcmeta,
        });
        await saveFileContent(serverUuid, target, encoded.blob);
        if (encoded.companion) {
          const { suffix, text } = encoded.companion;
          const companionPath = suffix === '.mcmeta' ? `${target}.mcmeta` : `${stripExtension(target)}${suffix}`;
          await saveFileContent(serverUuid, companionPath, text);
        }

        return encoded.blob;
      },
    });
  }

  function download() {
    const snapshot = docRef.current;
    let format = saveFormat ?? 'png';
    if (format === 'png' && snapshot.frames.length > 1) {
      format = looksLikeTexture ? 'texture' : 'gif';
    }

    let ext = 'png';
    if (format === 'aseprite') {
      ext = extension || 'aseprite';
    } else if (format === 'gif') {
      ext = 'gif';
    }

    const name = `${stripExtension(fileName || 'sprite')}.${ext}`;

    return files.download(name, async () => {
      const encoded = await encodeSprite(snapshot, format, {
        ...DEFAULT_EXPORT,
        frame: frameRef.current,
        name: fileName,
        mcmeta,
      });

      return encoded.blob;
    });
  }

  const keyActions = {
    undo,
    redo,
    save,
    setTool,
    togglePlay,
    step,
    addFrame,
    deselect,
    selectAll,
    clearArea,
    nudge,
    copySelection,
    pasteCopied,
    pasteImage,
    selectLayer,
  };
  const actions = useRef(keyActions);
  actions.current = keyActions;

  useEffect(() => {
    const seen = { copy: false, paste: false };
    const forEditor = (event: Event) => {
      const state = live.current;
      const root = rootRef.current;
      if (!state.active || state.modal || !root) {
        return false;
      }
      if (!hoverRef.current && !root.contains(document.activeElement)) {
        return false;
      }

      return !isTyping(event.target);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (!forEditor(event)) {
        return;
      }

      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;
      const run = actions.current;
      if (mod) {
        if (key === 'z') {
          event.preventDefault();
          if (event.shiftKey) {
            run.redo();
          } else {
            run.undo();
          }
        } else if (key === 'y') {
          event.preventDefault();
          run.redo();
        } else if (key === 's') {
          event.preventDefault();
          void run.save();
        } else if (key === 'a') {
          event.preventDefault();
          run.selectAll();
        } else if (key === 'd') {
          event.preventDefault();
          run.deselect();
        } else if (key === '0') {
          event.preventDefault();
          canvasRef.current?.fit();
        } else if (key === 'c' || key === 'x') {
          seen.copy = false;
          setTimeout(() => {
            if (!seen.copy) {
              run.copySelection(key === 'x', false);
            }
          });
        } else if (key === 'v') {
          seen.paste = false;
          setTimeout(() => {
            if (!seen.paste) {
              run.pasteCopied(null);
            }
          });
        }

        return;
      }
      if (event.altKey) {
        if (key === 'n') {
          event.preventDefault();
          run.addFrame(true);
        }

        return;
      }

      const arrow = ARROWS[event.key];
      if (arrow) {
        if (usesArrowKeys(event.target)) {
          return;
        }

        event.preventDefault();
        const state = live.current;
        const current = docRef.current;
        const active = current.layers[layerRef.current];
        if ((selectionRef.current || floatingRef.current) && active?.kind === 'image' && state.tool !== 'hand') {
          const amount = event.shiftKey ? 10 : 1;
          run.nudge(arrow[0] * amount, arrow[1] * amount);
        } else if (arrow[0]) {
          run.step(arrow[0] > 0 ? 'next' : 'prev');
        } else {
          let index = layerRef.current - arrow[1];
          while (current.layers[index]?.kind === 'group') index -= arrow[1];
          if (current.layers[index]) {
            run.selectLayer(index);
          }
        }

        return;
      }
      if (event.key === ' ') {
        event.preventDefault();
        spaceRef.current = true;
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        run.togglePlay();
        return;
      }
      if (event.key === 'Escape') {
        run.deselect();
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        run.clearArea();
        return;
      }
      if (event.key === ',' || event.key === '.') {
        run.step(event.key === '.' ? 'next' : 'prev');
        return;
      }
      if (event.key === '?') {
        setHelpOpen(true);
        return;
      }
      if (event.key === '+' || event.key === '=') {
        canvasRef.current?.zoomBy(1);
        return;
      }
      if (event.key === '-') {
        canvasRef.current?.zoomBy(-1);
        return;
      }
      if (event.key === '[' || event.key === ']') {
        setOptions((current) => ({
          ...current,
          brushSize: Math.min(32, Math.max(1, current.brushSize + (event.key === ']' ? 1 : -1))),
        }));
        return;
      }
      if (event.key === 'Tab') {
        const active = docRef.current.layers[layerRef.current];
        if (active?.kind === 'tilemap') {
          event.preventDefault();
          setTileMode((mode) => (mode === 'tiles' ? 'pixels' : 'tiles'));
        }

        return;
      }
      if (key === 'x') {
        setPrimary(live.current.secondary);
        setSecondary(live.current.primary);
        return;
      }

      const next = KEY_TO_SPRITE_TOOL[key];
      if (next && !event.shiftKey) {
        run.setTool(next);
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === ' ') {
        spaceRef.current = false;
      }
    };

    const onCopy = (event: ClipboardEvent, cut: boolean) => {
      seen.copy = true;
      if (!event.clipboardData || !forEditor(event)) {
        return;
      }

      const picked = window.getSelection();
      if (picked && !picked.isCollapsed && !rootRef.current?.contains(picked.anchorNode)) {
        return;
      }

      const token = actions.current.copySelection(cut, true);
      if (!token) {
        return;
      }

      event.preventDefault();
      event.clipboardData.setData(PIXELS_TYPE, token);
    };

    const onPaste = (event: ClipboardEvent) => {
      seen.paste = true;
      const data = event.clipboardData;
      if (!data || !forEditor(event)) {
        return;
      }

      const token = data.getData(PIXELS_TYPE);
      const file = [...data.files].find((item) => item.type.startsWith('image/'));
      if (
        (token || pixelClipOnlyHere() || (!file && !data.types.length)) &&
        actions.current.pasteCopied(token || null)
      ) {
        event.preventDefault();
        return;
      }

      if (file) {
        event.preventDefault();
        void actions.current.pasteImage(file);
      }
    };

    const onCopyEvent = (event: ClipboardEvent) => onCopy(event, false);
    const onCutEvent = (event: ClipboardEvent) => onCopy(event, true);
    const onBlur = () => {
      spaceRef.current = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('copy', onCopyEvent);
    window.addEventListener('cut', onCutEvent);
    window.addEventListener('paste', onPaste);
    window.addEventListener('blur', onBlur);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('copy', onCopyEvent);
      window.removeEventListener('cut', onCutEvent);
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  useEffect(() => {
    if (!active) {
      setPlaying(false);
    }
  }, [active]);

  useEffect(() => {
    if (tiled) {
      canvasRef.current?.fit();
    }
  }, [tiled]);

  const cursor = useMemo(() => {
    if (tool === 'hand') {
      return 'grab';
    }
    if (tool === 'move') {
      return 'move';
    }
    if (tool === 'picker') {
      return 'copy';
    }

    return 'crosshair';
  }, [tool]);

  const optionField = (label: string, content: React.ReactNode) => (
    <div className='ft-image-field'>
      <Text size='xs' c='dimmed'>
        {label}
      </Text>
      {content}
    </div>
  );

  const toggle = (label: string, value: boolean, onChange: (value: boolean) => void) => (
    <Button
      size='compact-sm'
      variant={value ? 'filled' : 'default'}
      aria-pressed={value}
      onClick={() => onChange(!value)}
    >
      {label}
    </Button>
  );

  const brushOptions = (
    <>
      {optionField(
        t('sprite.options.size', {}),
        <>
          <Slider
            className='ft-image-slider'
            min={1}
            max={32}
            label={null}
            value={options.brushSize}
            onChange={(brushSize) => setOptions((current) => ({ ...current, brushSize }))}
          />
          <Text size='xs' className='ft-image-field-value'>
            {options.brushSize} px
          </Text>
        </>,
      )}
      {options.brushSize > 2 &&
        toggle(t('sprite.options.round', {}), options.roundBrush, (roundBrush) =>
          setOptions((current) => ({ ...current, roundBrush })),
        )}
    </>
  );

  const symmetryOptions = (
    <>
      {toggle(t('sprite.options.mirrorX', {}), options.symmetry.horizontal, (horizontal) =>
        setOptions((current) => ({ ...current, symmetry: { ...current.symmetry, horizontal } })),
      )}
      {toggle(t('sprite.options.mirrorY', {}), options.symmetry.vertical, (vertical) =>
        setOptions((current) => ({ ...current, symmetry: { ...current.symmetry, vertical } })),
      )}
    </>
  );

  const placingTiles = layer?.kind === 'tilemap' && tileMode === 'tiles';
  let toolOptions: React.ReactNode;
  switch (tool) {
    case 'pencil':
    case 'eraser':
      toolOptions = (
        <>
          {!placingTiles && brushOptions}
          {tool === 'pencil' &&
            !placingTiles &&
            toggle(t('sprite.options.pixelPerfect', {}), options.pixelPerfect, (pixelPerfect) =>
              setOptions((current) => ({ ...current, pixelPerfect })),
            )}
          {symmetryOptions}
        </>
      );
      break;
    case 'line':
    case 'rect':
    case 'ellipse':
      toolOptions = (
        <>
          {!placingTiles && brushOptions}
          {tool !== 'line' &&
            toggle(t('sprite.options.filled', {}), options.filled, (filled) =>
              setOptions((current) => ({ ...current, filled })),
            )}
          {symmetryOptions}
          <Text size='xs' c='dimmed' className='ft-image-hint'>
            {t('sprite.options.shiftHint', {})}
          </Text>
        </>
      );
      break;
    case 'fill':
    case 'wand':
      toolOptions = (
        <>
          {toggle(t('sprite.options.contiguous', {}), options.contiguous, (contiguous) =>
            setOptions((current) => ({ ...current, contiguous })),
          )}
          <Text size='xs' c='dimmed' className='ft-image-hint'>
            {tool === 'fill' ? t('sprite.options.fillHint', {}) : t('sprite.options.wandHint', {})}
          </Text>
        </>
      );
      break;
    case 'select':
    case 'move':
      toolOptions = (
        <>
          <Button size='compact-sm' variant='default' onClick={selectAll}>
            {t('sprite.options.selectAll', {})}
          </Button>
          <Button size='compact-sm' variant='default' onClick={invertSelection}>
            {t('sprite.options.invert', {})}
          </Button>
          <Button size='compact-sm' variant='default' disabled={!selection} onClick={deselect}>
            {t('sprite.options.deselect', {})}
          </Button>
          <Button
            size='compact-sm'
            variant='default'
            leftSection={<FontAwesomeIcon icon={faArrowsLeftRight} />}
            onClick={() => flipArea(true)}
          >
            {t('sprite.options.flipX', {})}
          </Button>
          <Button
            size='compact-sm'
            variant='default'
            leftSection={<FontAwesomeIcon icon={faArrowsUpDown} />}
            onClick={() => flipArea(false)}
          >
            {t('sprite.options.flipY', {})}
          </Button>
          <Text size='xs' c='dimmed' className='ft-image-hint'>
            {tool === 'select' ? t('sprite.options.selectHint', {}) : t('sprite.options.moveHint', {})}
          </Text>
        </>
      );
      break;
    case 'picker':
      toolOptions = (
        <Text size='xs' c='dimmed' className='ft-image-hint'>
          {t('sprite.options.pickerHint', {})}
        </Text>
      );
      break;
    default:
      toolOptions = (
        <Text size='xs' c='dimmed' className='ft-image-hint'>
          {t('sprite.options.handHint', {})}
        </Text>
      );
  }

  return (
    <div
      ref={rootRef}
      className='ft-image-editor ft-sprite-editor'
      tabIndex={-1}
      onPointerEnter={() => {
        hoverRef.current = true;
      }}
      onPointerLeave={() => {
        hoverRef.current = false;
      }}
    >
      <div className='ft-image-topbar'>
        <div className='ft-image-history'>
          <Tooltip label={`${t('sprite.actions.undo', {})} (Ctrl+Z)`}>
            <ActionIcon
              variant='subtle'
              color='gray'
              aria-label={t('sprite.actions.undo', {})}
              disabled={!canUndo(hist)}
              onClick={undo}
            >
              <FontAwesomeIcon icon={faArrowRotateLeft} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={`${t('sprite.actions.redo', {})} (Ctrl+Y)`}>
            <ActionIcon
              variant='subtle'
              color='gray'
              aria-label={t('sprite.actions.redo', {})}
              disabled={!canRedo(hist)}
              onClick={redo}
            >
              <FontAwesomeIcon icon={faArrowRotateRight} />
            </ActionIcon>
          </Tooltip>
        </div>
        <Menu position='bottom-start' withinPortal>
          <Menu.Target>
            <Button
              size='compact-sm'
              variant='subtle'
              color='gray'
              leftSection={<FontAwesomeIcon icon={faImage} />}
              rightSection={<FontAwesomeIcon icon={faChevronDown} size='xs' />}
            >
              {t('sprite.menu.sprite', {})}
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<FontAwesomeIcon icon={faCrop} />} onClick={() => setCanvasOpen(true)}>
              {t('sprite.menu.canvasSize', {})}
            </Menu.Item>
            <Menu.Item
              leftSection={<FontAwesomeIcon icon={faUpRightAndDownLeftFromCenter} />}
              onClick={() => setScaleOpen(true)}
            >
              {t('sprite.menu.scale', {})}
            </Menu.Item>
            <Menu.Divider />
            <Menu.Item
              leftSection={<FontAwesomeIcon icon={faRotateRight} />}
              disabled={!canTransformSprite(sprite)}
              onClick={() => commit((current) => rotateSprite(current, true))}
            >
              {t('sprite.menu.rotateRight', {})}
            </Menu.Item>
            <Menu.Item
              leftSection={<FontAwesomeIcon icon={faRotateLeft} />}
              disabled={!canTransformSprite(sprite)}
              onClick={() => commit((current) => rotateSprite(current, false))}
            >
              {t('sprite.menu.rotateLeft', {})}
            </Menu.Item>
            <Menu.Item
              leftSection={<FontAwesomeIcon icon={faArrowsLeftRight} />}
              disabled={!canTransformSprite(sprite)}
              onClick={() => commit((current) => flipSprite(current, true))}
            >
              {t('sprite.menu.flipX', {})}
            </Menu.Item>
            <Menu.Item
              leftSection={<FontAwesomeIcon icon={faArrowsUpDown} />}
              disabled={!canTransformSprite(sprite)}
              onClick={() => commit((current) => flipSprite(current, false))}
            >
              {t('sprite.menu.flipY', {})}
            </Menu.Item>
            {!canTransformSprite(sprite) && (
              <Text size='xs' c='dimmed' px='sm' py={4} maw={240}>
                {t('sprite.menu.tilemapNoTurn', {})}
              </Text>
            )}
          </Menu.Dropdown>
        </Menu>
        <div className='ft-image-actions'>
          <Button
            size='compact-sm'
            leftSection={<FontAwesomeIcon icon={faFloppyDisk} />}
            disabled={!canSave || !dirty}
            loading={busy}
            onClick={() => void save()}
          >
            {t('sprite.actions.save', {})}
          </Button>
          <Menu position='bottom-end' withinPortal>
            <Menu.Target>
              <ActionIcon variant='default' size='input-xs' aria-label={t('sprite.menu.more', {})}>
                <FontAwesomeIcon icon={faEllipsisVertical} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={faFileExport} />}
                disabled={!files.canSaveAs || busy}
                onClick={() => openSaveAs(saveFormat ?? 'aseprite')}
              >
                {t('sprite.menu.saveAs', {})}
              </Menu.Item>
              <Menu.Item leftSection={<FontAwesomeIcon icon={faDownload} />} onClick={() => void download()}>
                {t('sprite.menu.download', {})}
              </Menu.Item>
              {onSwitchToPhoto && (
                <Menu.Item
                  leftSection={<FontAwesomeIcon icon={faImage} />}
                  disabled={dirty || busy}
                  onClick={onSwitchToPhoto}
                >
                  {dirty ? t('sprite.menu.photoSaveFirst', {}) : t('sprite.menu.photo', {})}
                </Menu.Item>
              )}
              <Menu.Divider />
              <Menu.Item leftSection={<FontAwesomeIcon icon={faKeyboard} />} onClick={() => setHelpOpen(true)}>
                {t('sprite.menu.shortcuts', {})}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </div>
      </div>

      {serverIcon && (
        <div className='ft-sprite-notice'>
          <Text size='xs'>{t('sprite.minecraft.serverIcon', { width: sprite.width, height: sprite.height })}</Text>
          <Button size='compact-xs' variant='default' onClick={() => commit((current) => scaleSprite(current, 64, 64))}>
            {t('sprite.minecraft.scaleTo64', {})}
          </Button>
        </div>
      )}

      <div className='ft-image-options'>
        <Text size='sm' fw={600} className='ft-image-tool-title'>
          {t(`sprite.tools.${tool}`, {})}
        </Text>
        {toolOptions}
      </div>

      <div className='ft-image-body'>
        <div className='ft-image-tools'>
          {SPRITE_TOOL_GROUPS.map((group) => (
            <div key={group[0]} className='ft-image-tool-group'>
              {group.map((id) => (
                <Tooltip key={id} label={`${t(`sprite.tools.${id}`, {})} (${SPRITE_TOOL_KEYS[id]})`} position='right'>
                  <ActionIcon
                    variant={tool === id ? 'filled' : 'subtle'}
                    color={tool === id ? undefined : 'gray'}
                    size='lg'
                    aria-label={t(`sprite.tools.${id}`, {})}
                    aria-pressed={tool === id}
                    onClick={() => setTool(id)}
                  >
                    <FontAwesomeIcon icon={TOOL_ICONS[id]} />
                  </ActionIcon>
                </Tooltip>
              ))}
            </div>
          ))}
        </div>

        <div className='ft-image-center'>
          <SpriteCanvas
            ref={canvasRef}
            getScene={getScene}
            panning={() => tool === 'hand' || spaceRef.current}
            cursor={cursor}
            onDown={onDown}
            onMove={onMove}
            onUp={onUp}
            onHover={onHover}
            onZoom={setZoom}
          />
        </div>

        <div className='ft-image-side ft-sprite-side' data-open='true'>
          <SpritePanel
            primary={primary}
            secondary={secondary}
            onPrimary={setPrimary}
            onSecondary={setSecondary}
            onSwap={() => {
              setPrimary(secondary);
              setSecondary(primary);
            }}
            palette={sprite.palette}
            paletteIndex={paletteIndex}
            onPaletteIndex={setPaletteIndex}
            onPalette={(palette) => commit((current) => setPalette(current, palette))}
            onPaletteFromSprite={() => commit((current) => setPalette(current, paletteFor(current)))}
            onDefaultPalette={() => commit((current) => setPalette(current, DEFAULT_PALETTE))}
            layer={layer}
            onLayer={(patch) => changeLayer(layerIndex, patch)}
            onPreviewOpacity={(opacity) => {
              const current = docRef.current;
              docRef.current = updateLayer(current, layerRef.current, { opacity });
              canvasRef.current?.redraw();
              docRef.current = current;
            }}
            tileset={tileset}
            tile={tile}
            onTile={setTile}
            tileMode={tileMode}
            onTileMode={setTileMode}
            onAddTile={(copy) => {
              if (!layer || layer.kind !== 'tilemap' || !tileset) {
                return;
              }

              const source = copy ? tileset.tiles[tile & TILE_ID_MASK]?.slice() : undefined;
              commit((current) => addTile(current, layer.tileset, source));
              setTile(tileset.tiles.length);
            }}
            readOnly={!!readOnly}
          />
        </div>
      </div>

      <Timeline
        sprite={sprite}
        frame={currentFrame}
        layer={layerIndex}
        range={range}
        playing={playing}
        onion={onion}
        loopTag={loopTag}
        readOnly={!!readOnly}
        onPick={pickCell}
        onPlay={togglePlay}
        onStep={step}
        onAddFrame={addFrame}
        onRemoveFrame={deleteFrame}
        onMoveFrame={shiftFrame}
        onDuration={setFrameDuration}
        onToggleOnion={() => setOnion((value) => !value)}
        onLoopTag={setLoopTag}
        onAddTag={addTag}
        onTag={changeTag}
        onToggleLink={toggleLink}
        onLayerChange={changeLayer}
        onAddLayer={addLayer}
        onAddTilemap={() => setTilemapModal('new')}
        onAddGroup={addGroup}
        onDuplicateLayer={() =>
          commit((current) =>
            duplicateLayer(
              current,
              layerRef.current,
              t('sprite.layers.copyName', { name: current.layers[layerRef.current].name }),
            ),
          )
        }
        onRemoveLayer={() => {
          const next = removeLayer(docRef.current, layerRef.current);
          if (next === docRef.current) {
            addToast(t('sprite.messages.lastLayer', {}), 'warning');
            return;
          }

          commitDoc(next);
        }}
        onMoveLayer={(direction) => commit((current) => moveLayer(current, layerRef.current, direction))}
        onMergeDown={() => commit((current) => mergeDown(current, layerRef.current))}
        onConvertLayer={() => setTilemapModal('convert')}
        onMenuPick={pickForMenu}
        onPickRange={pickRange}
        onPlayTag={playTag}
        onSoloLayer={(index) => commit((current) => soloLayer(current, index))}
        onSelectDrawn={selectDrawn}
        onCopy={(cut) => copySelection(cut, false)}
        onPaste={() => pasteCopied(null)}
        onClearCel={clearCel}
        onReverseFrames={reverseRange}
        onDurationForAll={durationForAll}
      />

      <div className='ft-image-status'>
        <span ref={statusRef} className='ft-image-cursor' />
        <Text size='xs' c='dimmed'>
          {sprite.frames.length === 1
            ? t('sprite.status.sizeOne', { width: sprite.width, height: sprite.height })
            : t('sprite.status.size', { width: sprite.width, height: sprite.height, frames: sprite.frames.length })}
        </Text>
        <div className='ft-image-zoom'>
          <Tooltip label={t('sprite.view.pixelGrid', {})}>
            <ActionIcon
              size='sm'
              variant={pixelGrid ? 'filled' : 'subtle'}
              color={pixelGrid ? undefined : 'gray'}
              aria-pressed={pixelGrid}
              aria-label={t('sprite.view.pixelGrid', {})}
              onClick={() => setPixelGrid((value) => !value)}
            >
              <FontAwesomeIcon icon={faTableCells} />
            </ActionIcon>
          </Tooltip>
          <Popover position='top' withinPortal shadow='md'>
            <Popover.Target>
              <Tooltip label={t('sprite.view.grid', {})}>
                <ActionIcon
                  size='sm'
                  variant={showGrid ? 'filled' : 'subtle'}
                  color={showGrid ? undefined : 'gray'}
                  aria-pressed={showGrid}
                  aria-label={t('sprite.view.grid', {})}
                  onClick={() => setShowGrid((value) => !value)}
                >
                  <FontAwesomeIcon icon={faTableCellsLarge} />
                </ActionIcon>
              </Tooltip>
            </Popover.Target>
            <Popover.Dropdown>
              <div className='ft-sprite-grid-size'>
                <NumberInput
                  size='xs'
                  label={t('sprite.view.gridWidth', {})}
                  min={1}
                  max={512}
                  value={sprite.grid.width}
                  onChange={(value) =>
                    typeof value === 'number' &&
                    value >= 1 &&
                    commit((current) => ({ ...current, grid: { ...current.grid, width: Math.round(value) } }))
                  }
                />
                <NumberInput
                  size='xs'
                  label={t('sprite.view.gridHeight', {})}
                  min={1}
                  max={512}
                  value={sprite.grid.height}
                  onChange={(value) =>
                    typeof value === 'number' &&
                    value >= 1 &&
                    commit((current) => ({ ...current, grid: { ...current.grid, height: Math.round(value) } }))
                  }
                />
              </div>
            </Popover.Dropdown>
          </Popover>
          <Tooltip label={t('sprite.view.tiled', {})}>
            <ActionIcon
              size='sm'
              variant={tiled ? 'filled' : 'subtle'}
              color={tiled ? undefined : 'gray'}
              aria-pressed={tiled}
              aria-label={t('sprite.view.tiled', {})}
              onClick={() => setTiled((value) => !value)}
            >
              <FontAwesomeIcon icon={faBorderAll} />
            </ActionIcon>
          </Tooltip>
          <span className='ft-image-status-divider' />
          <ActionIcon
            size='sm'
            variant='subtle'
            color='gray'
            aria-label={t('sprite.view.zoomOut', {})}
            onClick={() => canvasRef.current?.zoomBy(-1)}
          >
            <FontAwesomeIcon icon={faMinus} />
          </ActionIcon>
          <Text size='xs' className='ft-image-zoom-value' ta='center'>
            <FontAwesomeIcon icon={faMagnifyingGlass} /> {Math.round(zoom * 100)}%
          </Text>
          <ActionIcon
            size='sm'
            variant='subtle'
            color='gray'
            aria-label={t('sprite.view.zoomIn', {})}
            onClick={() => canvasRef.current?.zoomBy(1)}
          >
            <FontAwesomeIcon icon={faPlus} />
          </ActionIcon>
          <Tooltip label={t('sprite.view.fit', {})}>
            <ActionIcon
              size='sm'
              variant='subtle'
              color='gray'
              aria-label={t('sprite.view.fit', {})}
              onClick={() => canvasRef.current?.fit()}
            >
              <FontAwesomeIcon icon={faExpand} />
            </ActionIcon>
          </Tooltip>
        </div>
      </div>

      <CanvasSizeModal
        opened={canvasOpen}
        width={sprite.width}
        height={sprite.height}
        onClose={() => setCanvasOpen(false)}
        onApply={(width, height, offsetX, offsetY) => {
          dropFloating();
          setSelection(null);
          commit((current) => resizeCanvas(current, width, height, offsetX, offsetY));
          setCanvasOpen(false);
        }}
      />
      <ScaleModal
        opened={scaleOpen}
        width={sprite.width}
        height={sprite.height}
        onClose={() => setScaleOpen(false)}
        onApply={(width, height) => {
          dropFloating();
          setSelection(null);
          commit((current) => scaleSprite(current, width, height));
          setScaleOpen(false);
        }}
      />
      <TilemapModal
        opened={tilemapModal !== null}
        convert={tilemapModal === 'convert'}
        defaultSize={Math.min(sprite.grid.width, sprite.grid.height) || 16}
        onClose={() => setTilemapModal(null)}
        onApply={applyTilemap}
      />
      <SpriteSaveAsModal
        opened={saveAsOpen}
        defaultName={fileName || 'sprite'}
        defaultFormat={saveAsFormat}
        frames={sprite.frames.length}
        busy={busy}
        onClose={() => setSaveAsOpen(false)}
        onSave={(result) => void save(result)}
      />
      <SpriteShortcutsModal opened={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
