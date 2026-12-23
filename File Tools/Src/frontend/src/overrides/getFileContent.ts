import originalGetFileContent from '@/api/server/files/getFileContent.ts';
import { type Feature } from '../shared/api/settings.ts';
import { streamUrl } from '../shared/api/stream.ts';
import { isAudioPath, isStreamablePath, needsServerImageDecode } from '../shared/lib/formats.ts';
import { featureOn } from '../shared/stores/settings.ts';

export const STREAM_PLACEHOLDER_TYPE = 'application/x-dev-tomaxikz-filetools-stream';

const WORD = /\.docx$/i;
const SPREADSHEET = /\.(?:xlsx|xlsm)$/i;

const COMPRESSED = /\.gz$/i;
const NBT = /\.(?:dat|dat_old|nbt|schematic|schem|litematic|mcstructure|mca|mcr|mcc)$/i;

export function readByEditor(path: string, on: (feature: Feature) => boolean) {
  if (isStreamablePath(path)) {
    return on(isAudioPath(path) ? 'audio' : 'video');
  }
  if (needsServerImageDecode(path)) {
    return on('image');
  }
  if (WORD.test(path)) {
    return on('word');
  }

  return SPREADSHEET.test(path) && on('spreadsheet');
}

export function readRawBytes(path: string, on: (feature: Feature) => boolean) {
  if (COMPRESSED.test(path)) {
    return on('logs') || on('nbt');
  }

  return NBT.test(path) && (on('nbt') || on('logs'));
}

async function readRaw(uuid: string, path: string) {
  const response = await fetch(streamUrl(uuid, path), { credentials: 'same-origin', cache: 'no-store' });
  if (response.ok) {
    return response.blob();
  }

  const body = await response.json().catch(() => null);
  const message = body?.errors?.[0] ?? `HTTP ${response.status}`;
  throw new Error(message);
}

export default async (uuid: string, path: string): Promise<Blob> => {
  if (readByEditor(path, featureOn)) {
    return new Blob([], { type: STREAM_PLACEHOLDER_TYPE });
  }
  if (readRawBytes(path, featureOn)) {
    return readRaw(uuid, path);
  }

  return originalGetFileContent(uuid, path);
};
