import { clampQuality, type ImageFormat, mimeForFormat } from './imageFormats.ts';
import { context2d, createCanvas, releaseCanvas } from './raster.ts';

export * from './imageFormats.ts';
export { renderDoc } from './layers.ts';

export function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode image'));
        } else if (blob.type !== mime) {
          reject(new Error(`This browser cannot encode ${mime}`));
        } else {
          resolve(blob);
        }
      },
      mime,
      quality,
    );
  });
}

function flattenOnWhite(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = createCanvas(source.width, source.height);
  const ctx = context2d(canvas);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0);

  return canvas;
}

interface WorkerReply {
  id: number;
  blob?: Blob;
  error?: string;
}

let encoder: Worker | null = null;
let encoderBroken = false;
let encoderSerial = 0;
const pending = new Map<number, (blob: Blob | null) => void>();

function failEncoder(): void {
  encoderBroken = true;
  encoder?.terminate();
  encoder = null;
  for (const resolve of pending.values()) {
    resolve(null);
  }
  pending.clear();
}

function getEncoder(): Worker | null {
  if (encoderBroken || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') {
    return null;
  }
  if (encoder) {
    return encoder;
  }

  try {
    const worker = new Worker(new URL('../workers/encodeWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const resolve = pending.get(event.data.id);
      if (!resolve) {
        return;
      }

      pending.delete(event.data.id);
      resolve(event.data.blob ?? null);
    };
    worker.onerror = failEncoder;
    worker.onmessageerror = failEncoder;
    encoder = worker;

    return worker;
  } catch {
    encoderBroken = true;
    return null;
  }
}

async function encodeInWorker(
  canvas: HTMLCanvasElement,
  mime: string,
  quality: number | undefined,
  flatten: boolean,
): Promise<Blob | null> {
  const worker = getEncoder();
  if (!worker) {
    return null;
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(canvas);
  } catch {
    return null;
  }

  if (worker !== encoder) {
    bitmap.close();
    return null;
  }

  const id = ++encoderSerial;
  const reply = new Promise<Blob | null>((resolve) => pending.set(id, resolve));
  try {
    worker.postMessage({ id, bitmap, mime, quality, flatten }, [bitmap]);
  } catch {
    pending.delete(id);
    bitmap.close();
    return null;
  }

  const blob = await reply;
  return blob?.type === mime ? blob : null;
}

export async function exportCanvasBlob(canvas: HTMLCanvasElement, format: ImageFormat, quality: number): Promise<Blob> {
  const mime = mimeForFormat(format);
  const level = format === 'png' ? undefined : clampQuality(quality) / 100;
  const needsWhiteBackground = format === 'jpeg';

  const viaWorker = await encodeInWorker(canvas, mime, level, needsWhiteBackground);
  if (viaWorker) {
    return viaWorker;
  }

  if (!needsWhiteBackground) {
    return canvasToBlob(canvas, mime, level);
  }

  const source = flattenOnWhite(canvas);
  try {
    return await canvasToBlob(source, mime, level);
  } finally {
    releaseCanvas(source);
  }
}
