import { axiosInstance } from '@/api/axios.ts';
import { parseFromApi } from '@/lib/serialization/api-transform.ts';
import apiBase from './base.ts';
import { favoriteFilesResponseSchema } from './schemas.ts';

export default async (serverUuid: string): Promise<string[]> => {
  const { data } = await axiosInstance.get(`${apiBase(serverUuid)}/favorites`);

  return parseFromApi(favoriteFilesResponseSchema, data).files;
};
