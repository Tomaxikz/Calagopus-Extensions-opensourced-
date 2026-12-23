import Konva from 'konva';
import { type Adjustments, adjustmentsActive } from './editorState.ts';
import { renderAdjustedGpu, renderAdjustedTiled } from './gpuAdjust.ts';
import type { PreviewSize } from './gpuPlan.ts';
import { context2d, createCanvas, releaseCanvas, resizeCanvas } from './raster.ts';
import { adjustmentFilters, applyAdjustmentAttrs } from './scene.ts';

export function renderAdjustedCpu(
  source: HTMLCanvasElement,
  adj: Adjustments,
  fullWidth: number,
  out: HTMLCanvasElement,
): HTMLCanvasElement {
  const previousRatio = Konva.pixelRatio;
  Konva.pixelRatio = 1;

  try {
    const stage = new Konva.Stage({
      container: document.createElement('div'),
      width: source.width,
      height: source.height,
    });
    const layer = new Konva.Layer();
    stage.add(layer);
    const image = new Konva.Image({ image: source, x: 0, y: 0, width: source.width, height: source.height });
    layer.add(image);
    applyAdjustmentAttrs(image, adj, source.width / fullWidth);
    image.filters(adjustmentFilters(adj));
    image.cache({ pixelRatio: 1 });
    layer.draw();
    if (out.width !== source.width) {
      out.width = source.width;
    }
    if (out.height !== source.height) {
      out.height = source.height;
    }
    const ctx = context2d(out);
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(layer.getNativeCanvasElement(), 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    stage.destroy();
  } finally {
    Konva.pixelRatio = previousRatio;
  }

  return out;
}

export function renderAdjustedFull(raster: HTMLCanvasElement, adj: Adjustments): HTMLCanvasElement {
  if (!adjustmentsActive(adj)) {
    return raster;
  }

  const gpu = renderAdjustedTiled(raster, adj);
  if (gpu) {
    return gpu;
  }

  return renderAdjustedCpu(raster, adj, raster.width, createCanvas(raster.width, raster.height));
}

export function renderAdjustedInto(
  source: HTMLCanvasElement,
  version: number,
  adj: Adjustments,
  fullWidth: number,
  fullHeight: number,
  out: HTMLCanvasElement,
): HTMLCanvasElement {
  return (
    renderAdjustedGpu(source, version, adj, fullWidth, fullHeight, out) ??
    renderAdjustedCpu(source, adj, fullWidth, out)
  );
}

interface Proxy {
  raster: HTMLCanvasElement;
  version: number;
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
}

export class PreviewRenderer {
  readonly output = createCanvas(1, 1);
  private proxy: Proxy | null = null;
  private serial = 0;

  proxyFor(raster: HTMLCanvasElement, version: number, size: PreviewSize): HTMLCanvasElement {
    if (size.width >= raster.width && size.height >= raster.height) {
      this.dropProxy();
      return raster;
    }

    const current = this.proxy;
    if (
      current &&
      current.raster === raster &&
      current.version === version &&
      current.width === size.width &&
      current.height === size.height
    ) {
      return current.canvas;
    }

    this.dropProxy();
    const canvas = resizeCanvas(raster, size.width, size.height);
    this.proxy = { raster, version, width: size.width, height: size.height, canvas };
    this.serial += 1;

    return canvas;
  }

  private dropProxy(): void {
    if (this.proxy) {
      releaseCanvas(this.proxy.canvas);
    }
    this.proxy = null;
  }

  render(raster: HTMLCanvasElement, version: number, adj: Adjustments, size: PreviewSize): HTMLCanvasElement {
    const source = this.proxyFor(raster, version, size);
    return renderAdjustedInto(source, this.serial * 1_000_000 + version, adj, raster.width, raster.height, this.output);
  }

  dispose(): void {
    this.dropProxy();
    releaseCanvas(this.output);
  }
}
