import { SPRITE_EXTENSIONS } from './spriteIO.ts';

export type ImageEditorMode = 'sprite' | 'photo';

const STORAGE_KEY = 'dev.tomaxikz.filetools:image-editor';
const MAX_REMEMBERED = 300;
const PIXEL_ART_SIZE = 256;

function readChoices(): Record<string, ImageEditorMode> {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

export function rememberMode(key: string, mode: ImageEditorMode) {
  try {
    const choices = readChoices();
    delete choices[key];
    choices[key] = mode;
    const keys = Object.keys(choices);
    for (const old of keys.slice(0, Math.max(0, keys.length - MAX_REMEMBERED))) delete choices[old];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(choices));
  } catch {
    void 0;
  }
}

export function headerSize(bytes: Uint8Array): [number, number] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return [view.getUint32(16), view.getUint32(20)];
  }
  if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return [view.getUint16(6, true), view.getUint16(8, true)];
  }
  if (bytes.length >= 26 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return [Math.abs(view.getInt32(18, true)), Math.abs(view.getInt32(22, true))];
  }

  return null;
}

export async function chooseMode(
  key: string,
  path: string,
  extension: string,
  content: Blob,
): Promise<ImageEditorMode> {
  if (SPRITE_EXTENSIONS.has(extension)) {
    return 'sprite';
  }

  const remembered = readChoices()[key];
  if (remembered) {
    return remembered;
  }
  if (!['png', 'gif', 'bmp'].includes(extension)) {
    return 'photo';
  }
  if (content.size === 0) {
    return 'sprite';
  }

  const name = path.split('/').pop()?.toLowerCase() ?? '';
  if (name === 'server-icon.png' || /\/textures\//.test(path)) {
    return 'sprite';
  }

  const size = headerSize(new Uint8Array(await content.slice(0, 32).arrayBuffer()));
  return size && size[0] <= PIXEL_ART_SIZE && size[1] <= PIXEL_ART_SIZE ? 'sprite' : 'photo';
}
