import { axiosInstance } from '@/api/axios.ts';
import type { BufferResponse, ConfigValue } from '../lib/types.ts';
import apiBase from './base.ts';
import { bufferRequestSchema, bufferResponseSchema } from './schemas.ts';

// Parses unsaved editor text and applies field values to it. The file on the server is not touched.
export default async (
  serverUuid: string,
  file: string,
  content: string,
  values: Record<string, ConfigValue>,
  signal?: AbortSignal,
): Promise<BufferResponse> => {
  const payload = bufferRequestSchema.parse({ file, content, values });
  const { data } = await axiosInstance.post(`${apiBase(serverUuid)}/buffer`, payload, { signal });

  return bufferResponseSchema.parse(data);
};
