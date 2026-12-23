import {
  ADJUSTMENT_KEYS,
  type Adjustments,
  type Annotation,
  createLayer,
  defaultAdjustments,
  type EditorDoc,
  EFFECT_IDS,
  type ImageLayer,
  isPlainLayer,
  nextAnnotationId,
} from './editorState.ts';
import { canvasToBlob } from './exportImage.ts';
import { bakedLayer, renderDoc } from './layers.ts';
import { type PsdLayer, readPsd, writePsd } from './psd.ts';
import { bitmapToCanvas, context2d, createCanvas, releaseCanvas } from './raster.ts';

export const PSD_MIME = 'image/vnd.adobe.photoshop';
const KEPT_VERSION = 1;

type KeptAnnotation = Omit<Annotation, 'id' | 'source'> & { source: string | null };

interface Kept {
  version: number;
  check: number;
  raster: string | null;
  annotations: KeptAnnotation[];
  adjustments: Adjustments;
}

function fingerprint(layer: Pick<PsdLayer, 'top' | 'left' | 'width' | 'height' | 'pixels'>) {
  let hash = 0x811c9dc5;
  const mix = (value: number) => {
    hash ^= value & 0xff;
    hash = Math.imul(hash, 0x01000193);
  };
  for (const value of [layer.top, layer.left, layer.width, layer.height]) {
    mix(value);
    mix(value >> 8);
    mix(value >> 16);
  }

  for (let i = 0; i < layer.pixels.length; i++) mix(layer.pixels[i]);

  return hash >>> 0;
}

const toBase64 = (bytes: Uint8Array) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));

  return btoa(text);
};

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (character) => character.charCodeAt(0));

const pngOf = async (canvas: HTMLCanvasElement) =>
  toBase64(new Uint8Array(await (await canvasToBlob(canvas, 'image/png')).arrayBuffer()));

async function canvasOf(png: string): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(new Blob([fromBase64(png)], { type: 'image/png' }));
  return bitmapToCanvas(bitmap);
}

function croppedPixels(canvas: HTMLCanvasElement): Pick<PsdLayer, 'top' | 'left' | 'width' | 'height' | 'pixels'> {
  const { width, height } = canvas;
  const all = context2d(canvas).getImageData(0, 0, width, height).data;
  let top = height;
  let left = width;
  let bottom = -1;
  let right = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (all[(y * width + x) * 4 + 3]) {
        if (y < top) {
          top = y;
        }
        if (y > bottom) {
          bottom = y;
        }
        if (x < left) {
          left = x;
        }
        if (x > right) {
          right = x;
        }
      }
  if (bottom < 0) {
    return { top: 0, left: 0, width: 0, height: 0, pixels: new Uint8ClampedArray(0) };
  }

  const w = right - left + 1;
  const h = bottom - top + 1;
  const pixels = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    pixels.set(all.subarray(((top + y) * width + left) * 4, ((top + y) * width + left + w) * 4), y * w * 4);

  return { top, left, width: w, height: h, pixels };
}

async function keep(layer: ImageLayer, check: number): Promise<Uint8Array> {
  const kept: Kept = {
    version: KEPT_VERSION,
    check,
    raster: layer.raster ? await pngOf(layer.raster) : null,
    annotations: await Promise.all(
      layer.annotations.map(async (annotation) => {
        const { id: _id, source, ...rest } = annotation;
        return { ...rest, source: source ? await pngOf(source) : null };
      }),
    ),
    adjustments: layer.adjustments,
  };
  return new TextEncoder().encode(JSON.stringify(kept));
}

async function restore(layer: PsdLayer) {
  if (!layer.extra) {
    return null;
  }

  try {
    const kept = JSON.parse(new TextDecoder().decode(layer.extra)) as Kept;
    if (kept.version !== KEPT_VERSION || kept.check !== fingerprint(layer)) {
      return null;
    }

    const adjustments = defaultAdjustments();
    for (const key of ADJUSTMENT_KEYS)
      if (typeof kept.adjustments?.[key] === 'number') {
        adjustments[key] = kept.adjustments[key];
      }
    adjustments.effects = (kept.adjustments?.effects ?? []).filter((effect) => EFFECT_IDS.includes(effect));
    const annotations: Annotation[] = await Promise.all(
      kept.annotations.map(async ({ source, ...rest }) => ({
        ...rest,
        id: nextAnnotationId(),
        source: source ? await canvasOf(source) : null,
      })),
    );

    return { raster: kept.raster ? await canvasOf(kept.raster) : null, annotations, adjustments };
  } catch {
    return null;
  }
}

export async function docToPsd(doc: EditorDoc): Promise<Blob> {
  const layers: PsdLayer[] = [];
  for (let index = 0; index < doc.layers.length; index++) {
    const layer = doc.layers[index];
    const baked = bakedLayer(doc, index);
    const cropped = baked
      ? croppedPixels(baked)
      : { top: 0, left: 0, width: 0, height: 0, pixels: new Uint8ClampedArray(0) };
    if (baked && baked !== layer.raster) {
      releaseCanvas(baked);
    }
    const extra = layer.raster && isPlainLayer(layer) ? null : await keep(layer, fingerprint(cropped));
    layers.push({
      ...cropped,
      name: layer.name,
      visible: layer.visible,
      opacity: layer.opacity,
      blend: layer.blend,
      extra,
    });
  }

  const picture = renderDoc(doc);
  const composite = context2d(picture).getImageData(0, 0, doc.width, doc.height).data;
  const bytes = writePsd({ width: doc.width, height: doc.height, layers, composite });
  return new Blob([bytes as BlobPart], { type: PSD_MIME });
}

export async function psdToDoc(bytes: Uint8Array, backgroundName: string): Promise<EditorDoc> {
  const psd = await readPsd(bytes);
  const pictureOf = (pixels: Uint8ClampedArray, width: number, height: number, left = 0, top = 0) => {
    const canvas = createCanvas(psd.width, psd.height);
    if (width && height) {
      context2d(canvas).putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, width, height), left, top);
    }

    return canvas;
  };
  if (!psd.layers.length) {
    const raster = pictureOf(psd.composite ?? new Uint8ClampedArray(psd.width * psd.height * 4), psd.width, psd.height);
    return { width: psd.width, height: psd.height, layers: [createLayer(backgroundName, { raster })] };
  }

  const layers: ImageLayer[] = [];
  for (const layer of psd.layers) {
    const kept = await restore(layer);
    const empty = !layer.width || !layer.height;
    layers.push(
      createLayer(layer.name || backgroundName, {
        raster: kept
          ? kept.raster
          : empty
            ? null
            : pictureOf(layer.pixels, layer.width, layer.height, layer.left, layer.top),
        annotations: kept?.annotations ?? [],
        adjustments: kept?.adjustments ?? defaultAdjustments(),
        visible: layer.visible,
        opacity: layer.opacity,
        blend: layer.blend,
      }),
    );
  }

  return { width: psd.width, height: psd.height, layers };
}
