import { fileBaseName as stripExtension, fileExtension as fileExtensionOf } from '../../../shared/lib/formats.ts';

export { isBrowserDecodable } from '../../../shared/lib/formats.ts';
export { fileExtensionOf, stripExtension };

export type ImageFormat = 'png' | 'psd' | 'jpeg' | 'webp' | 'gif' | 'bmp' | 'ico' | 'tiff' | 'tga' | 'qoi' | 'pnm';

export interface SaveFormatOption {
  value: ImageFormat;
  label: string;
  extension: string;
}

export const SAVE_FORMATS: SaveFormatOption[] = [
  { value: 'png', label: 'PNG', extension: 'png' },
  { value: 'psd', label: 'PSD (keeps layers)', extension: 'psd' },
  { value: 'jpeg', label: 'JPEG', extension: 'jpg' },
  { value: 'webp', label: 'WebP', extension: 'webp' },
  { value: 'gif', label: 'GIF', extension: 'gif' },
  { value: 'bmp', label: 'BMP', extension: 'bmp' },
  { value: 'ico', label: 'ICO', extension: 'ico' },
  { value: 'tiff', label: 'TIFF', extension: 'tiff' },
  { value: 'tga', label: 'TGA', extension: 'tga' },
  { value: 'qoi', label: 'QOI', extension: 'qoi' },
];

const extensionFormats: Record<string, ImageFormat> = {
  png: 'png',
  psd: 'psd',
  jpg: 'jpeg',
  jpeg: 'jpeg',
  jfif: 'jpeg',
  webp: 'webp',
  gif: 'gif',
  bmp: 'bmp',
  ico: 'ico',
  avif: 'png',
  tiff: 'tiff',
  tif: 'tiff',
  tga: 'tga',
  qoi: 'qoi',
  pnm: 'pnm',
  ppm: 'pnm',
  pgm: 'pnm',
  pbm: 'pnm',
  pam: 'pnm',
};

export function formatFromExtension(extension: string): ImageFormat | null {
  return extensionFormats[extension.toLowerCase()] ?? null;
}

export function isCanvasFormat(format: ImageFormat): boolean {
  return format === 'png' || format === 'jpeg' || format === 'webp';
}

export function supportsQuality(format: ImageFormat): boolean {
  return format === 'jpeg' || format === 'webp';
}

export function mimeForFormat(format: ImageFormat): string {
  if (format === 'jpeg') {
    return 'image/jpeg';
  }
  if (format === 'webp') {
    return 'image/webp';
  }
  if (format === 'psd') {
    return 'image/vnd.adobe.photoshop';
  }

  return 'image/png';
}

export function extensionForFormat(format: ImageFormat): string {
  if (format === 'pnm') {
    return 'ppm';
  }

  return SAVE_FORMATS.find((option) => option.value === format)?.extension ?? 'png';
}

export function ensureExtension(name: string, format: ImageFormat): string {
  const extension = fileExtensionOf(name);
  if (extension && formatFromExtension(extension) === format) {
    return name;
  }

  return `${stripExtension(name)}.${extensionForFormat(format)}`;
}

export function joinPath(directory: string, name: string): string {
  const base = directory.endsWith('/') ? directory : `${directory}/`;
  return `${base}${name}`.replace(/\/{2,}/g, '/');
}

export function clampQuality(value: number): number {
  return Math.min(100, Math.max(1, Math.round(value)));
}
