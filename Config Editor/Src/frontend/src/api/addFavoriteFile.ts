import { axiosInstance } from '@/api/axios.ts';
import apiBase from './base.ts';
import { favoriteFileRequestSchema } from './schemas.ts';

export default async (serverUuid: string, file: string): Promise<void> => {
  const payload = favoriteFileRequestSchema.parse({ file });
  await axiosInstance.post(`${apiBase(serverUuid)}/favorites`, payload);
};
