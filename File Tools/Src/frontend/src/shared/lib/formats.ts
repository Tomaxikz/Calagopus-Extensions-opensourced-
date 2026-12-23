import type { z } from 'zod';
import type { serverDirectoryEntrySchema } from '@/lib/schemas/server/files.ts';
import { type SongGuess, splitSongName } from './songTitle.ts';

type DirectoryEntry = z.infer<typeof serverDirectoryEntrySchema>;

const audioExtensions = new Set([
  'mp3',
  'wav',
  'wave',
  'ogg',
  'oga',
  'opus',
  'flac',
  'aac',
  'm4a',
  'm4b',
  'weba',
  'aif',
  'aiff',
]);

export function fileExtension(name: string) {
  const index = name.lastIndexOf('.');
  return index > 0 ? name.slice(index + 1).toLowerCase() : '';
}

export function fileBaseName(name: string) {
  const index = name.lastIndexOf('.');
  return index > 0 ? name.slice(0, index) : name;
}

const nbtExtensions = new Set([
  'dat',
  'dat_old',
  'nbt',
  'schematic',
  'schem',
  'litematic',
  'mcstructure',
  'mca',
  'mcr',
  'mcc',
]);

export function isNbtFile(file: DirectoryEntry) {
  if (file.directory || !nbtExtensions.has(fileExtension(file.name))) {
    return false;
  }

  return !file.mime.startsWith('text/') && file.mime !== 'application/json';
}

export function isAudioFile(file: DirectoryEntry) {
  if (file.directory) {
    return false;
  }
  if (file.mime.startsWith('audio/') && file.mime !== 'audio/midi' && file.mime !== 'audio/x-midi') {
    return true;
  }

  return audioExtensions.has(fileExtension(file.name));
}

export function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) {
    seconds = 0;
  }
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }

  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function titleFromFileName(name: string): SongGuess {
  return splitSongName(fileBaseName(name));
}

const videoExtensions = new Set(['mp4', 'm4v', 'webm', 'mkv', 'mov', 'ogv', 'avi', 'wmv', 'flv', '3gp']);

export function isVideoFile(file: DirectoryEntry) {
  if (file.directory) {
    return false;
  }

  return file.mime.startsWith('video/') || videoExtensions.has(fileExtension(file.name));
}

export function isAudioPath(path: string) {
  return audioExtensions.has(fileExtension(path.slice(path.lastIndexOf('/') + 1)));
}

export function isStreamablePath(path: string) {
  const extension = fileExtension(path.slice(path.lastIndexOf('/') + 1));
  return audioExtensions.has(extension) || videoExtensions.has(extension);
}

const browserImageExtensions = new Set(['png', 'jpg', 'jpeg', 'jfif', 'webp', 'gif', 'bmp', 'ico', 'avif']);
const serverImageExtensions = new Set(['tiff', 'tif', 'tga', 'qoi', 'pnm', 'ppm', 'pgm', 'pbm', 'pam']);
const layeredImageExtensions = new Set(['psd', 'aseprite', 'ase']);

export function isBrowserDecodable(extension: string) {
  return browserImageExtensions.has(extension.toLowerCase());
}

export function isEditableImageFile(file: DirectoryEntry) {
  if (file.directory) {
    return false;
  }

  const extension = fileExtension(file.name);
  return isBrowserDecodable(extension) || serverImageExtensions.has(extension) || layeredImageExtensions.has(extension);
}

export function needsServerImageDecode(path: string) {
  return serverImageExtensions.has(fileExtension(path.slice(path.lastIndexOf('/') + 1)));
}

export const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'tif', 'tiff', 'tga']);
const spreadsheetExtensions = new Set(['xlsx', 'xlsm', 'csv', 'tsv']);
const textMimes = /^(text\/|application\/(json|xml|yaml|x-yaml|toml|javascript|x-sh|x-httpd-php|sql))/;
const textExtensions = new Set([
  'txt',
  'log',
  'md',
  'json',
  'yml',
  'yaml',
  'toml',
  'properties',
  'cfg',
  'conf',
  'ini',
  'xml',
  'sh',
  'bat',
  'js',
  'ts',
  'py',
  'java',
  'lua',
  'sk',
  'php',
  'sql',
  'html',
  'css',
  'env',
  'mcfunction',
  'lang',
]);

export function isSpreadsheetFile(file: DirectoryEntry) {
  return !file.directory && spreadsheetExtensions.has(fileExtension(file.name));
}

export function isWordFile(file: DirectoryEntry) {
  return !file.directory && fileExtension(file.name) === 'docx';
}

export function isLogFile(file: DirectoryEntry) {
  if (file.directory) {
    return false;
  }

  return /\.log(?:\.\d+)?(?:\.gz)?$|\.(?:out|err)$|^crash-.*\.txt$|^hs_err_pid\d+\.log$/i.test(file.name);
}

const markdownExtensions = new Set(['md', 'markdown', 'mdown', 'mkd', 'mkdn']);

export function isMarkdownFile(file: DirectoryEntry) {
  return !file.directory && markdownExtensions.has(fileExtension(file.name));
}

export function isPdfFile(file: DirectoryEntry) {
  return !file.directory && (fileExtension(file.name) === 'pdf' || file.mime === 'application/pdf');
}

export function isPdfExportable(file: DirectoryEntry) {
  if (file.directory || isPdfFile(file)) {
    return false;
  }

  const extension = fileExtension(file.name);
  return (
    isWordFile(file) ||
    isSpreadsheetFile(file) ||
    IMAGE_EXTENSIONS.has(extension) ||
    textExtensions.has(extension) ||
    textMimes.test(file.mime)
  );
}

export function canCombineIntoPdf(file: DirectoryEntry) {
  return isPdfFile(file) || (!file.directory && IMAGE_EXTENSIONS.has(fileExtension(file.name)));
}
