import Konva from 'konva';
import type { Filter } from 'konva/lib/Node';
import { ADJUSTMENT_DEFAULTS, type Adjustments, type Annotation, EFFECT_IDS } from './editorState.ts';
import {
  applyExposure,
  applyHighlightsShadows,
  applyLevels,
  applySharpen,
  applyTemperature,
  applyTint,
  applyVibrance,
  applyVignette,
} from './filters.ts';

const custom = (run: (image: ImageData, node: Konva.Node) => void): Filter =>
  function (this: Konva.Node, imageData: ImageData) {
    run(imageData, this);
  };

const effectFilters: Record<(typeof EFFECT_IDS)[number], Filter> = {
  grayscale: Konva.Filters.Grayscale,
  sepia: Konva.Filters.Sepia,
  invert: Konva.Filters.Invert,
  posterize: Konva.Filters.Posterize,
  solarize: Konva.Filters.Solarize,
  emboss: Konva.Filters.Emboss,
  threshold: Konva.Filters.Threshold,
};

const levelsFilter = custom((image, node) =>
  applyLevels(image, node.getAttr('ftLevelsBlack'), node.getAttr('ftLevelsWhite'), node.getAttr('ftGamma')),
);
const exposureFilter = custom((image, node) => applyExposure(image, node.getAttr('ftExposure')));
const highlightsFilter = custom((image, node) =>
  applyHighlightsShadows(image, node.getAttr('ftHighlights'), node.getAttr('ftShadows')),
);
const vibranceFilter = custom((image, node) => applyVibrance(image, node.getAttr('ftVibrance')));
const temperatureFilter = custom((image, node) => applyTemperature(image, node.getAttr('ftTemperature')));
const tintFilter = custom((image, node) => applyTint(image, node.getAttr('ftTint')));
const sharpenFilter = custom((image, node) => applySharpen(image, node.getAttr('ftSharpen')));
const vignetteFilter = custom((image, node) => applyVignette(image, node.getAttr('ftVignette')));

export function adjustmentFilters(adj: Adjustments): Filter[] {
  const list: Filter[] = [];
  if (
    adj.levelsBlack !== ADJUSTMENT_DEFAULTS.levelsBlack ||
    adj.levelsWhite !== ADJUSTMENT_DEFAULTS.levelsWhite ||
    adj.gamma !== ADJUSTMENT_DEFAULTS.gamma
  ) {
    list.push(levelsFilter);
  }
  if (adj.exposure) {
    list.push(exposureFilter);
  }
  if (adj.brightness) {
    list.push(Konva.Filters.Brighten);
  }
  if (adj.contrast) {
    list.push(Konva.Filters.Contrast);
  }
  if (adj.highlights || adj.shadows) {
    list.push(highlightsFilter);
  }
  if (adj.hue || adj.saturation) {
    list.push(Konva.Filters.HSL);
  }
  if (adj.vibrance) {
    list.push(vibranceFilter);
  }
  if (adj.temperature) {
    list.push(temperatureFilter);
  }
  if (adj.tint) {
    list.push(tintFilter);
  }
  if (adj.sharpen) {
    list.push(sharpenFilter);
  }
  if (adj.blur) {
    list.push(Konva.Filters.Blur);
  }
  if (adj.noise) {
    list.push(Konva.Filters.Noise);
  }
  if (adj.vignette) {
    list.push(vignetteFilter);
  }
  if (adj.pixelate > 1) {
    list.push(Konva.Filters.Pixelate);
  }
  for (const id of EFFECT_IDS)
    if (adj.effects.includes(id)) {
      list.push(effectFilters[id]);
    }

  return list;
}

export function applyAdjustmentAttrs(node: Konva.Node, adj: Adjustments, scale = 1): void {
  const saturationFactor = adj.saturation >= 0 ? 1 + adj.saturation / 50 : 1 + adj.saturation / 100;
  node.setAttrs({
    ftLevelsBlack: adj.levelsBlack,
    ftLevelsWhite: adj.levelsWhite,
    ftGamma: adj.gamma / 100,
    ftExposure: adj.exposure / 50,
    ftHighlights: adj.highlights,
    ftShadows: adj.shadows,
    ftVibrance: adj.vibrance,
    ftTemperature: adj.temperature,
    ftTint: adj.tint,
    ftSharpen: adj.sharpen,
    ftVignette: adj.vignette,
    brightness: adj.brightness / 100,
    contrast: adj.contrast,
    hue: adj.hue,
    saturation: Math.log2(Math.max(0.01, saturationFactor)),
    luminance: 0,
    blurRadius: adj.blur * scale,
    noise: adj.noise / 100,
    pixelSize: Math.max(1, adj.pixelate * scale),
    levels: 0.3,
    threshold: 0.5,
  });
}

export interface RedactBase {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

export type RedactBaseGetter = () => RedactBase | null;

let scratch: HTMLCanvasElement | null = null;

function scratchCanvas(width: number, height: number): HTMLCanvasElement {
  if (!scratch) {
    scratch = document.createElement('canvas');
  }
  scratch.width = width;
  scratch.height = height;

  return scratch;
}

function supportsContextFilter(): boolean {
  return typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype;
}

function drawReduced(
  native: CanvasRenderingContext2D,
  a: Annotation,
  base: RedactBase,
  kx: number,
  ky: number,
  smooth: boolean,
): void {
  const amount = Math.max(1, a.amount);
  const tw = Math.max(1, Math.ceil(a.width / amount));
  const th = Math.max(1, Math.ceil(a.height / amount));
  const tmp = scratchCanvas(tw, th);
  const tctx = tmp.getContext('2d');
  if (!tctx) {
    return;
  }

  tctx.imageSmoothingEnabled = true;
  tctx.imageSmoothingQuality = 'high';
  tctx.drawImage(base.canvas, a.x * kx, a.y * ky, a.width * kx, a.height * ky, 0, 0, tw, th);
  native.imageSmoothingEnabled = smooth;
  native.imageSmoothingQuality = 'high';
  native.drawImage(tmp, 0, 0, tw, th, 0, 0, a.width, a.height);
}

export function drawRedact(native: CanvasRenderingContext2D, a: Annotation, base: RedactBase): void {
  const w = a.width;
  const h = a.height;
  if (w <= 0 || h <= 0 || base.canvas.width === 0 || base.canvas.height === 0) {
    return;
  }

  const kx = base.canvas.width / base.width;
  const ky = base.canvas.height / base.height;
  const amount = Math.max(1, a.amount);
  native.save();
  native.beginPath();
  native.rect(0, 0, w, h);
  native.clip();
  if (a.redactMode === 'pixelate') {
    drawReduced(native, a, base, kx, ky, false);
  } else if (supportsContextFilter()) {
    const pad = Math.ceil(amount * 2);
    const x0 = Math.max(0, a.x - pad);
    const y0 = Math.max(0, a.y - pad);
    const x1 = Math.min(base.width, a.x + w + pad);
    const y1 = Math.min(base.height, a.y + h + pad);
    const matrix = native.getTransform();
    native.filter = `blur(${amount * Math.hypot(matrix.a, matrix.b)}px)`;
    native.drawImage(
      base.canvas,
      x0 * kx,
      y0 * ky,
      (x1 - x0) * kx,
      (y1 - y0) * ky,
      x0 - a.x,
      y0 - a.y,
      x1 - x0,
      y1 - y0,
    );
    native.filter = 'none';
  } else {
    drawReduced(native, a, base, kx, ky, true);
  }

  native.restore();
}

function dashFor(a: Annotation): number[] | undefined {
  if (!a.dashed) {
    return undefined;
  }

  return [Math.max(a.strokeWidth * 3, 6), Math.max(a.strokeWidth * 2, 4)];
}

export function annotationConfig(a: Annotation, getBase?: RedactBaseGetter): Konva.ShapeConfig {
  const base: Konva.ShapeConfig = {
    id: a.id,
    x: a.x,
    y: a.y,
    rotation: a.rotation,
    scaleX: a.scaleX,
    scaleY: a.scaleY,
    opacity: a.opacity,
    strokeScaleEnabled: false,
    perfectDrawEnabled: false,
    hitStrokeWidth: Math.max(a.strokeWidth, 14),
  };
  switch (a.kind) {
    case 'brush':
      return {
        ...base,
        points: a.points,
        stroke: a.stroke,
        strokeWidth: a.strokeWidth,
        lineCap: 'round',
        lineJoin: 'round',
        tension: 0.3,
      };
    case 'line':
      return {
        ...base,
        points: a.points,
        stroke: a.stroke,
        strokeWidth: a.strokeWidth,
        lineCap: a.dashed ? 'butt' : 'round',
        dash: dashFor(a),
      };
    case 'arrow':
      return {
        ...base,
        points: a.points,
        stroke: a.stroke,
        fill: a.stroke,
        strokeWidth: a.strokeWidth,
        lineCap: a.dashed ? 'butt' : 'round',
        dash: dashFor(a),
        pointerLength: Math.max(10, a.strokeWidth * 3.5),
        pointerWidth: Math.max(10, a.strokeWidth * 3.5),
      };
    case 'rect':
      return {
        ...base,
        width: a.width,
        height: a.height,
        cornerRadius: a.cornerRadius,
        stroke: a.stroke,
        strokeWidth: a.strokeWidth,
        fill: a.fill ? a.stroke : undefined,
        dash: dashFor(a),
      };
    case 'ellipse':
      return {
        ...base,
        radiusX: a.width / 2,
        radiusY: a.height / 2,
        stroke: a.stroke,
        strokeWidth: a.strokeWidth,
        fill: a.fill ? a.stroke : undefined,
        dash: dashFor(a),
      };
    case 'text':
      return {
        ...base,
        text: a.text,
        fontSize: a.fontSize,
        fontStyle: a.bold ? 'bold' : 'normal',
        fontFamily: 'sans-serif',
        fill: a.stroke,
        lineHeight: 1.15,
        hitStrokeWidth: 0,
      };
    case 'image':
      return {
        ...base,
        image: a.source ?? undefined,
        width: a.width,
        height: a.height,
        hitStrokeWidth: 0,
      };
    case 'redact':
      return {
        ...base,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        width: a.width,
        height: a.height,
        fill: '#000000',
        hitStrokeWidth: 0,
        sceneFunc: (context: Konva.Context, shape: Konva.Shape) => {
          const source = getBase?.();
          if (source) {
            drawRedact(
              context._context,
              { ...a, x: shape.x(), y: shape.y(), width: shape.width(), height: shape.height() },
              source,
            );
          }
        },

        hitFunc: (context: Konva.Context, shape: Konva.Shape) => {
          context.beginPath();
          context.rect(0, 0, shape.width(), shape.height());
          context.closePath();
          context.fillShape(shape);
        },
      };
  }
}

export function createAnnotationNode(a: Annotation, getBase?: RedactBaseGetter): Konva.Shape {
  const config = annotationConfig(a, getBase);
  switch (a.kind) {
    case 'brush':
    case 'line':
      return new Konva.Line(config as Konva.LineConfig);
    case 'arrow':
      return new Konva.Arrow(config as Konva.ArrowConfig);
    case 'rect':
    case 'redact':
      return new Konva.Rect(config);
    case 'ellipse':
      return new Konva.Ellipse(config as Konva.EllipseConfig);
    case 'text':
      return new Konva.Text(config as Konva.TextConfig);
    case 'image':
      return new Konva.Image(config as Konva.ImageConfig) as unknown as Konva.Shape;
  }
}
