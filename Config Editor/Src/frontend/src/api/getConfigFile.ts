import { axiosInstance } from '@/api/axios.ts';
import { parseFromApi } from '@/lib/serialization/api-transform.ts';
import type { ConfigFileResponse } from '../lib/types.ts';
import apiBase from './base.ts';
import { configFileResponseSchema } from './schemas.ts';

export default async (serverUuid: string, file: string): Promise<ConfigFileResponse> => {
  const { data } = await axiosInstance.get(`${apiBase(serverUuid)}/file`, {
    params: { file },
  });

  return parseFromApi(configFileResponseSchema, data);
};
