import { axiosInstance } from '@/api/axios.ts';
import { parseFromApi } from '@/lib/serialization/api-transform.ts';
import type { ConfigTreeEntry } from '../lib/types.ts';
import apiBase from './base.ts';
import { configTreeResponseSchema } from './schemas.ts';

export default async (serverUuid: string, directory: string): Promise<ConfigTreeEntry[]> => {
  const { data } = await axiosInstance.get(`${apiBase(serverUuid)}/tree`, {
    params: { directory },
  });

  return parseFromApi(configTreeResponseSchema, data).entries;
};
