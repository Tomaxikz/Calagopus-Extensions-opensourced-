import { axiosInstance } from '@/api/axios.ts';
import { parseFromApi } from '@/lib/serialization/api-transform.ts';
import type { ConfigValue, SaveConfigFileResponse } from '../lib/types.ts';
import apiBase from './base.ts';
import { saveConfigFileRequestSchema, saveConfigFileResponseSchema } from './schemas.ts';

export default async (
  serverUuid: string,
  file: string,
  values: Record<string, ConfigValue>,
  expectedHash?: string,
): Promise<SaveConfigFileResponse> => {
  const payload = saveConfigFileRequestSchema.parse({ values, expected_hash: expectedHash });
  const { data } = await axiosInstance.post(`${apiBase(serverUuid)}/file`, payload, {
    params: { file },
  });

  return parseFromApi(saveConfigFileResponseSchema, data);
};
