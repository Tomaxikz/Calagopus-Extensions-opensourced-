import Konva from 'konva';
import { renderAdjustedFull, renderAdjustedInto } from './adjustRender.ts';
import {
  type Annotation,
  adjustmentsActive,
  compositeOperation,
  defaultAdjustments,
  type EditorDoc,
  type ImageLayer,
  isPlainLayer,
} from './editorState.ts';
import { context2d, createCanvas, releaseCanvas } from './raster.ts';
import { createAnnotationNode, type RedactBase } from './scene.ts';

function drawAnnotations(
  target: CanvasRenderingContext2D,
  annotations: Annotation[],
  width: number,
  height: number,
  base: RedactBase | null,
  scale = 1,
): void {
  if (!annotations.length) {
    return;
  }

  const previousRatio = Konva.pixelRatio;
  Konva.pixelRatio = 1;

  try {
    const stage = new Konva.Stage({
      container: document.createElement('div'),
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
      scaleX: scale,
      scaleY: scale,
    });
    const layer = new Konva.Layer();
    stage.add(layer);
    for (const annotation of annotations) layer.add(createAnnotationNode(annotation, () => base));
    layer.draw();
    target.drawImage(layer.getNativeCanvasElement(), 0, 0);
    stage.destroy();
  } finally {
    Konva.pixelRatio = previousRatio;
  }
}

const hasRedactions = (layer: ImageLayer) => layer.annotations.some((item) => item.kind === 'redact');

export function renderLayer(layer: ImageLayer, doc: EditorDoc, below: HTMLCanvasElement | null): HTMLCanvasElement {
  if (layer.raster && isPlainLayer(layer)) {
    return layer.raster;
  }

  const pixels = layer.raster ? renderAdjustedFull(layer.raster, layer.adjustments) : null;
  const out = createCanvas(doc.width, doc.height);
  const ctx = context2d(out);
  if (pixels) {
    ctx.drawImage(pixels, 0, 0, doc.width, doc.height);
  }
  if (layer.annotations.length) {
    let base: HTMLCanvasElement | null = pixels;
    if (hasRedactions(layer) && below) {
      base = createCanvas(doc.width, doc.height);
      const baseCtx = context2d(base);
      baseCtx.drawImage(below, 0, 0);
      if (pixels) {
        baseCtx.drawImage(pixels, 0, 0, doc.width, doc.height);
      }
    }

    drawAnnotations(
      ctx,
      layer.annotations,
      doc.width,
      doc.height,
      base && { canvas: base, width: doc.width, height: doc.height },
    );
    if (base && base !== pixels) {
      releaseCanvas(base);
    }
  }
  if (pixels && pixels !== layer.raster) {
    releaseCanvas(pixels);
  }

  return out;
}

function paintLayer(ctx: CanvasRenderingContext2D, layer: ImageLayer, content: HTMLCanvasElement): void {
  ctx.globalAlpha = layer.opacity;
  ctx.globalCompositeOperation = compositeOperation(layer.blend);
  ctx.drawImage(content, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

function pixelsBelow(doc: EditorDoc, index: number): HTMLCanvasElement {
  const out = createCanvas(doc.width, doc.height);
  const ctx = context2d(out);
  for (const layer of doc.layers.slice(0, index)) {
    if (!layer.visible || !layer.raster) {
      continue;
    }

    const pixels = renderAdjustedFull(layer.raster, layer.adjustments);
    paintLayer(ctx, layer, pixels);
    if (pixels !== layer.raster) {
      releaseCanvas(pixels);
    }
  }

  return out;
}

export function renderDoc(doc: EditorDoc): HTMLCanvasElement {
  const visible = doc.layers.filter((layer) => layer.visible);
  const [only] = visible;
  if (
    visible.length === 1 &&
    only.raster &&
    only.opacity === 1 &&
    only.blend === 'normal' &&
    isPlainLayer(only) &&
    only.raster.width === doc.width &&
    only.raster.height === doc.height
  ) {
    return only.raster;
  }

  const out = createCanvas(doc.width, doc.height);
  const ctx = context2d(out);
  doc.layers.forEach((layer, index) => {
    if (!layer.visible) {
      return;
    }

    const below = hasRedactions(layer) ? pixelsBelow(doc, index) : null;
    const content = renderLayer(layer, doc, below);
    paintLayer(ctx, layer, content);
    if (content !== layer.raster) {
      releaseCanvas(content);
    }
    if (below) {
      releaseCanvas(below);
    }
  });

  return out;
}

function bakeLayer(layer: ImageLayer, doc: EditorDoc, index: number): HTMLCanvasElement | null {
  if (!layer.raster && !layer.annotations.length) {
    return null;
  }
  if (layer.raster && isPlainLayer(layer)) {
    return layer.raster;
  }

  const below = hasRedactions(layer) ? pixelsBelow(doc, index) : null;
  const content = renderLayer(layer, doc, below);
  if (below) {
    releaseCanvas(below);
  }

  return content;
}

export function bakedLayer(doc: EditorDoc, index: number): HTMLCanvasElement | null {
  return bakeLayer(doc.layers[index], doc, index);
}

export function transformLayers(doc: EditorDoc, change: (pixels: HTMLCanvasElement) => HTMLCanvasElement): EditorDoc {
  let width = doc.width;
  let height = doc.height;
  let sized = false;
  const layers = doc.layers.map((layer, index) => {
    const pixels = bakeLayer(layer, doc, index);
    if (!pixels) {
      return { ...layer, annotations: [], adjustments: defaultAdjustments() };
    }

    const raster = change(pixels);
    if (pixels !== layer.raster && pixels !== raster) {
      releaseCanvas(pixels);
    }
    if (!sized) {
      width = raster.width;
      height = raster.height;
      sized = true;
    }

    return { ...layer, raster, annotations: [], adjustments: defaultAdjustments() };
  });
  if (!sized) {
    const blank = change(createCanvas(doc.width, doc.height));
    width = blank.width;
    height = blank.height;
    releaseCanvas(blank);
  }

  return { width, height, layers };
}

export function mergeDown(doc: EditorDoc, id: string): EditorDoc {
  const index = doc.layers.findIndex((layer) => layer.id === id);
  if (index < 1) {
    return doc;
  }

  const upper = doc.layers[index];
  const lower = doc.layers[index - 1];
  const out = createCanvas(doc.width, doc.height);
  const ctx = context2d(out);
  const lowerPixels = bakeLayer(lower, doc, index - 1);
  if (lowerPixels) {
    ctx.drawImage(lowerPixels, 0, 0);
    if (lowerPixels !== lower.raster) {
      releaseCanvas(lowerPixels);
    }
  }

  const upperPixels = upper.visible ? bakeLayer(upper, doc, index) : null;
  if (upperPixels) {
    paintLayer(ctx, upper, upperPixels);
    if (upperPixels !== upper.raster) {
      releaseCanvas(upperPixels);
    }
  }

  const merged: ImageLayer = { ...lower, raster: out, annotations: [], adjustments: defaultAdjustments() };
  const layers = doc.layers.slice();
  layers.splice(index - 1, 2, merged);

  return { ...doc, layers };
}

export function layerThumbnail(layer: ImageLayer, width: number, height: number, side: number): HTMLCanvasElement {
  const scale = Math.min(1, side / Math.max(width, height));
  const thumb = createCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  const ctx = context2d(thumb);
  ctx.imageSmoothingQuality = 'high';
  if (layer.raster) {
    ctx.drawImage(layer.raster, 0, 0, thumb.width, thumb.height);
    if (adjustmentsActive(layer.adjustments)) {
      const adjusted = renderAdjustedInto(thumb, 0, layer.adjustments, width, height, createCanvas(1, 1));
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(adjusted, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      releaseCanvas(adjusted);
    }
  }

  drawAnnotations(ctx, layer.annotations, width, height, null, scale);

  return thumb;
}
