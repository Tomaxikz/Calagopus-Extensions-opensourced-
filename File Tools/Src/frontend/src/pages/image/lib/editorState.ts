export type AnnotationKind = 'brush' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'redact' | 'image';

export type RedactMode = 'blur' | 'pixelate';

export interface Annotation {
  id: string;
  kind: AnnotationKind;
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  stroke: string;
  strokeWidth: number;
  opacity: number;
  fill: boolean;
  points: number[];
  width: number;
  height: number;
  text: string;
  fontSize: number;
  bold: boolean;
  cornerRadius: number;
  dashed: boolean;
  redactMode: RedactMode;
  amount: number;
  source: HTMLCanvasElement | null;
}

export const EFFECT_IDS = ['grayscale', 'sepia', 'invert', 'posterize', 'solarize', 'emboss', 'threshold'] as const;
export type EffectId = (typeof EFFECT_IDS)[number];

export const ADJUSTMENT_KEYS = [
  'brightness',
  'contrast',
  'exposure',
  'saturation',
  'hue',
  'temperature',
  'tint',
  'vibrance',
  'highlights',
  'shadows',
  'sharpen',
  'blur',
  'noise',
  'vignette',
  'pixelate',
  'levelsBlack',
  'levelsWhite',
  'gamma',
] as const;
export type AdjustmentKey = (typeof ADJUSTMENT_KEYS)[number];

export type Adjustments = Record<AdjustmentKey, number> & { effects: EffectId[] };

export interface AdjustmentRange {
  min: number;
  max: number;
  step: number;
}

export const ADJUSTMENT_RANGES: Record<AdjustmentKey, AdjustmentRange> = {
  brightness: { min: -100, max: 100, step: 1 },
  contrast: { min: -100, max: 100, step: 1 },
  exposure: { min: -100, max: 100, step: 1 },
  saturation: { min: -100, max: 100, step: 1 },
  hue: { min: -180, max: 180, step: 1 },
  temperature: { min: -100, max: 100, step: 1 },
  tint: { min: -100, max: 100, step: 1 },
  vibrance: { min: -100, max: 100, step: 1 },
  highlights: { min: -100, max: 100, step: 1 },
  shadows: { min: -100, max: 100, step: 1 },
  sharpen: { min: 0, max: 100, step: 1 },
  blur: { min: 0, max: 40, step: 1 },
  noise: { min: 0, max: 100, step: 1 },
  vignette: { min: 0, max: 100, step: 1 },
  pixelate: { min: 0, max: 64, step: 1 },
  levelsBlack: { min: 0, max: 254, step: 1 },
  levelsWhite: { min: 1, max: 255, step: 1 },
  gamma: { min: 10, max: 300, step: 1 },
};

export const ADJUSTMENT_DEFAULTS: Record<AdjustmentKey, number> = {
  brightness: 0,
  contrast: 0,
  exposure: 0,
  saturation: 0,
  hue: 0,
  temperature: 0,
  tint: 0,
  vibrance: 0,
  highlights: 0,
  shadows: 0,
  sharpen: 0,
  blur: 0,
  noise: 0,
  vignette: 0,
  pixelate: 0,
  levelsBlack: 0,
  levelsWhite: 255,
  gamma: 100,
};

export const BLEND_MODES = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
] as const;
export type BlendMode = (typeof BLEND_MODES)[number];

export const compositeOperation = (blend: BlendMode): GlobalCompositeOperation =>
  blend === 'normal' ? 'source-over' : blend;

export interface ImageLayer {
  id: string;
  name: string;
  raster: HTMLCanvasElement | null;
  visible: boolean;
  opacity: number;
  blend: BlendMode;
  annotations: Annotation[];
  adjustments: Adjustments;
}

export interface EditorDoc {
  width: number;
  height: number;
  layers: ImageLayer[];
}

export function defaultAdjustments(): Adjustments {
  const base = {} as Adjustments;
  for (const key of ADJUSTMENT_KEYS) base[key] = ADJUSTMENT_DEFAULTS[key];
  base.effects = [];

  return base;
}

export function adjustmentsActive(adjustments: Adjustments): boolean {
  return adjustments.effects.length > 0 || ADJUSTMENT_KEYS.some((key) => adjustments[key] !== ADJUSTMENT_DEFAULTS[key]);
}

let layerCounter = 0;

export function createLayer(name: string, patch: Partial<Omit<ImageLayer, 'id'>> = {}): ImageLayer {
  layerCounter += 1;
  return {
    id: `l${layerCounter}`,
    name,
    raster: null,
    visible: true,
    opacity: 1,
    blend: 'normal',
    annotations: [],
    adjustments: defaultAdjustments(),
    ...patch,
  };
}

export function createDoc(raster: HTMLCanvasElement, name = 'Background'): EditorDoc {
  return { width: raster.width, height: raster.height, layers: [createLayer(name, { raster })] };
}

export function findLayer(doc: EditorDoc, id: string | null): ImageLayer | undefined {
  return id === null ? undefined : doc.layers.find((layer) => layer.id === id);
}

export function layerOfAnnotation(doc: EditorDoc, annotationId: string | null): ImageLayer | undefined {
  if (annotationId === null) {
    return undefined;
  }

  return doc.layers.find((layer) => layer.annotations.some((item) => item.id === annotationId));
}

export function findAnnotation(doc: EditorDoc, annotationId: string | null): Annotation | undefined {
  return layerOfAnnotation(doc, annotationId)?.annotations.find((item) => item.id === annotationId);
}

export function insertAnnotations(list: Annotation[], items: Annotation[], aboveId: string | null): Annotation[] {
  const index = aboveId === null ? -1 : list.findIndex((item) => item.id === aboveId);
  const at = index < 0 ? list.length : index + 1;
  return [...list.slice(0, at), ...items, ...list.slice(at)];
}

export function updateLayer(
  doc: EditorDoc,
  id: string,
  change: Partial<Omit<ImageLayer, 'id'>> | ((layer: ImageLayer) => ImageLayer),
): EditorDoc {
  let changed = false;
  const layers = doc.layers.map((layer) => {
    if (layer.id !== id) {
      return layer;
    }

    const next = typeof change === 'function' ? change(layer) : { ...layer, ...change };
    if (next !== layer) {
      changed = true;
    }

    return next;
  });

  return changed ? { ...doc, layers } : doc;
}

export function updateAnnotationLayer(
  doc: EditorDoc,
  annotationId: string,
  change: (annotations: Annotation[]) => Annotation[],
): EditorDoc {
  const layer = layerOfAnnotation(doc, annotationId);
  if (!layer) {
    return doc;
  }

  return updateLayer(doc, layer.id, (current) => ({ ...current, annotations: change(current.annotations) }));
}

export function insertLayer(doc: EditorDoc, layer: ImageLayer, aboveId: string | null = null): EditorDoc {
  const index = aboveId === null ? -1 : doc.layers.findIndex((item) => item.id === aboveId);
  const layers = doc.layers.slice();
  layers.splice(index < 0 ? layers.length : index + 1, 0, layer);

  return { ...doc, layers };
}

export function removeLayer(doc: EditorDoc, id: string): EditorDoc {
  if (doc.layers.length <= 1 || !findLayer(doc, id)) {
    return doc;
  }

  return { ...doc, layers: doc.layers.filter((layer) => layer.id !== id) };
}

export function moveLayer(doc: EditorDoc, id: string, delta: number): EditorDoc {
  const index = doc.layers.findIndex((layer) => layer.id === id);
  if (index < 0) {
    return doc;
  }

  const target = Math.min(doc.layers.length - 1, Math.max(0, index + delta));
  if (target === index) {
    return doc;
  }

  const layers = doc.layers.slice();
  const [layer] = layers.splice(index, 1);
  layers.splice(target, 0, layer);

  return { ...doc, layers };
}

export function duplicateLayer(doc: EditorDoc, id: string, name: string): { doc: EditorDoc; layer: ImageLayer | null } {
  const source = findLayer(doc, id);
  if (!source) {
    return { doc, layer: null };
  }

  const { id: _id, name: _name, ...rest } = source;
  const layer = createLayer(name, {
    ...rest,
    annotations: source.annotations.map((item) => ({ ...item, id: nextAnnotationId() })),
    adjustments: { ...source.adjustments, effects: [...source.adjustments.effects] },
  });

  return { doc: insertLayer(doc, layer, id), layer };
}

export function nextLayerName(doc: EditorDoc, make: (number: number) => string): string {
  const taken = new Set(doc.layers.map((layer) => layer.name));
  let number = doc.layers.length + 1;
  while (taken.has(make(number))) number++;

  return make(number);
}

export function isPlainLayer(layer: ImageLayer): boolean {
  return !layer.annotations.length && !adjustmentsActive(layer.adjustments);
}

export const HISTORY_LIMIT = 100;
export const HISTORY_BYTE_BUDGET = 384 * 1024 * 1024;

export interface History<T> {
  past: T[];
  present: T;
  future: T[];
}

export type Weigher<T> = (item: T) => Iterable<readonly [object, number]>;

export interface HistoryBudget<T> {
  bytes: number;
  weigh: Weigher<T>;
}

export function createHistory<T>(present: T): History<T> {
  return { past: [], present, future: [] };
}

export function historyResources<T>(history: History<T>, weigh: Weigher<T>): Map<object, number> {
  const resources = new Map<object, number>();
  const add = (item: T) => {
    for (const [key, bytes] of weigh(item)) resources.set(key, bytes);
  };
  for (const item of history.past) add(item);
  add(history.present);
  for (const item of history.future) add(item);

  return resources;
}

export function historyBytes<T>(history: History<T>, weigh: Weigher<T>): number {
  let total = 0;
  for (const bytes of historyResources(history, weigh).values()) total += bytes;

  return total;
}

export function enforceBudget<T>(history: History<T>, budget: HistoryBudget<T>): History<T> {
  const { past } = history;
  let removed = 0;
  while (past.length - removed > 0) {
    if (historyBytes({ ...history, past: past.slice(removed) }, budget.weigh) <= budget.bytes) {
      break;
    }

    removed += 1;
  }

  return removed ? { ...history, past: past.slice(removed) } : history;
}

export function pushHistory<T>(
  history: History<T>,
  next: T,
  limit: number = HISTORY_LIMIT,
  budget?: HistoryBudget<T>,
): History<T> {
  if (next === history.present) {
    return history;
  }

  const past = [...history.past, history.present];
  const pushed = {
    past: past.length > limit ? past.slice(past.length - limit) : past,
    present: next,
    future: [],
  };

  return budget ? enforceBudget(pushed, budget) : pushed;
}

export function undoHistory<T>(history: History<T>): History<T> {
  if (!history.past.length) {
    return history;
  }

  return {
    past: history.past.slice(0, -1),
    present: history.past[history.past.length - 1],
    future: [history.present, ...history.future],
  };
}

export function redoHistory<T>(history: History<T>): History<T> {
  if (!history.future.length) {
    return history;
  }

  const [next, ...future] = history.future;
  return {
    past: [...history.past, history.present],
    present: next,
    future,
  };
}

export const canUndo = <T>(history: History<T>) => history.past.length > 0;
export const canRedo = <T>(history: History<T>) => history.future.length > 0;

export function docResources(doc: EditorDoc): Array<readonly [object, number]> {
  const list: Array<readonly [object, number]> = [];
  for (const layer of doc.layers) {
    if (layer.raster) {
      list.push([layer.raster, layer.raster.width * layer.raster.height * 4]);
    }
    for (const annotation of layer.annotations) {
      if (annotation.source) {
        list.push([annotation.source, annotation.source.width * annotation.source.height * 4]);
      }
    }
  }

  return list;
}

export const docBudget: HistoryBudget<EditorDoc> = { bytes: HISTORY_BYTE_BUDGET, weigh: docResources };

let idCounter = 0;

export function nextAnnotationId(): string {
  idCounter += 1;
  return `a${idCounter}`;
}

export function createAnnotation(kind: AnnotationKind, patch: Partial<Annotation> = {}): Annotation {
  return {
    id: nextAnnotationId(),
    kind,
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    stroke: '#ff3b30',
    strokeWidth: 4,
    opacity: 1,
    fill: false,
    points: [],
    width: 0,
    height: 0,
    text: '',
    fontSize: 32,
    bold: false,
    cornerRadius: 0,
    dashed: false,
    redactMode: 'pixelate',
    amount: 12,
    source: null,
    ...patch,
  };
}

export function updateAnnotation(list: Annotation[], id: string, patch: Partial<Annotation>): Annotation[] {
  return list.map((item) => (item.id === id ? { ...item, ...patch } : item));
}

export function removeAnnotations(list: Annotation[], ids: string[]): Annotation[] {
  const set = new Set(ids);
  return list.filter((item) => !set.has(item.id));
}

export function moveAnnotation(list: Annotation[], id: string, delta: number): Annotation[] {
  const index = list.findIndex((item) => item.id === id);
  if (index < 0) {
    return list;
  }

  const target = Math.min(list.length - 1, Math.max(0, index + delta));
  if (target === index) {
    return list;
  }

  const next = list.slice();
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);

  return next;
}

export function annotationBounds(a: Annotation): Rect {
  let local: Rect;
  if (a.kind === 'brush' || a.kind === 'line' || a.kind === 'arrow') {
    const xs = a.points.filter((_, i) => i % 2 === 0);
    const ys = a.points.filter((_, i) => i % 2 === 1);
    const pad = a.kind === 'arrow' ? Math.max(10, a.strokeWidth * 3.5) / 2 : a.strokeWidth / 2;
    const left = xs.length ? Math.min(...xs) : 0;
    const top = ys.length ? Math.min(...ys) : 0;
    local = {
      x: left - pad,
      y: top - pad,
      width: (xs.length ? Math.max(...xs) : 0) - left + pad * 2,
      height: (ys.length ? Math.max(...ys) : 0) - top + pad * 2,
    };
  } else if (a.kind === 'ellipse') {
    local = { x: -a.width / 2, y: -a.height / 2, width: a.width, height: a.height };
  } else if (a.kind === 'text') {
    const lines = a.text.split('\n');
    const longest = Math.max(1, ...lines.map((line) => line.length));
    local = { x: 0, y: 0, width: longest * a.fontSize * 0.55, height: lines.length * a.fontSize * 1.15 };
  } else {
    local = { x: 0, y: 0, width: a.width, height: a.height };
  }

  const turned = a.kind !== 'redact';
  const angle = turned ? (a.rotation * Math.PI) / 180 : 0;
  const scaleX = turned ? a.scaleX : 1;
  const scaleY = turned ? a.scaleY : 1;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const corners = [
    [local.x, local.y],
    [local.x + local.width, local.y],
    [local.x, local.y + local.height],
    [local.x + local.width, local.y + local.height],
  ].map(([cx, cy]) => [a.x + cx * scaleX * cos - cy * scaleY * sin, a.y + cx * scaleX * sin + cy * scaleY * cos]);
  const left = Math.min(...corners.map((corner) => corner[0]));
  const top = Math.min(...corners.map((corner) => corner[1]));
  return {
    x: left,
    y: top,
    width: Math.max(...corners.map((corner) => corner[0])) - left,
    height: Math.max(...corners.map((corner) => corner[1])) - top,
  };
}

export const copyStep = (width: number, height: number) => Math.max(10, Math.round(Math.min(width, height) * 0.02));

export function placeCopies(items: Annotation[], offset: number, width: number, height: number): Annotation[] {
  if (!items.length) {
    return [];
  }

  const boxes = items.map(annotationBounds);
  const left = Math.min(...boxes.map((box) => box.x)) + offset;
  const top = Math.min(...boxes.map((box) => box.y)) + offset;
  const right = Math.max(...boxes.map((box) => box.x + box.width)) + offset;
  const bottom = Math.max(...boxes.map((box) => box.y + box.height)) + offset;
  const visible = Math.min(right, width) - Math.max(left, 0) > 0 && Math.min(bottom, height) - Math.max(top, 0) > 0;
  const dx = visible ? offset : Math.round((width - (right - left)) / 2 - (left - offset));
  const dy = visible ? offset : Math.round((height - (bottom - top)) / 2 - (top - offset));
  return items.map((item) => ({ ...item, id: nextAnnotationId(), x: item.x + dx, y: item.y + dy }));
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function fitAspect(imageWidth: number, imageHeight: number, ratio: number | null, current?: Rect | null): Rect {
  if (!ratio) {
    return current ?? { x: 0, y: 0, width: imageWidth, height: imageHeight };
  }

  let width = imageWidth;
  let height = width / ratio;
  if (height > imageHeight) {
    height = imageHeight;
    width = height * ratio;
  }

  const cx = current ? current.x + current.width / 2 : imageWidth / 2;
  const cy = current ? current.y + current.height / 2 : imageHeight / 2;
  return {
    x: Math.min(Math.max(0, cx - width / 2), imageWidth - width),
    y: Math.min(Math.max(0, cy - height / 2), imageHeight - height),
    width,
    height,
  };
}

export function normalizeRect(rect: Rect, maxWidth: number, maxHeight: number): Rect {
  const x = Math.min(Math.max(0, Math.round(rect.x)), maxWidth - 1);
  const y = Math.min(Math.max(0, Math.round(rect.y)), maxHeight - 1);
  return {
    x,
    y,
    width: Math.max(1, Math.min(maxWidth - x, Math.round(rect.width))),
    height: Math.max(1, Math.min(maxHeight - y, Math.round(rect.height))),
  };
}

export function resizeDimensions(
  width: number,
  height: number,
  change: { width?: number; height?: number },
  lock: boolean,
): { width: number; height: number } {
  let nextWidth = change.width ?? width;
  let nextHeight = change.height ?? height;
  if (lock) {
    if (change.width !== undefined) {
      nextHeight = (change.width * height) / width;
    } else if (change.height !== undefined) {
      nextWidth = (change.height * width) / height;
    }
  }

  return {
    width: Math.max(1, Math.round(nextWidth)),
    height: Math.max(1, Math.round(nextHeight)),
  };
}

export type Anchor = 'tl' | 'tc' | 'tr' | 'ml' | 'mc' | 'mr' | 'bl' | 'bc' | 'br';

export const ANCHORS: Anchor[] = ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'];

export function anchorOffset(
  anchor: Anchor,
  oldWidth: number,
  oldHeight: number,
  newWidth: number,
  newHeight: number,
): { x: number; y: number } {
  const column =
    anchor === 'tl' || anchor === 'ml' || anchor === 'bl'
      ? 0
      : anchor === 'tc' || anchor === 'mc' || anchor === 'bc'
        ? 1
        : 2;

  const row =
    anchor === 'tl' || anchor === 'tc' || anchor === 'tr'
      ? 0
      : anchor === 'ml' || anchor === 'mc' || anchor === 'mr'
        ? 1
        : 2;

  return {
    x: Math.round(((newWidth - oldWidth) * column) / 2),
    y: Math.round(((newHeight - oldHeight) * row) / 2),
  };
}
