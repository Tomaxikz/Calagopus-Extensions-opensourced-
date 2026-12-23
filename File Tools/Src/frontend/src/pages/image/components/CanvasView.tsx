import type Konva from 'konva';
import {
  forwardRef,
  type MutableRefObject,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  Arrow,
  Ellipse,
  Group,
  Image as KonvaImage,
  Rect as KonvaRect,
  Text as KonvaText,
  Layer,
  Line,
  Shape,
  Stage,
  Transformer,
} from 'react-konva';
import TextInput from '@/elements/input/TextInput.tsx';
import { PreviewRenderer } from '../lib/adjustRender.ts';
import {
  type Adjustments,
  type Annotation,
  adjustmentsActive,
  type BlendMode,
  compositeOperation,
  createAnnotation,
  type EditorDoc,
  findLayer,
  fitAspect,
  layerOfAnnotation,
  normalizeRect,
  type Rect,
} from '../lib/editorState.ts';
import { previewSize } from '../lib/gpuPlan.ts';
import { type HistogramStore, sampleHistogram } from '../lib/histogram.ts';
import { checkerPattern, cloneCanvas, context2d, createCanvas, releaseCanvas } from '../lib/raster.ts';
import { annotationConfig, createAnnotationNode, type RedactBase, type RedactBaseGetter } from '../lib/scene.ts';
import { appendStrokePoint, CURSORS, rgbToHex, simplifyStroke, type ToolId, type ToolOptions } from '../lib/tools.ts';

export interface CanvasHandle {
  zoomBy: (factor: number) => void;
  fit: () => void;
  actualSize: () => void;
  getCropRect: () => Rect | null;
  cancelAction: () => boolean;
  refreshCursor: () => void;
  setLive: (adjustments: Adjustments | null) => void;
  previewLayer: (id: string, style: { opacity?: number; blend?: BlendMode }) => void;
}

interface CanvasViewProps {
  doc: EditorDoc;
  activeLayerId: string;
  compare: boolean;
  histogram: HistogramStore;
  tool: ToolId;
  options: ToolOptions;
  selectedId: string | null;
  previewAngle: number;
  cropRatio: number | null;
  spaceRef: MutableRefObject<boolean>;
  onZoom: (scale: number) => void;
  onCursor: (x: number | null, y: number) => void;
  onSelect: (id: string | null) => void;
  onAddAnnotation: (annotation: Annotation) => void;
  onUpdateAnnotation: (id: string, patch: Partial<Annotation>) => void;
  onDeleteAnnotations: (ids: string[]) => void;
  onCommitRaster: (layerId: string, canvas: HTMLCanvasElement) => void;
  onPickColor: (hex: string) => void;
}

type ShapeKind = 'line' | 'arrow' | 'rect' | 'ellipse' | 'redact';

type Gesture =
  | { type: 'pan'; startX: number; startY: number; originX: number; originY: number }
  | { type: 'brush'; node: Konva.Line; points: number[] }
  | { type: 'shape'; kind: ShapeKind; node: Konva.Shape; startX: number; startY: number; endX: number; endY: number }
  | {
      type: 'erase';
      layerId: string;
      work: HTMLCanvasElement;
      ctx: CanvasRenderingContext2D;
      lastX: number;
      lastY: number;
    }
  | { type: 'eraseStrokes'; ids: Set<string> };

interface TextEdit {
  id: string | null;
  x: number;
  y: number;
  left: number;
  top: number;
  value: string;
}

const PREVIEW_CAP = 4096;
const MIN_SCALE = 0.02;
const MAX_SCALE = 64;
const FIT_PADDING = 24;

function resolveColor(host: HTMLElement, name: string, fallback: string): string {
  const probe = document.createElement('span');
  probe.style.color = `var(${name}, ${fallback})`;
  host.appendChild(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();

  return value || fallback;
}

const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

const layerNodeId = (id: string) => `ft-layer-${id}`;

interface RenderedLayer {
  node: Konva.Image;
  source: HTMLCanvasElement | null;
  adjustments: Adjustments | null;
  version: number;
  width: number;
  height: number;
}

const AnnotationShape = memo(function AnnotationShape({
  annotation,
  draggable,
  onPatch,
  getBase,
}: {
  annotation: Annotation;
  draggable: boolean;
  onPatch: (id: string, patch: Partial<Annotation>) => void;
  getBase: RedactBaseGetter;
}) {
  const config = {
    ...annotationConfig(annotation, getBase),
    draggable,
    onDragEnd: (event: Konva.KonvaEventObject<DragEvent>) =>
      onPatch(annotation.id, { x: event.target.x(), y: event.target.y() }),

    onTransformEnd: (event: Konva.KonvaEventObject<Event>) => {
      const node = event.target;
      if (annotation.kind === 'redact') {
        const width = Math.max(2, node.width() * node.scaleX());
        const height = Math.max(2, node.height() * node.scaleY());
        node.setAttrs({ width, height, scaleX: 1, scaleY: 1 });
        onPatch(annotation.id, { x: node.x(), y: node.y(), width, height, scaleX: 1, scaleY: 1 });
        return;
      }

      onPatch(annotation.id, {
        x: node.x(),
        y: node.y(),
        rotation: node.rotation(),
        scaleX: node.scaleX(),
        scaleY: node.scaleY(),
      });
    },
  };
  switch (annotation.kind) {
    case 'brush':
    case 'line':
      return <Line {...(config as Konva.LineConfig)} />;
    case 'arrow':
      return <Arrow {...(config as Konva.ArrowConfig)} />;
    case 'rect':
    case 'redact':
      return <KonvaRect {...config} />;
    case 'image':
      return <KonvaImage {...(config as unknown as Konva.ImageConfig)} />;
    case 'ellipse':
      return <Ellipse {...(config as Konva.EllipseConfig)} />;
    case 'text':
      return <KonvaText {...(config as Konva.TextConfig)} />;
  }
});

const CanvasView = forwardRef<CanvasHandle, CanvasViewProps>(function CanvasView(props, handleRef) {
  const { doc, activeLayerId, compare, tool, selectedId, previewAngle, cropRatio } = props;
  const latest = useRef(props);
  latest.current = props;

  const wrapRef = useRef<HTMLDivElement>(null);
  const checkerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage>(null);
  const uiLayerRef = useRef<Konva.Layer>(null);
  const trRef = useRef<Konva.Transformer>(null);
  const cropRectRef = useRef<Konva.Rect>(null);
  const cropTrRef = useRef<Konva.Transformer>(null);
  const dimRef = useRef<Konva.Shape>(null);
  const view = useRef({ scale: 1, x: 0, y: 0, fitMode: true });
  const gesture = useRef<Gesture | null>(null);
  const draft = useRef<Konva.Node | null>(null);
  const rafRef = useRef(0);
  const live = useRef<{ layerId: string; adjustments: Adjustments } | null>(null);
  const workRef = useRef<{ layerId: string; canvas: HTMLCanvasElement } | null>(null);
  const versions = useRef(new Map<string, number>());
  const renderers = useRef(new Map<string, PreviewRenderer>());
  const rendered = useRef(new Map<string, RenderedLayer>());
  const baseGetters = useRef(new Map<string, RedactBaseGetter>());
  const baseCache = useRef(new Map<string, { serial: number; base: RedactBase }>());
  const baseSerial = useRef(0);
  const zoomTimer = useRef(0);
  const histTimer = useRef(0);
  const cropActive = useRef(false);
  const textRef = useRef<TextEdit | null>(null);

  const [size, setSize] = useState({ width: 320, height: 320 });
  const [textEdit, setTextEdit] = useState<TextEdit | null>(null);
  const [colors, setColors] = useState({ accent: '#228be6', body: '#ffffff' });

  const setText = useCallback((next: TextEdit | null) => {
    textRef.current = next;
    setTextEdit(next);
  }, []);

  const refreshCursor = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) {
      return;
    }

    const current = latest.current;
    if (gesture.current?.type === 'pan') {
      wrap.style.cursor = 'grabbing';
    } else if (current.spaceRef.current || current.tool === 'hand') {
      wrap.style.cursor = 'grab';
    } else {
      wrap.style.cursor = CURSORS[current.tool];
    }
  }, []);

  const konvaLayer = useCallback(
    (id: string) => stageRef.current?.findOne<Konva.Layer>(`#${layerNodeId(id)}`) ?? null,
    [],
  );

  const rasterNode = useCallback(
    (id: string) => konvaLayer(id)?.findOne<Konva.Image>('.ft-raster') ?? null,
    [konvaLayer],
  );

  const objectsGroup = useCallback(
    (id: string) => konvaLayer(id)?.findOne<Konva.Group>('.ft-objects') ?? null,
    [konvaLayer],
  );
  const redrawActive = useCallback(() => konvaLayer(latest.current.activeLayerId)?.batchDraw(), [konvaLayer]);
  const shownImage = useCallback(
    (id: string) => {
      const image = rasterNode(id)?.image() as HTMLCanvasElement | undefined;
      return image && image.width > 0 ? image : null;
    },
    [rasterNode],
  );

  const computeBase = useCallback(
    (layerId: string): RedactBase | null => {
      const { doc: current } = latest.current;
      const index = current.layers.findIndex((layer) => layer.id === layerId);
      if (index < 0) {
        return null;
      }

      const own = shownImage(layerId);
      const lower = current.layers.slice(0, index).filter((layer) => layer.visible && shownImage(layer.id));
      if (!lower.length) {
        return own ? { canvas: own, width: current.width, height: current.height } : null;
      }

      const cached = baseCache.current.get(layerId);
      if (cached && cached.serial === baseSerial.current) {
        return cached.base;
      }

      const reference = own ?? (shownImage(lower[0].id) as HTMLCanvasElement);
      const canvas = createCanvas(reference.width, reference.height);
      const ctx = context2d(canvas);
      for (const layer of lower) {
        ctx.globalAlpha = layer.opacity;
        ctx.globalCompositeOperation = compositeOperation(layer.blend);
        ctx.drawImage(shownImage(layer.id) as HTMLCanvasElement, 0, 0, canvas.width, canvas.height);
      }

      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      if (own) {
        ctx.drawImage(own, 0, 0, canvas.width, canvas.height);
      }
      if (cached) {
        releaseCanvas(cached.base.canvas);
      }
      const base = { canvas, width: current.width, height: current.height };
      baseCache.current.set(layerId, { serial: baseSerial.current, base });

      return base;
    },
    [shownImage],
  );

  const getBaseFor = useCallback(
    (layerId: string): RedactBaseGetter => {
      let getter = baseGetters.current.get(layerId);
      if (!getter) {
        getter = () => computeBase(layerId);
        baseGetters.current.set(layerId, getter);
      }

      return getter;
    },
    [computeBase],
  );

  const scheduleHistogram = useCallback(() => {
    if (histTimer.current || !latest.current.histogram.active()) {
      return;
    }

    histTimer.current = window.setTimeout(() => {
      histTimer.current = 0;
      const image = shownImage(latest.current.activeLayerId);
      latest.current.histogram.set(image ? sampleHistogram(image) : null);
    }, 120);
  }, [shownImage]);

  useEffect(() => {
    const store = latest.current.histogram;
    store.refresh = scheduleHistogram;

    return () => {
      if (store.refresh === scheduleHistogram) {
        store.refresh = null;
      }
    };
  }, [scheduleHistogram]);

  const recache = useCallback(() => {
    if (!stageRef.current) {
      return;
    }

    const { doc: current, compare: comparing } = latest.current;
    const size = previewSize(
      current.width,
      current.height,
      view.current.scale,
      window.devicePixelRatio || 1,
      PREVIEW_CAP,
    );
    const present = new Set<string>();
    for (const layer of current.layers) {
      present.add(layer.id);
      const node = rasterNode(layer.id);
      if (!node) {
        continue;
      }

      const work = workRef.current?.layerId === layer.id ? workRef.current.canvas : null;
      const source = work ?? layer.raster;
      const liveAdjustments = live.current?.layerId === layer.id ? live.current.adjustments : null;
      const wanted = comparing ? null : (liveAdjustments ?? layer.adjustments);
      const adjustments = source && wanted && adjustmentsActive(wanted) ? wanted : null;
      const version = versions.current.get(layer.id) ?? 0;
      const last = rendered.current.get(layer.id);
      if (
        last &&
        last.node === node &&
        last.source === source &&
        last.adjustments === adjustments &&
        last.version === version &&
        (!adjustments || (last.width === size.width && last.height === size.height))
      ) {
        continue;
      }

      if (!source) {
        node.image(undefined);
      } else if (!adjustments) {
        node.image(source);
      } else {
        let renderer = renderers.current.get(layer.id);
        if (!renderer) {
          renderer = new PreviewRenderer();
          renderers.current.set(layer.id, renderer);
        }

        node.image(renderer.render(source, version, adjustments, size));
      }

      rendered.current.set(layer.id, { node, source, adjustments, version, width: size.width, height: size.height });
      node.getLayer()?.batchDraw();
    }

    for (const [id, renderer] of renderers.current) {
      if (present.has(id)) {
        continue;
      }

      renderer.dispose();
      renderers.current.delete(id);
    }

    for (const id of rendered.current.keys()) {
      if (!present.has(id)) {
        rendered.current.delete(id);
      }
    }

    for (const [id, cached] of baseCache.current) {
      if (present.has(id)) {
        continue;
      }

      releaseCanvas(cached.base.canvas);
      baseCache.current.delete(id);
    }

    baseSerial.current += 1;
    scheduleHistogram();
  }, [rasterNode, scheduleHistogram]);

  const scheduleRecache = useCallback(() => {
    if (rafRef.current) {
      return;
    }

    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      recache();
    });
  }, [recache]);

  const scheduleZoomRecache = useCallback(() => {
    if (zoomTimer.current) {
      window.clearTimeout(zoomTimer.current);
    }
    zoomTimer.current = window.setTimeout(() => {
      zoomTimer.current = 0;
      recache();
    }, 160);
  }, [recache]);

  const setLive = useCallback(
    (adjustments: Adjustments | null) => {
      live.current = adjustments ? { layerId: latest.current.activeLayerId, adjustments } : null;
      scheduleRecache();
    },
    [scheduleRecache],
  );

  const styleLayer = useCallback(
    (id: string, style: { opacity?: number; blend?: BlendMode }) => {
      const canvas = konvaLayer(id)?.getNativeCanvasElement();
      if (!canvas) {
        return;
      }

      if (style.opacity !== undefined) {
        canvas.style.opacity = String(style.opacity);
      }
      if (style.blend !== undefined) {
        canvas.style.mixBlendMode = style.blend;
      }
    },
    [konvaLayer],
  );

  const closeText = useCallback(
    (commit: boolean) => {
      const edit = textRef.current;
      if (!edit) {
        return;
      }

      setText(null);
      const current = latest.current;
      if (edit.id) {
        stageRef.current?.findOne(`#${edit.id}`)?.visible(true);
      }
      stageRef.current?.batchDraw();
      if (!commit) {
        return;
      }

      const value = edit.value;
      if (edit.id) {
        if (value.trim()) {
          current.onUpdateAnnotation(edit.id, { text: value });
        } else {
          current.onDeleteAnnotations([edit.id]);
        }
      } else if (value.trim()) {
        current.onAddAnnotation(
          createAnnotation('text', {
            x: edit.x,
            y: edit.y,
            text: value,
            fontSize: current.options.fontSize,
            bold: current.options.bold,
            stroke: current.options.color,
            opacity: current.options.opacity / 100,
          }),
        );
      }
    },
    [setText],
  );

  const applyView = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) {
      return;
    }

    const v = view.current;
    stage.scale({ x: v.scale, y: v.scale });
    stage.position({ x: v.x, y: v.y });
    stage.batchDraw();
    const checker = checkerRef.current;
    if (checker) {
      const { doc: current } = latest.current;
      checker.style.left = `${v.x}px`;
      checker.style.top = `${v.y}px`;
      checker.style.width = `${current.width * v.scale}px`;
      checker.style.height = `${current.height * v.scale}px`;
    }

    for (const layer of latest.current.doc.layers) konvaLayer(layer.id)?.imageSmoothingEnabled(v.scale < 3);
    latest.current.onZoom(v.scale);
    if (textRef.current) {
      closeText(true);
    }
    scheduleZoomRecache();
  }, [closeText, konvaLayer, scheduleZoomRecache]);

  const fit = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) {
      return;
    }

    const { doc: current } = latest.current;
    const availableWidth = Math.max(40, wrap.clientWidth - FIT_PADDING * 2);
    const availableHeight = Math.max(40, wrap.clientHeight - FIT_PADDING * 2);
    const scale = clampScale(Math.min(availableWidth / current.width, availableHeight / current.height, 4));
    view.current = {
      scale,
      x: (wrap.clientWidth - current.width * scale) / 2,
      y: (wrap.clientHeight - current.height * scale) / 2,
      fitMode: true,
    };
    applyView();
  }, [applyView]);

  const zoomAt = useCallback(
    (factor: number, cx: number, cy: number) => {
      const v = view.current;
      const next = clampScale(v.scale * factor);
      const ratio = next / v.scale;
      view.current = { scale: next, x: cx - (cx - v.x) * ratio, y: cy - (cy - v.y) * ratio, fitMode: false };
      applyView();
    },
    [applyView],
  );

  const zoomCenter = useCallback(
    (factor: number) => {
      const wrap = wrapRef.current;
      if (wrap) {
        zoomAt(factor, wrap.clientWidth / 2, wrap.clientHeight / 2);
      }
    },
    [zoomAt],
  );

  const actualSize = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) {
      return;
    }

    const { doc: current } = latest.current;
    view.current = {
      scale: 1,
      x: (wrap.clientWidth - current.width) / 2,
      y: (wrap.clientHeight - current.height) / 2,
      fitMode: false,
    };
    applyView();
  }, [applyView]);

  const cropRect = useCallback((): Rect | null => {
    const node = cropRectRef.current;
    const { doc: current } = latest.current;
    if (!node || !cropActive.current) {
      return null;
    }

    return normalizeRect(
      { x: node.x(), y: node.y(), width: node.width() * node.scaleX(), height: node.height() * node.scaleY() },
      current.width,
      current.height,
    );
  }, []);

  const cancelAction = useCallback((): boolean => {
    let cancelled = false;
    const active = gesture.current;
    if (textRef.current) {
      closeText(false);
      cancelled = true;
    }
    if (active) {
      gesture.current = null;
      cancelled = true;
      if (active.type === 'brush' || active.type === 'shape') {
        active.node.destroy();
        draft.current = null;
      }
      if (active.type === 'erase') {
        workRef.current = null;
        scheduleRecache();
      }
      if (active.type === 'eraseStrokes') {
        for (const id of active.ids) stageRef.current?.findOne(`#${id}`)?.visible(true);
      }

      stageRef.current?.batchDraw();
      refreshCursor();
    }

    return cancelled;
  }, [closeText, refreshCursor, scheduleRecache]);

  useImperativeHandle(
    handleRef,
    () => ({
      zoomBy: zoomCenter,
      fit,
      actualSize,
      getCropRect: cropRect,
      cancelAction,
      refreshCursor,
      setLive,
      previewLayer: styleLayer,
    }),
    [zoomCenter, fit, actualSize, cropRect, cancelAction, refreshCursor, setLive, styleLayer],
  );

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) {
      return;
    }

    setSize({ width: wrap.clientWidth, height: wrap.clientHeight });
    setColors({
      accent: resolveColor(wrap, '--mantine-primary-color-filled', '#228be6'),
      body: resolveColor(wrap, '--mantine-color-body', '#ffffff'),
    });
    const observer = new ResizeObserver(() => setSize({ width: wrap.clientWidth, height: wrap.clientHeight }));
    observer.observe(wrap);

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    void size;
    if (view.current.fitMode) {
      fit();
    } else {
      applyView();
    }
  }, [size, fit, applyView]);

  useEffect(() => {
    void doc.width;
    void doc.height;
    fit();
  }, [doc.width, doc.height, fit]);

  useLayoutEffect(() => {
    void compare;
    live.current = null;
    workRef.current = null;
    for (const layer of doc.layers) {
      styleLayer(layer.id, { opacity: layer.opacity, blend: layer.blend });
      konvaLayer(layer.id)?.imageSmoothingEnabled(view.current.scale < 3);
    }

    recache();
  }, [doc.layers, compare, recache, styleLayer, konvaLayer]);

  useEffect(() => {
    void activeLayerId;
    scheduleHistogram();
  }, [activeLayerId, scheduleHistogram]);

  useEffect(
    () => () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
      }
      if (zoomTimer.current) {
        window.clearTimeout(zoomTimer.current);
      }
      if (histTimer.current) {
        window.clearTimeout(histTimer.current);
      }
      for (const renderer of renderers.current.values()) renderer.dispose();
      renderers.current.clear();
      for (const cached of baseCache.current.values()) releaseCanvas(cached.base.canvas);
      baseCache.current.clear();
    },
    [],
  );

  useLayoutEffect(() => {
    void doc.layers;
    if (draft.current) {
      draft.current.destroy();
      draft.current = null;
    }
  }, [doc.layers]);

  useEffect(() => {
    void tool;
    refreshCursor();
  }, [tool, refreshCursor]);

  useEffect(() => {
    if (tool !== 'text') {
      closeText(true);
    }
  }, [tool, closeText]);

  useEffect(() => {
    const transformer = trRef.current;
    if (!transformer) {
      return;
    }

    const found = tool === 'select' && selectedId ? stageRef.current?.findOne(`#${selectedId}`) : null;
    const node = found?.isVisible() ? found : null;
    const target = layerOfAnnotation(doc, selectedId)?.annotations.find((item) => item.id === selectedId);
    transformer.nodes(node ? [node] : []);
    transformer.enabledAnchors(
      target?.kind === 'text'
        ? ['top-left', 'top-right', 'bottom-left', 'bottom-right']
        : [
            'top-left',
            'top-center',
            'top-right',
            'middle-left',
            'middle-right',
            'bottom-left',
            'bottom-center',
            'bottom-right',
          ],
    );
    transformer.keepRatio(target?.kind === 'text' || target?.kind === 'image');
    transformer.rotateEnabled(target?.kind !== 'redact');
    transformer.getLayer()?.batchDraw();
  }, [selectedId, tool, doc]);

  useEffect(() => {
    const rectNode = cropRectRef.current;
    const transformer = cropTrRef.current;
    if (!rectNode || !transformer) {
      return;
    }
    if (tool !== 'crop') {
      cropActive.current = false;
      transformer.nodes([]);
      uiLayerRef.current?.batchDraw();
      return;
    }

    const target = cropRatio === null ? null : cropRatio;
    const existing = cropActive.current
      ? {
          x: rectNode.x(),
          y: rectNode.y(),
          width: rectNode.width() * rectNode.scaleX(),
          height: rectNode.height() * rectNode.scaleY(),
        }
      : null;
    const next = fitAspect(doc.width, doc.height, target, existing);
    rectNode.setAttrs({ x: next.x, y: next.y, width: next.width, height: next.height, scaleX: 1, scaleY: 1 });
    cropActive.current = true;
    transformer.nodes([rectNode]);
    uiLayerRef.current?.batchDraw();
  }, [tool, cropRatio, doc.width, doc.height, doc.layers]);

  useEffect(() => {
    void previewAngle;
    const angle = tool === 'straighten' ? previewAngle : 0;
    for (const { id } of doc.layers) {
      konvaLayer(id)?.setAttrs({
        x: doc.width / 2,
        y: doc.height / 2,
        offsetX: doc.width / 2,
        offsetY: doc.height / 2,
        rotation: angle,
      });
    }

    stageRef.current?.batchDraw();
  }, [tool, previewAngle, doc.width, doc.height, doc.layers, konvaLayer]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) {
      return;
    }

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = wrap.getBoundingClientRect();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      const factor = Math.exp(-delta * (event.ctrlKey || event.metaKey ? 0.01 : 0.0018));
      zoomAt(factor, event.clientX - rect.left, event.clientY - rect.top);
    };
    wrap.addEventListener('wheel', onWheel, { passive: false });

    return () => wrap.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) {
      return;
    }

    const toImage = (event: { clientX: number; clientY: number }) => {
      const rect = wrap.getBoundingClientRect();
      const v = view.current;
      const sx = event.clientX - rect.left;
      const sy = event.clientY - rect.top;
      return { sx, sy, x: (sx - v.x) / v.scale, y: (sy - v.y) / v.scale };
    };

    const hitNode = (sx: number, sy: number): Konva.Node | null => {
      const stage = stageRef.current;
      return stage ? (stage.getIntersection({ x: sx, y: sy }) ?? null) : null;
    };

    const annotationOf = (node: Konva.Node | null): Konva.Node | null => {
      if (!node || !/^a\d+$/.test(node.id())) {
        return null;
      }

      return node.findAncestor('.ft-objects') ? node : null;
    };

    const isTransformerPart = (node: Konva.Node | null) => {
      let current: Konva.Node | null = node;
      while (current) {
        if (current.getClassName() === 'Transformer') {
          return true;
        }

        current = current.getParent();
      }

      return false;
    };

    const sampleColor = (sx: number, sy: number) => {
      const probe = createCanvas(1, 1);
      const ctx = context2d(probe);
      for (const layer of latest.current.doc.layers) {
        const node = layer.visible ? konvaLayer(layer.id) : null;
        if (!node) {
          continue;
        }

        node.draw();
        const ratio = node.getCanvas().getPixelRatio();
        ctx.globalAlpha = layer.opacity;
        ctx.globalCompositeOperation = compositeOperation(layer.blend);
        ctx.drawImage(node.getNativeCanvasElement(), Math.round(sx * ratio), Math.round(sy * ratio), 1, 1, 0, 0, 1, 1);
      }

      const data = ctx.getImageData(0, 0, 1, 1).data;
      releaseCanvas(probe);

      return data[3] === 0 ? null : rgbToHex(data[0], data[1], data[2]);
    };

    const eraseSegment = (g: Extract<Gesture, { type: 'erase' }>, x: number, y: number) => {
      const size = latest.current.options.eraserSize;
      g.ctx.globalCompositeOperation = 'destination-out';
      g.ctx.strokeStyle = '#000';
      g.ctx.lineWidth = size;
      g.ctx.lineCap = 'round';
      g.ctx.lineJoin = 'round';
      g.ctx.beginPath();
      g.ctx.moveTo(g.lastX, g.lastY);
      g.ctx.lineTo(x, y);
      g.ctx.stroke();
      g.lastX = x;
      g.lastY = y;
      versions.current.set(g.layerId, (versions.current.get(g.layerId) ?? 0) + 1);
      scheduleRecache();
    };

    const eraseStrokesAt = (g: Extract<Gesture, { type: 'eraseStrokes' }>, sx: number, sy: number) => {
      const node = annotationOf(hitNode(sx, sy));
      if (!node || node.getLayer()?.id() !== layerNodeId(latest.current.activeLayerId)) {
        return;
      }

      g.ids.add(node.id());
      node.visible(false);
      redrawActive();
    };

    const shapeGeometry = (g: Extract<Gesture, { type: 'shape' }>) => {
      const dx = g.endX - g.startX;
      const dy = g.endY - g.startY;
      return { dx, dy };
    };

    const updateShape = (g: Extract<Gesture, { type: 'shape' }>, x: number, y: number, shift: boolean) => {
      let dx = x - g.startX;
      let dy = y - g.startY;
      if (shift) {
        if (g.kind === 'line' || g.kind === 'arrow') {
          const step = Math.PI / 4;
          const angle = Math.round(Math.atan2(dy, dx) / step) * step;
          const length = Math.hypot(dx, dy);
          dx = Math.cos(angle) * length;
          dy = Math.sin(angle) * length;
        } else {
          const side = Math.max(Math.abs(dx), Math.abs(dy));
          dx = Math.sign(dx || 1) * side;
          dy = Math.sign(dy || 1) * side;
        }
      }

      g.endX = g.startX + dx;
      g.endY = g.startY + dy;
      if (g.kind === 'line' || g.kind === 'arrow') {
        (g.node as Konva.Line).points([0, 0, dx, dy]);
      } else if (g.kind === 'rect' || g.kind === 'redact') {
        g.node.setAttrs({
          x: Math.min(g.startX, g.endX),
          y: Math.min(g.startY, g.endY),
          width: Math.abs(dx),
          height: Math.abs(dy),
        });
      } else {
        g.node.setAttrs({
          x: (g.startX + g.endX) / 2,
          y: (g.startY + g.endY) / 2,
          radiusX: Math.abs(dx) / 2,
          radiusY: Math.abs(dy) / 2,
        });
      }

      redrawActive();
    };

    const finishShape = (g: Extract<Gesture, { type: 'shape' }>): boolean => {
      const { options, onAddAnnotation } = latest.current;
      const { dx, dy } = shapeGeometry(g);
      const common = {
        stroke: options.color,
        strokeWidth: options.strokeWidth,
        opacity: options.opacity / 100,
        dashed: options.dashed,
      };
      if (g.kind === 'line' || g.kind === 'arrow') {
        if (Math.hypot(dx, dy) < 2) {
          return false;
        }

        onAddAnnotation(createAnnotation(g.kind, { ...common, x: g.startX, y: g.startY, points: [0, 0, dx, dy] }));

        return true;
      }
      if (Math.abs(dx) < 2 || Math.abs(dy) < 2) {
        return false;
      }
      if (g.kind === 'redact') {
        onAddAnnotation(
          createAnnotation('redact', {
            x: Math.min(g.startX, g.endX),
            y: Math.min(g.startY, g.endY),
            width: Math.abs(dx),
            height: Math.abs(dy),
            redactMode: options.redactMode,
            amount: options.redactAmount,
          }),
        );
        return true;
      }
      if (g.kind === 'rect') {
        onAddAnnotation(
          createAnnotation('rect', {
            ...common,
            cornerRadius: options.cornerRadius,
            fill: options.fill,
            x: Math.min(g.startX, g.endX),
            y: Math.min(g.startY, g.endY),
            width: Math.abs(dx),
            height: Math.abs(dy),
          }),
        );
        return true;
      }

      onAddAnnotation(
        createAnnotation('ellipse', {
          ...common,
          fill: options.fill,
          x: (g.startX + g.endX) / 2,
          y: (g.startY + g.endY) / 2,
          width: Math.abs(dx),
          height: Math.abs(dy),
        }),
      );

      return true;
    };

    const onPointerDown = (event: PointerEvent) => {
      const current = latest.current;
      if (textRef.current) {
        closeText(true);
        return;
      }

      const panning =
        event.button === 1 || (event.button === 0 && (current.spaceRef.current || current.tool === 'hand'));
      if (panning) {
        event.preventDefault();
        wrap.setPointerCapture(event.pointerId);
        view.current.fitMode = false;
        gesture.current = {
          type: 'pan',
          startX: event.clientX,
          startY: event.clientY,
          originX: view.current.x,
          originY: view.current.y,
        };
        refreshCursor();
        return;
      }
      if (event.button !== 0) {
        return;
      }

      const point = toImage(event);
      const { options } = current;

      switch (current.tool) {
        case 'brush': {
          wrap.setPointerCapture(event.pointerId);
          const points = [point.x, point.y, point.x, point.y];
          const node = createAnnotationNode(
            createAnnotation('brush', {
              points,
              stroke: options.color,
              strokeWidth: options.brushSize,
              opacity: options.opacity / 100,
            }),
          ) as Konva.Line;
          node.listening(false);
          objectsGroup(current.activeLayerId)?.add(node);
          draft.current = node;
          gesture.current = { type: 'brush', node, points };
          redrawActive();
          break;
        }
        case 'line':
        case 'arrow':
        case 'rect':
        case 'redact':
        case 'ellipse': {
          wrap.setPointerCapture(event.pointerId);
          const node = createAnnotationNode(
            createAnnotation(current.tool, {
              x: point.x,
              y: point.y,
              points: [0, 0, 0, 0],
              stroke: options.color,
              strokeWidth: options.strokeWidth,
              opacity: current.tool === 'redact' ? 1 : options.opacity / 100,
              fill: options.fill,
              dashed: options.dashed,
              cornerRadius: options.cornerRadius,
              redactMode: options.redactMode,
              amount: options.redactAmount,
              width: 0,
              height: 0,
            }),
            getBaseFor(current.activeLayerId),
          );
          node.listening(false);
          objectsGroup(current.activeLayerId)?.add(node);
          draft.current = node;
          gesture.current = {
            type: 'shape',
            kind: current.tool,
            node,
            startX: point.x,
            startY: point.y,
            endX: point.x,
            endY: point.y,
          };
          break;
        }
        case 'eraser': {
          wrap.setPointerCapture(event.pointerId);
          if (options.eraseTarget === 'strokes') {
            const g: Gesture = { type: 'eraseStrokes', ids: new Set() };
            gesture.current = g;
            eraseStrokesAt(g, point.sx, point.sy);
          } else {
            const layerId = current.activeLayerId;
            const raster = findLayer(current.doc, layerId)?.raster;
            if (!raster) {
              break;
            }

            const work = cloneCanvas(raster);
            const ctx = context2d(work);
            workRef.current = { layerId, canvas: work };
            const g: Extract<Gesture, { type: 'erase' }> = {
              type: 'erase',
              layerId,
              work,
              ctx,
              lastX: point.x,
              lastY: point.y,
            };
            gesture.current = g;
            eraseSegment(g, point.x, point.y);
          }
          break;
        }
        case 'text': {
          setText({ id: null, x: point.x, y: point.y, left: point.sx, top: point.sy, value: '' });
          event.preventDefault();
          break;
        }
        case 'eyedropper': {
          const hex = sampleColor(point.sx, point.sy);
          if (hex) {
            current.onPickColor(hex);
          }
          break;
        }
        case 'select': {
          const hit = hitNode(point.sx, point.sy);
          if (isTransformerPart(hit)) {
            break;
          }

          const node = annotationOf(hit);
          current.onSelect(node ? node.id() : null);
          break;
        }
        default:
          break;
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      const point = toImage(event);
      latest.current.onCursor(point.x, point.y);
      const g = gesture.current;
      if (!g) {
        return;
      }
      if (g.type === 'pan') {
        view.current.x = g.originX + event.clientX - g.startX;
        view.current.y = g.originY + event.clientY - g.startY;
        applyView();
        return;
      }

      if (g.type === 'brush') {
        const events = event.getCoalescedEvents?.() ?? [];
        const samples = events.length ? events : [event];
        let added = false;
        for (const sample of samples) {
          const p = toImage(sample);
          if (appendStrokePoint(g.points, p.x, p.y, view.current.scale)) {
            added = true;
          }
        }
        if (added) {
          g.node.points(g.points);
          redrawActive();
        }
      } else if (g.type === 'shape') {
        updateShape(g, point.x, point.y, event.shiftKey);
      } else if (g.type === 'erase') {
        eraseSegment(g, point.x, point.y);
      } else if (g.type === 'eraseStrokes') {
        eraseStrokesAt(g, point.sx, point.sy);
      }
    };

    const onPointerUp = (event: PointerEvent) => {
      const g = gesture.current;
      if (!g) {
        return;
      }

      gesture.current = null;
      if (wrap.hasPointerCapture(event.pointerId)) {
        wrap.releasePointerCapture(event.pointerId);
      }
      const current = latest.current;
      if (g.type === 'pan') {
        refreshCursor();
      } else if (g.type === 'brush') {
        current.onAddAnnotation(
          createAnnotation('brush', {
            points: simplifyStroke(g.points, 0.35 / view.current.scale),
            stroke: current.options.color,
            strokeWidth: current.options.brushSize,
            opacity: current.options.opacity / 100,
          }),
        );
      } else if (g.type === 'shape') {
        if (!finishShape(g)) {
          g.node.destroy();
          draft.current = null;
          redrawActive();
        }
      } else if (g.type === 'erase') {
        current.onCommitRaster(g.layerId, g.work);
      } else if (g.type === 'eraseStrokes') {
        if (g.ids.size) {
          current.onDeleteAnnotations([...g.ids]);
        }
      }
    };

    const onLeave = () => latest.current.onCursor(null, 0);

    const onDoubleClick = (event: MouseEvent) => {
      if (latest.current.tool !== 'select') {
        return;
      }

      const point = toImage(event);
      const node = annotationOf(hitNode(point.sx, point.sy));
      const id = node?.id() ?? null;
      const annotation = layerOfAnnotation(latest.current.doc, id)?.annotations.find((item) => item.id === id);
      if (!node || !annotation || annotation.kind !== 'text') {
        return;
      }

      const v = view.current;
      node.visible(false);
      node.getLayer()?.batchDraw();
      setText({
        id: annotation.id,
        x: annotation.x,
        y: annotation.y,
        left: v.x + annotation.x * v.scale,
        top: v.y + annotation.y * v.scale,
        value: annotation.text,
      });
    };

    wrap.addEventListener('pointerdown', onPointerDown);
    wrap.addEventListener('pointermove', onPointerMove);
    wrap.addEventListener('pointerup', onPointerUp);
    wrap.addEventListener('pointercancel', onPointerUp);
    wrap.addEventListener('pointerleave', onLeave);
    wrap.addEventListener('dblclick', onDoubleClick);
    wrap.addEventListener('auxclick', (event) => event.preventDefault());

    return () => {
      wrap.removeEventListener('pointerdown', onPointerDown);
      wrap.removeEventListener('pointermove', onPointerMove);
      wrap.removeEventListener('pointerup', onPointerUp);
      wrap.removeEventListener('pointercancel', onPointerUp);
      wrap.removeEventListener('pointerleave', onLeave);
      wrap.removeEventListener('dblclick', onDoubleClick);
    };
  }, [
    applyView,
    closeText,
    refreshCursor,
    scheduleRecache,
    setText,
    konvaLayer,
    objectsGroup,
    redrawActive,
    getBaseFor,
  ]);

  const patchAnnotation = useCallback(
    (id: string, patch: Partial<Annotation>) => latest.current.onUpdateAnnotation(id, patch),
    [],
  );

  const redrawUi = () => uiLayerRef.current?.batchDraw();

  const dragCrop = (position: { x: number; y: number }) => {
    const node = cropRectRef.current;
    if (!node) {
      return position;
    }

    const v = view.current;
    const { doc: current } = latest.current;
    const width = node.width() * node.scaleX();
    const height = node.height() * node.scaleY();
    const x = Math.min(Math.max(0, (position.x - v.x) / v.scale), current.width - width);
    const y = Math.min(Math.max(0, (position.y - v.y) / v.scale), current.height - height);
    return { x: x * v.scale + v.x, y: y * v.scale + v.y };
  };

  const boundCrop = (
    before: { x: number; y: number; width: number; height: number; rotation: number },
    after: { x: number; y: number; width: number; height: number; rotation: number },
  ) => {
    const v = view.current;
    const { doc: current } = latest.current;
    const slack = 0.5;
    if (after.width < 8 || after.height < 8) {
      return before;
    }
    if (
      after.x < v.x - slack ||
      after.y < v.y - slack ||
      after.x + after.width > v.x + current.width * v.scale + slack ||
      after.y + after.height > v.y + current.height * v.scale + slack
    ) {
      return before;
    }

    return after;
  };

  const normalizeCrop = () => {
    const node = cropRectRef.current;
    if (!node) {
      return;
    }

    node.setAttrs({
      width: Math.max(1, node.width() * node.scaleX()),
      height: Math.max(1, node.height() * node.scaleY()),
      scaleX: 1,
      scaleY: 1,
    });
    redrawUi();
  };

  const drawDim = (ctx: Konva.Context) => {
    const node = cropRectRef.current;
    const { doc: current } = latest.current;
    if (!node) {
      return;
    }

    const x = node.x();
    const y = node.y();
    const w = node.width() * node.scaleX();
    const h = node.height() * node.scaleY();
    ctx.beginPath();
    ctx.rect(0, 0, current.width, current.height);
    ctx.rect(x, y, w, h);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fill('evenodd');
    ctx.beginPath();
    for (let i = 1; i < 3; i++) {
      ctx.moveTo(x + (w * i) / 3, y);
      ctx.lineTo(x + (w * i) / 3, y + h);
      ctx.moveTo(x, y + (h * i) / 3);
      ctx.lineTo(x + w, y + (h * i) / 3);
    }

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 1 / view.current.scale;
    ctx.stroke();
  };

  const interactive = tool === 'select' || tool === 'eraser';

  return (
    <div ref={wrapRef} className='ft-image-canvas' data-tool={tool}>
      <div
        ref={checkerRef}
        className='ft-image-checker'
        style={{ backgroundImage: `url(${checkerPattern()})`, backgroundSize: '16px 16px' }}
      />
      <div className='ft-image-stage'>
        <Stage ref={stageRef} width={size.width} height={size.height}>
          {doc.layers.map((layer) => (
            <Layer
              key={layer.id}
              id={layerNodeId(layer.id)}
              visible={layer.visible}
              listening={interactive && layer.visible}
            >
              <KonvaImage
                name='ft-raster'
                image={undefined}
                x={0}
                y={0}
                width={doc.width}
                height={doc.height}
                listening={false}
                perfectDrawEnabled={false}
              />
              <Group name='ft-objects' visible={!compare}>
                {layer.annotations.map((annotation) => (
                  <AnnotationShape
                    key={annotation.id}
                    annotation={annotation}
                    draggable={tool === 'select'}
                    onPatch={patchAnnotation}
                    getBase={getBaseFor(layer.id)}
                  />
                ))}
              </Group>
            </Layer>
          ))}
          <Layer ref={uiLayerRef} listening={tool === 'crop' || tool === 'select'}>
            <Transformer
              ref={trRef}
              rotateEnabled
              flipEnabled={false}
              ignoreStroke
              anchorSize={9}
              anchorCornerRadius={0}
              borderStroke={colors.accent}
              anchorStroke={colors.accent}
              anchorFill={colors.body}
              rotationSnaps={[0, 45, 90, 135, 180, 225, 270, 315]}
              rotationSnapTolerance={4}
              boundBoxFunc={(before, after) => (after.width < 4 || after.height < 4 ? before : after)}
            />
            <Shape ref={dimRef} listening={false} visible={tool === 'crop'} sceneFunc={drawDim} />
            <KonvaRect
              ref={cropRectRef}
              visible={tool === 'crop'}
              draggable
              fill='transparent'
              stroke='#ffffff'
              strokeWidth={1}
              strokeScaleEnabled={false}
              dragBoundFunc={dragCrop}
              onDragMove={redrawUi}
              onTransform={normalizeCrop}
            />
            <Transformer
              ref={cropTrRef}
              visible={tool === 'crop'}
              rotateEnabled={false}
              flipEnabled={false}
              keepRatio={cropRatio !== null}
              enabledAnchors={cropRatio === null ? undefined : ['top-left', 'top-right', 'bottom-left', 'bottom-right']}
              anchorSize={11}
              anchorCornerRadius={0}
              borderStroke={colors.accent}
              anchorStroke={colors.accent}
              anchorFill={colors.body}
              boundBoxFunc={boundCrop}
            />
          </Layer>
        </Stage>
      </div>
      {textEdit && (
        <div className='ft-image-text-edit' style={{ left: textEdit.left, top: textEdit.top }}>
          <TextInput
            autoFocus
            size='xs'
            value={textEdit.value}
            onChange={(event) => {
              const value = event.currentTarget.value;
              const next = textRef.current ? { ...textRef.current, value } : null;
              setText(next);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                closeText(true);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                closeText(false);
              }
            }}
            onBlur={() => closeText(true)}
          />
        </div>
      )}
    </div>
  );
});

export default memo(CanvasView);
