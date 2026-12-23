import { axiosInstance } from '@/api/axios.ts';
import { exportCanvasBlob } from '../lib/exportImage.ts';
import { clampQuality, type ImageFormat } from '../lib/imageFormats.ts';

const ENCODE_BASE = 'extensions/dev.tomaxikz.filetools/image';

export interface EncodeResult {
  size: number;
  width: number;
  height: number;
}

export async function encodeOnServer(
  serverUuid: string,
  path: string,
  canvas: HTMLCanvasElement,
  format: ImageFormat,
  quality: number,
): Promise<EncodeResult> {
  const png = await exportCanvasBlob(canvas, 'png', 100);
  const url = `/api/client/servers/${serverUuid}/${ENCODE_BASE}/encode?file=${encodeURIComponent(path)}&format=${format}&quality=${clampQuality(quality)}`;
  const { data } = await axiosInstance.post<EncodeResult>(url, png, { headers: { 'Content-Type': 'image/png' } });
  return data;
}

export async function fetchDecodedPng(serverUuid: string, path: string): Promise<Blob> {
  const url = `/api/client/servers/${serverUuid}/${ENCODE_BASE}/decode?file=${encodeURIComponent(path)}`;
  const { data } = await axiosInstance.get<Blob>(url, { responseType: 'blob' });
  return data;
}
