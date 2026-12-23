import {
  faArrowRotateLeft,
  faArrowRotateRight,
  faArrowsLeftRight,
  faArrowsUpDown,
  faBorderAll,
  faChevronDown,
  faCircleHalfStroke,
  faCopy,
  faDownload,
  faEllipsisVertical,
  faExpand,
  faFileExport,
  faFileImport,
  faFloppyDisk,
  faImage,
  faKeyboard,
  faMagnifyingGlass,
  faMinus,
  faPlus,
  faRotateLeft,
  faRotateRight,
  faSliders,
  faUpRightAndDownLeftFromCenter,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import saveFileContent from '@/api/server/files/saveFileContent.ts';
import ActionIcon from '@/elements/buttons/ActionIcon.tsx';
import Button from '@/elements/buttons/Button.tsx';
import SegmentedControl from '@/elements/layout/SegmentedControl.tsx';
import Menu from '@/elements/overlays/Menu.tsx';
import Tooltip from '@/elements/overlays/Tooltip.tsx';
import Text from '@/elements/typography/Text.tsx';
import { useToast } from '@/providers/ToastProvider.tsx';
import { rememberColor } from '../../../shared/hooks/useRecentColors.ts';
import { ARROWS, usesArrowKeys } from '../../../shared/lib/keyboard.ts';
import { useExtTranslations } from '../../../translations.ts';
import { encodeOnServer } from '../api/image.ts';
import { type ImageFileProps, useImageFiles } from '../hooks/useImageFiles.ts';
import {
  ADJUSTMENT_DEFAULTS,
  type AdjustmentKey,
  type Adjustments,
  type Annotation,
  annotationBounds,
  type BlendMode,
  canRedo,
  canUndo,
  copyStep,
  createAnnotation,
  createHistory,
  createLayer,
  defaultAdjustments,
  docBudget,
  docResources,
  duplicateLayer,
  type EditorDoc,
  type EffectId,
  findAnnotation,
  findLayer,
  historyResources,
  type ImageLayer,
  insertAnnotations,
  insertLayer,
  layerOfAnnotation,
  moveAnnotation,
  moveLayer,
  nextLayerName,
  placeCopies,
  pushHistory,
  redoHistory,
  removeAnnotations,
  removeLayer,
  undoHistory,
  updateAnnotation,
  updateAnnotationLayer,
  updateLayer,
} from '../lib/editorState.ts';
import {
  ensureExtension,
  exportCanvasBlob,
  fileExtensionOf,
  formatFromExtension,
  type ImageFormat,
  isCanvasFormat,
  renderDoc,
  stripExtension,
} from '../lib/exportImage.ts';
import { autoEnhance, createHistogramStore, sampleHistogram } from '../lib/histogram.ts';
import { mergeDown, transformLayers } from '../lib/layers.ts';
import { copiedOnlyHere, copyObjects, OBJECTS_TYPE, pasteObjects } from '../lib/objectClipboard.ts';
import { docToPsd } from '../lib/psdDoc.ts';
import {
  bitmapToCanvas,
  decodeImageBitmap,
  createCanvas,
  cropCanvas,
  extendCanvas,
  flipCanvas,
  releaseCanvas,
  resizeCanvas,
  rotate90,
  straightenCanvas,
} from '../lib/raster.ts';
import { CROP_ASPECTS, DEFAULT_OPTIONS, SHORTCUT_TO_TOOL, type ToolId, type ToolOptions } from '../lib/tools.ts';
import CanvasView, { type CanvasHandle } from './CanvasView.tsx';
import { CanvasSizeModal, ResizeModal, SaveAsModal, ShortcutsModal } from './ImageModals.tsx';
import OptionsBar from './OptionsBar.tsx';
import { type AdjustSectionId, AdjustTab, FiltersTab, LayersTab } from './SidePanel.tsx';
import Toolbar from './Toolbar.tsx';

export interface ImageEditorProps extends ImageFileProps {
  initial: EditorDoc;
  active: boolean;
  onSwitchToSprite?: () => void;
}

type PanelTab = 'adjust' | 'filters' | 'layers';

const DEFAULT_QUALITY = 92;

const isTyping = (target: EventTarget | null) => {
  const element = target as HTMLElement | null;
  if (!element) {
    return false;
  }

  return (
    element.tagName === 'INPUT' ||
    element.tagName === 'TEXTAREA' ||
    element.tagName === 'SELECT' ||
    element.isContentEditable
  );
};

const MAX_PASTED_TEXT = 2000;

function encodeImage(snapshot: EditorDoc, format: ImageFormat, quality: number) {
  return format === 'psd' ? docToPsd(snapshot) : exportCanvasBlob(renderDoc(snapshot), format, quality);
}

export default function ImageEditor(props: ImageEditorProps) {
  const { initial, fileName, active, onSwitchToSprite } = props;
  const { t } = useExtTranslations();
  const { addToast } = useToast();

  const [hist, setHist] = useState(() => createHistory(initial));
  const [activeLayerId, setActiveLayerId] = useState(() => hist.present.layers[hist.present.layers.length - 1].id);
  const [tool, setToolState] = useState<ToolId>('select');
  const [options, setOptionsState] = useState<ToolOptions>(DEFAULT_OPTIONS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panelTab, setPanelTab] = useState<PanelTab>('adjust');
  const [panelOpen, setPanelOpen] = useState(false);
  const [openSections, setOpenSections] = useState<AdjustSectionId[]>(['light', 'color']);
  const [cropAspect, setCropAspect] = useState('free');
  const [angle, setAngle] = useState(0);
  const [expand, setExpand] = useState(false);
  const [resizeOpen, setResizeOpen] = useState(false);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [compareToggle, setCompareToggle] = useState(false);
  const [compareHold, setCompareHold] = useState(false);

  const doc = hist.present;
  const files = useImageFiles(props, doc);
  const { busy, dirty, canSave, saveAsOpen, setSaveAsOpen } = files;

  const docRef = useRef(doc);
  docRef.current = doc;
  const activeLayer: ImageLayer = findLayer(doc, activeLayerId) ?? doc.layers[doc.layers.length - 1];
  const activeRef = useRef(activeLayer.id);
  activeRef.current = activeLayer.id;
  const blankRaster = useMemo(() => createCanvas(1, 1), []);
  const canvasRef = useRef<CanvasHandle>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const hoverRef = useRef(false);
  const spaceRef = useRef(false);
  const cursorRef = useRef<HTMLSpanElement>(null);
  const zoomRef = useRef<HTMLSpanElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const liveRef = useRef<Adjustments | null>(null);
  const tracked = useRef<Set<object>>(new Set());
  const histogram = useMemo(() => createHistogramStore(), []);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const latest = useRef({ tool, active, modal: false });
  latest.current = { tool, active, modal: resizeOpen || saveAsOpen || canvasOpen || helpOpen };

  const compare = compareToggle || compareHold;
  const selected = layerOfAnnotation(doc, selectedId) ? selectedId : null;
  const originalFormat: ImageFormat = formatFromExtension(fileExtensionOf(fileName)) ?? 'png';

  const cropRatio = useMemo(() => {
    const aspect = CROP_ASPECTS.find((item) => item.value === cropAspect);
    if (!aspect || aspect.ratio === null) {
      return null;
    }

    return aspect.ratio === 'original' ? doc.width / doc.height : aspect.ratio;
  }, [cropAspect, doc.width, doc.height]);

  useEffect(() => {
    const next = new Set(historyResources(hist, docResources).keys());
    for (const item of tracked.current) {
      if (!next.has(item) && item instanceof HTMLCanvasElement) {
        releaseCanvas(item);
      }
    }

    tracked.current = next;
  }, [hist]);

  const commitDoc = useCallback(
    (next: EditorDoc) => setHist((current) => pushHistory(current, next, undefined, docBudget)),
    [],
  );
  const commit = useCallback((fn: (current: EditorDoc) => EditorDoc) => commitDoc(fn(docRef.current)), [commitDoc]);

  const setTool = useCallback((next: ToolId) => {
    setToolState(next);
    setAngle(0);
    if (next !== 'select') {
      setSelectedId(null);
    }
  }, []);

  const setOptions = useCallback(
    (patch: Partial<ToolOptions>) => setOptionsState((current) => ({ ...current, ...patch })),
    [],
  );

  const addAnnotation = useCallback(
    (annotation: Annotation) => {
      if (annotation.kind !== 'redact' && annotation.kind !== 'image') {
        rememberColor(annotation.stroke);
      }
      commit((current) =>
        updateLayer(current, activeRef.current, (layer) => ({
          ...layer,
          annotations: [...layer.annotations, annotation],
        })),
      );
    },
    [commit],
  );

  const patchAnnotation = useCallback(
    (id: string, patch: Partial<Annotation>) =>
      commit((current) => updateAnnotationLayer(current, id, (list) => updateAnnotation(list, id, patch))),
    [commit],
  );

  const deleteAnnotations = useCallback(
    (ids: string[]) => {
      commit((current) =>
        ids.reduce((next, id) => updateAnnotationLayer(next, id, (list) => removeAnnotations(list, [id])), current),
      );
      setSelectedId(null);
    },
    [commit],
  );

  const moveSelected = useCallback(
    (id: string, delta: number) =>
      commit((current) => updateAnnotationLayer(current, id, (list) => moveAnnotation(list, id, delta))),
    [commit],
  );

  const commitRaster = useCallback(
    (layerId: string, canvas: HTMLCanvasElement) =>
      commit((current) => updateLayer(current, layerId, { raster: canvas })),
    [commit],
  );

  const commitAdjustments = useCallback(
    (change: (adjustments: Adjustments) => Adjustments) =>
      commit((current) =>
        updateLayer(current, activeRef.current, (layer) => {
          const adjustments = change(layer.adjustments);
          return adjustments === layer.adjustments ? layer : { ...layer, adjustments };
        }),
      ),
    [commit],
  );

  const clearLive = useCallback(() => {
    liveRef.current = null;
    canvasRef.current?.setLive(null);
  }, []);

  const bakeAnd = useCallback(
    (make: (baked: HTMLCanvasElement) => HTMLCanvasElement) => {
      try {
        commitDoc(transformLayers(docRef.current, make));
        setSelectedId(null);
        clearLive();
      } catch (error) {
        addToast(httpErrorToHuman(error), 'error');
      }
    },
    [commitDoc, addToast, clearLive],
  );

  const undo = useCallback(() => {
    setHist(undoHistory);
    clearLive();
  }, [clearLive]);

  const redo = useCallback(() => {
    setHist(redoHistory);
    clearLive();
  }, [clearLive]);

  const applyCrop = useCallback(() => {
    const rect = canvasRef.current?.getCropRect();
    const current = docRef.current;
    setToolState('select');

    if (!rect) {
      return;
    }

    const coversCanvas = rect.x === 0 && rect.y === 0 && rect.width === current.width && rect.height === current.height;
    if (coversCanvas) {
      return;
    }

    bakeAnd((baked) => cropCanvas(baked, rect));
  }, [bakeAnd]);

  const applyStraighten = useCallback(
    (degrees: number, expandCanvas: boolean) => {
      setToolState('select');
      setAngle(0);
      if (degrees === 0) {
        return;
      }

      bakeAnd((baked) => straightenCanvas(baked, degrees, expandCanvas));
    },
    [bakeAnd],
  );

  const cancelTool = useCallback(() => {
    setToolState('select');
    setAngle(0);
  }, []);

  function save(saveAsName?: string, format = originalFormat, quality = DEFAULT_QUALITY) {
    const snapshot = docRef.current;

    return files.save({
      snapshot,
      saveAsName,
      message: t('image.messages.saved', { name: saveAsName ?? fileName }),
      async write(serverUuid, target) {
        if (format !== 'psd' && !isCanvasFormat(format)) {
          await encodeOnServer(serverUuid, target, renderDoc(snapshot), format, quality);
          return null;
        }

        const blob = await encodeImage(snapshot, format, quality);
        await saveFileContent(serverUuid, target, blob);

        return blob;
      },
    });
  }

  function download() {
    const format = isCanvasFormat(originalFormat) || originalFormat === 'psd' ? originalFormat : 'png';
    const name = ensureExtension(fileName || 'image', format);

    return files.download(name, () => encodeImage(docRef.current, format, DEFAULT_QUALITY));
  }

  const copyImage = useCallback(async () => {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      addToast(t('image.messages.copyUnavailable', {}), 'error');
      return;
    }

    try {
      const blob = exportCanvasBlob(renderDoc(docRef.current), 'png', 100);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      addToast(t('image.messages.copied', {}), 'success');
    } catch {
      addToast(t('image.messages.copyFailed', {}), 'error');
    }
  }, [addToast, t]);

  const insertCanvas = useCallback(
    (canvas: HTMLCanvasElement, name: string) => {
      const current = docRef.current;
      const fit = Math.min(1, (current.width * 0.8) / canvas.width, (current.height * 0.8) / canvas.height);
      const width = Math.max(1, Math.round(canvas.width * fit));
      const height = Math.max(1, Math.round(canvas.height * fit));
      const source =
        canvas.width > width * 2 && canvas.height > height * 2 ? resizeCanvas(canvas, width * 2, height * 2) : canvas;
      if (source !== canvas) {
        releaseCanvas(canvas);
      }
      const annotation = createAnnotation('image', {
        source,
        width,
        height,
        x: Math.round((current.width - width) / 2),
        y: Math.round((current.height - height) / 2),
      });
      const layer = createLayer(name || t('image.layers.pasted', {}), { annotations: [annotation] });
      commit((doc) => insertLayer(doc, layer, activeRef.current));
      setActiveLayerId(layer.id);
      setToolState('select');
      setAngle(0);
      setSelectedId(annotation.id);
    },
    [commit, t],
  );

  const insertBlob = useCallback(
    async (blob: Blob) => {
      const name = blob instanceof File ? stripExtension(blob.name) : '';

      try {
        const bitmap = await decodeImageBitmap(blob);
        insertCanvas(bitmapToCanvas(bitmap), name);
      } catch {
        addToast(t('image.messages.insertFailed', {}), 'error');
      }
    },
    [insertCanvas, addToast, t],
  );

  const placeObjects = useCallback(
    (items: Annotation[], aboveId: string | null) => {
      if (!items.length) {
        return;
      }

      commit((current) =>
        updateLayer(current, activeRef.current, (layer) => ({
          ...layer,
          annotations: insertAnnotations(layer.annotations, items, aboveId),
        })),
      );
      setToolState('select');
      setAngle(0);
      setSelectedId(items[items.length - 1].id);
    },
    [commit],
  );

  const copySelected = useCallback(
    (id: string, cut: boolean, onSystem: boolean) => {
      const item = findAnnotation(docRef.current, id);
      if (!item) {
        return null;
      }

      const token = copyObjects([item], cut, onSystem);
      if (cut) {
        deleteAnnotations([id]);
      }

      return token;
    },
    [deleteAnnotations],
  );

  const pasteCopied = useCallback(
    (token: string | null, aboveId: string | null) => {
      const current = docRef.current;
      const items = pasteObjects(token, current.width, current.height);
      if (!items) {
        return false;
      }

      placeObjects(items, aboveId);

      return true;
    },
    [placeObjects],
  );

  const pasteText = useCallback(
    (text: string, aboveId: string | null) => {
      const current = docRef.current;
      const { color, fontSize, bold, opacity } = optionsRef.current;
      const annotation = createAnnotation('text', {
        text: text.replace(/\r\n?/g, '\n').slice(0, MAX_PASTED_TEXT),
        fontSize,
        bold,
        stroke: color,
        opacity: opacity / 100,
      });
      const box = annotationBounds(annotation);
      annotation.x = Math.round(Math.max(0, (current.width - box.width) / 2));
      annotation.y = Math.round(Math.max(0, (current.height - box.height) / 2));
      rememberColor(color);
      placeObjects([annotation], aboveId);
    },
    [placeObjects],
  );

  const duplicateObject = useCallback(
    (id: string) => {
      const current = docRef.current;
      const item = findAnnotation(current, id);
      if (!item) {
        return;
      }

      const [copy] = placeCopies([item], copyStep(current.width, current.height), current.width, current.height);
      commit((doc) => updateAnnotationLayer(doc, id, (list) => insertAnnotations(list, [copy], id)));
      setSelectedId(copy.id);
    },
    [commit],
  );

  const nudged = useRef<EditorDoc | null>(null);
  const nudgeObject = useCallback((id: string, dx: number, dy: number) => {
    const current = docRef.current;
    const next = updateAnnotationLayer(current, id, (list) =>
      list.map((item) => (item.id === id ? { ...item, x: item.x + dx, y: item.y + dy } : item)),
    );
    if (next === current) {
      return;
    }

    const merge = nudged.current === current;
    nudged.current = next;
    docRef.current = next;
    setHist((history) =>
      merge && history.present === current
        ? { ...history, present: next }
        : pushHistory(history, next, undefined, docBudget),
    );
  }, []);

  const autoAdjust = useCallback(() => {
    const layer = findLayer(docRef.current, activeRef.current);
    const data = layer?.raster ? sampleHistogram(layer.raster, 512) : null;
    if (!layer || !data) {
      return;
    }

    const patch = autoEnhance(data, layer.adjustments);
    clearLive();
    commitAdjustments((adjustments) => ({ ...adjustments, ...patch }));
  }, [commitAdjustments, clearLive]);

  const layerName = useCallback(
    (current: EditorDoc) => nextLayerName(current, (number) => t('image.layers.newName', { number })),
    [t],
  );

  const activateLayer = useCallback(
    (id: string) => {
      if (id === activeRef.current) {
        return;
      }

      clearLive();
      setActiveLayerId(id);
      setSelectedId(null);
    },
    [clearLive],
  );

  const addLayer = useCallback(() => {
    const layer = createLayer(layerName(docRef.current));
    commit((current) => insertLayer(current, layer, activeRef.current));
    activateLayer(layer.id);
  }, [commit, layerName, activateLayer]);

  const duplicateActive = useCallback(() => {
    const source = findLayer(docRef.current, activeRef.current);
    if (!source) {
      return;
    }

    const result = duplicateLayer(docRef.current, source.id, t('image.layers.copyName', { name: source.name }));
    if (!result.layer) {
      return;
    }

    commitDoc(result.doc);
    activateLayer(result.layer.id);
  }, [commitDoc, activateLayer, t]);

  const deleteActive = useCallback(() => {
    const current = docRef.current;
    const index = current.layers.findIndex((layer) => layer.id === activeRef.current);
    if (index < 0 || current.layers.length < 2) {
      return;
    }

    const next = current.layers[index - 1] ?? current.layers[index + 1];
    commitDoc(removeLayer(current, activeRef.current));
    activateLayer(next.id);
  }, [commitDoc, activateLayer]);

  const mergeActiveDown = useCallback(() => {
    const current = docRef.current;
    const index = current.layers.findIndex((layer) => layer.id === activeRef.current);
    if (index < 1) {
      return;
    }

    const lower = current.layers[index - 1];

    try {
      commitDoc(mergeDown(current, activeRef.current));
      activateLayer(lower.id);
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
    }
  }, [commitDoc, activateLayer, addToast]);

  const moveActive = useCallback(
    (delta: number) => commit((current) => moveLayer(current, activeRef.current, delta)),
    [commit],
  );

  const toggleLayerVisible = useCallback(
    (id: string) => commit((current) => updateLayer(current, id, (layer) => ({ ...layer, visible: !layer.visible }))),
    [commit],
  );

  const renameLayer = useCallback(
    (id: string, name: string) => commit((current) => updateLayer(current, id, { name })),
    [commit],
  );

  const previewOpacity = useCallback(
    (opacity: number) => canvasRef.current?.previewLayer(activeRef.current, { opacity }),
    [],
  );

  const setLayerOpacity = useCallback(
    (opacity: number) =>
      commit((current) =>
        findLayer(current, activeRef.current)?.opacity === opacity
          ? current
          : updateLayer(current, activeRef.current, { opacity }),
      ),
    [commit],
  );

  const setLayerBlend = useCallback(
    (blend: BlendMode) => commit((current) => updateLayer(current, activeRef.current, { blend })),
    [commit],
  );

  const editActions = {
    save,
    undo,
    redo,
    applyCrop,
    applyStraighten,
    cancelTool,
    deleteAnnotations,
    copyImage,
    insertBlob,
    copySelected,
    pasteCopied,
    pasteText,
    duplicateObject,
    nudgeObject,
  };
  const actions = useRef(editActions);
  actions.current = editActions;
  const stateRef = useRef({ selected, angle, expand, options, canSave });
  stateRef.current = { selected, angle, expand, options, canSave };

  useEffect(() => {
    const seen = { copy: false, paste: false };

    const forEditor = (event: Event) => {
      const state = latest.current;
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

      const state = latest.current;
      const {
        selected: selection,
        angle: currentAngle,
        expand: expandCanvas,
        options: current,
        canSave: saveAllowed,
      } = stateRef.current;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (mod) {
        if (key === 'c' && event.shiftKey) {
          event.preventDefault();
          void actions.current.copyImage();
        } else if (key === 'z') {
          event.preventDefault();
          if (event.shiftKey) {
            actions.current.redo();
          } else {
            actions.current.undo();
          }
        } else if (key === 'y') {
          event.preventDefault();
          actions.current.redo();
        } else if (key === 's') {
          event.preventDefault();
          if (saveAllowed) {
            void actions.current.save();
          }
        } else if (key === '0') {
          event.preventDefault();
          canvasRef.current?.fit();
        } else if (key === '1') {
          event.preventDefault();
          canvasRef.current?.actualSize();
        } else if ((key === 'c' || key === 'x') && selection) {
          seen.copy = false;
          setTimeout(() => {
            if (!seen.copy) {
              actions.current.copySelected(selection, key === 'x', false);
            }
          });
        } else if (key === 'v') {
          seen.paste = false;
          setTimeout(() => {
            if (!seen.paste) {
              actions.current.pasteCopied(null, stateRef.current.selected);
            }
          });
        } else if (key === 'd' && selection) {
          event.preventDefault();
          actions.current.duplicateObject(selection);
        }

        return;
      }
      if (event.altKey) {
        return;
      }

      const arrow = ARROWS[event.key];
      if (arrow) {
        if (selection && !usesArrowKeys(event.target)) {
          event.preventDefault();
          const step = event.shiftKey ? 10 : 1;
          actions.current.nudgeObject(selection, arrow[0] * step, arrow[1] * step);
        }

        return;
      }
      if (event.key === '\\') {
        event.preventDefault();
        setCompareHold(true);
        return;
      }
      if (event.key === '?') {
        event.preventDefault();
        setHelpOpen(true);
        return;
      }
      if (event.key === ' ') {
        event.preventDefault();
        if (!spaceRef.current) {
          spaceRef.current = true;
          canvasRef.current?.refreshCursor();
        }

        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (selection) {
          event.preventDefault();
          actions.current.deleteAnnotations([selection]);
        }

        return;
      }
      if (event.key === 'Escape') {
        if (canvasRef.current?.cancelAction()) {
          return;
        }

        if (state.tool === 'crop' || state.tool === 'straighten') {
          actions.current.cancelTool();
        } else {
          setSelectedId(null);
        }
        return;
      }
      if (event.key === 'Enter') {
        if (state.tool === 'crop') {
          actions.current.applyCrop();
        } else if (state.tool === 'straighten') {
          actions.current.applyStraighten(currentAngle, expandCanvas);
        }
        return;
      }
      if (event.key === '[' || event.key === ']') {
        const grow = event.key === ']';
        const field = state.tool === 'brush' ? 'brushSize' : state.tool === 'eraser' ? 'eraserSize' : 'strokeWidth';
        const value = current[field];
        const next = grow ? Math.max(value + 1, Math.round(value * 1.2)) : Math.min(value - 1, Math.round(value * 0.8));
        setOptionsState((previous) => ({ ...previous, [field]: Math.max(1, next) }));
        return;
      }

      const shortcutTool = SHORTCUT_TO_TOOL[key];
      if (shortcutTool && !event.shiftKey) {
        setTool(shortcutTool);
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === ' ' && spaceRef.current) {
        spaceRef.current = false;
        canvasRef.current?.refreshCursor();
      } else if (event.key === '\\') {
        setCompareHold(false);
      }
    };

    const onBlur = () => setCompareHold(false);

    const onCopy = (event: ClipboardEvent, cut: boolean) => {
      seen.copy = true;
      const selection = stateRef.current.selected;
      if (!selection || !event.clipboardData || !forEditor(event)) {
        return;
      }

      const picked = window.getSelection();
      if (picked && !picked.isCollapsed && !rootRef.current?.contains(picked.anchorNode)) {
        return;
      }

      const token = actions.current.copySelected(selection, cut, true);
      if (!token) {
        return;
      }

      event.preventDefault();
      event.clipboardData.setData(OBJECTS_TYPE, token);
    };

    const onPaste = (event: ClipboardEvent) => {
      seen.paste = true;
      const data = event.clipboardData;
      if (!data || !forEditor(event)) {
        return;
      }

      const above = stateRef.current.selected;
      const token = data.getData(OBJECTS_TYPE);
      const file = [...data.files].find((item) => item.type.startsWith('image/'));
      const ours = token || copiedOnlyHere() || (!file && !data.types.length);
      if (ours && actions.current.pasteCopied(token || null, above)) {
        event.preventDefault();
        return;
      }
      if (file) {
        event.preventDefault();
        void actions.current.insertBlob(file);
        return;
      }

      const text = data.getData('text/plain').trim();
      if (text) {
        event.preventDefault();
        actions.current.pasteText(text, above);
      }
    };

    const onCopyEvent = (event: ClipboardEvent) => onCopy(event, false);
    const onCutEvent = (event: ClipboardEvent) => onCopy(event, true);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('paste', onPaste);
    window.addEventListener('copy', onCopyEvent);
    window.addEventListener('cut', onCutEvent);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('copy', onCopyEvent);
      window.removeEventListener('cut', onCutEvent);
    };
  }, [setTool]);

  const onPreview = useCallback((key: AdjustmentKey, value: number) => {
    const layer = findLayer(docRef.current, activeRef.current);
    if (!layer) {
      return;
    }

    const next = { ...(liveRef.current ?? layer.adjustments), [key]: value };
    liveRef.current = next;
    canvasRef.current?.setLive(next);
  }, []);

  const onCommitAdjustment = useCallback(
    (key: AdjustmentKey, value: number) => {
      clearLive();
      commitAdjustments((adjustments) => (adjustments[key] === value ? adjustments : { ...adjustments, [key]: value }));
    },
    [commitAdjustments, clearLive],
  );

  const onResetAdjustment = useCallback(
    (key: AdjustmentKey) => onCommitAdjustment(key, ADJUSTMENT_DEFAULTS[key]),
    [onCommitAdjustment],
  );

  const onResetAll = useCallback(() => {
    clearLive();
    commitAdjustments(() => defaultAdjustments());
  }, [commitAdjustments, clearLive]);

  const onPreset = useCallback(
    (adjustments: Adjustments) => {
      clearLive();
      commitAdjustments(() => adjustments);
    },
    [commitAdjustments, clearLive],
  );

  const onToggleEffect = useCallback(
    (effect: EffectId) =>
      commitAdjustments((adjustments) => {
        const effects = adjustments.effects.includes(effect)
          ? adjustments.effects.filter((item) => item !== effect)
          : [...adjustments.effects, effect];
        return { ...adjustments, effects };
      }),
    [commitAdjustments],
  );

  const toggleSection = useCallback(
    (id: AdjustSectionId) =>
      setOpenSections((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id])),
    [],
  );

  const onZoom = useCallback((scale: number) => {
    if (zoomRef.current) {
      zoomRef.current.textContent = `${Math.round(scale * 100)}%`;
    }
  }, []);

  const onCursor = useCallback((x: number | null, y: number) => {
    if (cursorRef.current) {
      cursorRef.current.textContent = x === null ? '' : `${Math.floor(x)}, ${Math.floor(y)}`;
    }
  }, []);

  const onPickColor = useCallback((color: string) => {
    rememberColor(color);
    setOptionsState((current) => ({ ...current, color }));
  }, []);

  const onSelect = useCallback(
    (id: string | null) => {
      const layer = layerOfAnnotation(docRef.current, id);
      if (layer && layer.id !== activeRef.current) {
        clearLive();
        setActiveLayerId(layer.id);
      }

      setSelectedId(id);
    },
    [clearLive],
  );

  const selectFromLayers = useCallback(
    (id: string) => {
      setToolState('select');
      onSelect(id);
    },
    [onSelect],
  );

  const defaultSaveName = `${stripExtension(fileName || 'image')}-edited.${fileExtensionOf(fileName) || 'png'}`;

  return (
    <div
      ref={rootRef}
      className='ft-image-editor'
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
          <Tooltip label={`${t('image.history.undo', {})} (Ctrl+Z)`}>
            <ActionIcon
              variant='subtle'
              color='gray'
              disabled={!canUndo(hist)}
              aria-label={t('image.history.undo', {})}
              onClick={undo}
            >
              <FontAwesomeIcon icon={faArrowRotateLeft} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={`${t('image.history.redo', {})} (Ctrl+Shift+Z)`}>
            <ActionIcon
              variant='subtle'
              color='gray'
              disabled={!canRedo(hist)}
              aria-label={t('image.history.redo', {})}
              onClick={redo}
            >
              <FontAwesomeIcon icon={faArrowRotateRight} />
            </ActionIcon>
          </Tooltip>
        </div>
        <Menu position='bottom-start' shadow='md'>
          <Menu.Target>
            <Button
              size='compact-md'
              variant='subtle'
              color='gray'
              leftSection={<FontAwesomeIcon icon={faImage} />}
              rightSection={<FontAwesomeIcon icon={faChevronDown} size='xs' />}
            >
              {t('image.menu.image', {})}
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item
              leftSection={<FontAwesomeIcon icon={faRotateLeft} fixedWidth />}
              onClick={() => bakeAnd((baked) => rotate90(baked, -1))}
            >
              {t('image.transform.rotateLeft', {})}
            </Menu.Item>
            <Menu.Item
              leftSection={<FontAwesomeIcon icon={faRotateRight} fixedWidth />}
              onClick={() => bakeAnd((baked) => rotate90(baked, 1))}
            >
              {t('image.transform.rotateRight', {})}
            </Menu.Item>
            <Menu.Item
              leftSection={<FontAwesomeIcon icon={faArrowsLeftRight} fixedWidth />}
              onClick={() => bakeAnd((baked) => flipCanvas(baked, 'horizontal'))}
            >
              {t('image.transform.flipHorizontal', {})}
            </Menu.Item>
            <Menu.Item
              leftSection={<FontAwesomeIcon icon={faArrowsUpDown} fixedWidth />}
              onClick={() => bakeAnd((baked) => flipCanvas(baked, 'vertical'))}
            >
              {t('image.transform.flipVertical', {})}
            </Menu.Item>
            <Menu.Divider />
            <Menu.Item
              leftSection={<FontAwesomeIcon icon={faUpRightAndDownLeftFromCenter} fixedWidth />}
              onClick={() => setResizeOpen(true)}
            >
              {t('image.transform.resize', {})}
            </Menu.Item>
            <Menu.Item
              leftSection={<FontAwesomeIcon icon={faBorderAll} fixedWidth />}
              onClick={() => setCanvasOpen(true)}
            >
              {t('image.transform.canvasSize', {})}
            </Menu.Item>
            <Menu.Divider />
            <Menu.Item
              leftSection={<FontAwesomeIcon icon={faFileImport} fixedWidth />}
              onClick={() => fileRef.current?.click()}
            >
              {t('image.transform.insertImage', {})}
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
        <div className='ft-image-actions'>
          {canSave && (
            <Button
              size='compact-md'
              leftSection={<FontAwesomeIcon icon={faFloppyDisk} />}
              loading={busy}
              disabled={!dirty}
              onClick={() => void save()}
            >
              {t('image.actions.save', {})}
            </Button>
          )}
          <Menu position='bottom-end' shadow='md'>
            <Menu.Target>
              <ActionIcon variant='default' size='input-xs' aria-label={t('image.menu.more', {})}>
                <FontAwesomeIcon icon={faEllipsisVertical} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              {files.canSaveAs && (
                <Menu.Item
                  leftSection={<FontAwesomeIcon icon={faFileExport} fixedWidth />}
                  disabled={busy}
                  onClick={() => setSaveAsOpen(true)}
                >
                  {t('image.actions.saveAs', {})}
                </Menu.Item>
              )}
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={faDownload} fixedWidth />}
                disabled={busy}
                onClick={() => void download()}
              >
                {t('image.actions.download', {})}
              </Menu.Item>
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={faCopy} fixedWidth />}
                rightSection={<span className='ft-image-menu-keys'>Ctrl+Shift+C</span>}
                onClick={() => void copyImage()}
              >
                {t('image.actions.copy', {})}
              </Menu.Item>
              {onSwitchToSprite && (
                <Menu.Item
                  leftSection={<FontAwesomeIcon icon={faBorderAll} fixedWidth />}
                  disabled={dirty || busy}
                  onClick={onSwitchToSprite}
                >
                  {dirty ? t('image.actions.pixelArtSaveFirst', {}) : t('image.actions.pixelArt', {})}
                </Menu.Item>
              )}
              <Menu.Divider />
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={faKeyboard} fixedWidth />}
                rightSection={<span className='ft-image-menu-keys'>?</span>}
                onClick={() => setHelpOpen(true)}
              >
                {t('image.actions.help', {})}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
          <Tooltip label={panelOpen ? t('image.panel.hide', {}) : t('image.panel.show', {})}>
            <ActionIcon
              className='ft-image-panel-toggle'
              variant={panelOpen ? 'filled' : 'default'}
              size='input-xs'
              aria-label={panelOpen ? t('image.panel.hide', {}) : t('image.panel.show', {})}
              onClick={() => setPanelOpen((open) => !open)}
            >
              <FontAwesomeIcon icon={faSliders} />
            </ActionIcon>
          </Tooltip>
        </div>
      </div>
      <div className='ft-image-options'>
        <OptionsBar
          tool={tool}
          onTool={setTool}
          options={options}
          onOptions={setOptions}
          hasSelection={!!selected}
          onBringForward={() => selected && moveSelected(selected, 1)}
          onSendBack={() => selected && moveSelected(selected, -1)}
          onDuplicate={() => selected && duplicateObject(selected)}
          onDeleteSelection={() => selected && deleteAnnotations([selected])}
          cropAspect={cropAspect}
          onCropAspect={setCropAspect}
          onApply={() => (tool === 'crop' ? applyCrop() : applyStraighten(angle, expand))}
          onCancel={cancelTool}
          angle={angle}
          onAngle={setAngle}
          expand={expand}
          onExpand={setExpand}
        />
      </div>

      <div className='ft-image-body'>
        <div className='ft-image-tools'>
          <Toolbar tool={tool} onTool={setTool} />
        </div>

        <div className='ft-image-center'>
          <CanvasView
            ref={canvasRef}
            doc={doc}
            activeLayerId={activeLayer.id}
            compare={compare}
            histogram={histogram}
            tool={tool}
            options={options}
            selectedId={selected}
            previewAngle={angle}
            cropRatio={cropRatio}
            spaceRef={spaceRef}
            onZoom={onZoom}
            onCursor={onCursor}
            onSelect={onSelect}
            onAddAnnotation={addAnnotation}
            onUpdateAnnotation={patchAnnotation}
            onDeleteAnnotations={deleteAnnotations}
            onCommitRaster={commitRaster}
            onPickColor={onPickColor}
          />
        </div>

        <div className='ft-image-side' data-open={panelOpen}>
          <SegmentedControl
            fullWidth
            size='xs'
            value={panelTab}
            onChange={(value) => setPanelTab(value as PanelTab)}
            data={[
              { value: 'adjust', label: t('image.tabs.adjust', {}) },
              { value: 'filters', label: t('image.tabs.filters', {}) },
              { value: 'layers', label: t('image.tabs.layers', {}) },
            ]}
          />
          {panelTab !== 'layers' && doc.layers.length > 1 && (
            <Text size='xs' c='dimmed' className='ft-image-layer-target'>
              {t('image.layers.editing', { name: activeLayer.name })}
            </Text>
          )}
          <div className='ft-image-side-scroll'>
            {panelTab === 'adjust' && (
              <AdjustTab
                adjustments={activeLayer.adjustments}
                histogram={histogram}
                openSections={openSections}
                onToggleSection={toggleSection}
                onPreview={onPreview}
                onCommit={onCommitAdjustment}
                onReset={onResetAdjustment}
                onResetAll={onResetAll}
                onAuto={autoAdjust}
              />
            )}
            {panelTab === 'filters' && (
              <FiltersTab
                raster={activeLayer.raster ?? blankRaster}
                adjustments={activeLayer.adjustments}
                onToggle={onToggleEffect}
                onPreset={onPreset}
              />
            )}
            {panelTab === 'layers' && (
              <LayersTab
                doc={doc}
                activeLayerId={activeLayer.id}
                selectedId={selected}
                onActivate={activateLayer}
                onAdd={addLayer}
                onDuplicate={duplicateActive}
                onDelete={deleteActive}
                onMergeDown={mergeActiveDown}
                onMove={moveActive}
                onToggleVisible={toggleLayerVisible}
                onRename={renameLayer}
                onOpacityPreview={previewOpacity}
                onOpacity={setLayerOpacity}
                onBlend={setLayerBlend}
                onSelectObject={selectFromLayers}
                onDeleteObject={(id) => deleteAnnotations([id])}
                onMoveObject={moveSelected}
              />
            )}
          </div>
        </div>
      </div>

      <div className='ft-image-status'>
        <Text size='xs' c='dimmed'>
          {doc.width} × {doc.height} px
        </Text>
        <Text size='xs' c='dimmed' className='ft-image-cursor'>
          <span ref={cursorRef} />
        </Text>
        <div className='ft-image-zoom'>
          <Tooltip label={t('image.transform.compare', {})}>
            <Button
              size='compact-xs'
              variant={compare ? 'filled' : 'subtle'}
              color={compare ? undefined : 'gray'}
              leftSection={<FontAwesomeIcon icon={faCircleHalfStroke} />}
              aria-pressed={compare}
              onClick={() => setCompareToggle((value) => !value)}
            >
              {t('image.status.compare', {})}
            </Button>
          </Tooltip>
          <span className='ft-image-status-divider' />
          <Tooltip label={t('image.zoom.out', {})}>
            <ActionIcon
              variant='subtle'
              color='gray'
              size='sm'
              aria-label={t('image.zoom.out', {})}
              onClick={() => canvasRef.current?.zoomBy(1 / 1.25)}
            >
              <FontAwesomeIcon icon={faMinus} />
            </ActionIcon>
          </Tooltip>
          <Menu position='top' shadow='md'>
            <Menu.Target>
              <Button
                size='compact-xs'
                variant='subtle'
                color='gray'
                className='ft-image-zoom-value'
                leftSection={<FontAwesomeIcon icon={faMagnifyingGlass} />}
              >
                <span ref={zoomRef}>100%</span>
              </Button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                leftSection={<FontAwesomeIcon icon={faExpand} fixedWidth />}
                rightSection={<span className='ft-image-menu-keys'>Ctrl+0</span>}
                onClick={() => canvasRef.current?.fit()}
              >
                {t('image.zoom.fit', {})}
              </Menu.Item>
              <Menu.Item
                leftSection={<span className='ft-image-menu-ratio'>1:1</span>}
                rightSection={<span className='ft-image-menu-keys'>Ctrl+1</span>}
                onClick={() => canvasRef.current?.actualSize()}
              >
                {t('image.zoom.actual', {})}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
          <Tooltip label={t('image.zoom.in', {})}>
            <ActionIcon
              variant='subtle'
              color='gray'
              size='sm'
              aria-label={t('image.zoom.in', {})}
              onClick={() => canvasRef.current?.zoomBy(1.25)}
            >
              <FontAwesomeIcon icon={faPlus} />
            </ActionIcon>
          </Tooltip>
        </div>
      </div>

      <ResizeModal
        opened={resizeOpen}
        width={doc.width}
        height={doc.height}
        onClose={() => setResizeOpen(false)}
        onApply={(width, height) => {
          setResizeOpen(false);
          bakeAnd((baked) => resizeCanvas(baked, width, height));
        }}
      />
      <CanvasSizeModal
        opened={canvasOpen}
        width={doc.width}
        height={doc.height}
        onClose={() => setCanvasOpen(false)}
        onApply={(result) => {
          setCanvasOpen(false);
          bakeAnd((baked) =>
            extendCanvas(baked, result.width, result.height, result.offsetX, result.offsetY, result.fill),
          );
        }}
      />
      <ShortcutsModal opened={helpOpen} onClose={() => setHelpOpen(false)} />
      <input
        ref={fileRef}
        type='file'
        accept='image/*'
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) {
            void insertBlob(file);
          }
        }}
      />
      <SaveAsModal
        opened={saveAsOpen}
        defaultName={defaultSaveName}
        defaultFormat={originalFormat}
        busy={busy}
        onClose={() => setSaveAsOpen(false)}
        onSave={(name, format, quality) => void save(name, format, quality)}
      />
    </div>
  );
}
