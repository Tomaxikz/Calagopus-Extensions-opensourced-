import { axiosInstance } from '@/api/axios.ts';
import apiBase from './base.ts';

export default async (serverUuid: string, file: string): Promise<void> => {
  await axiosInstance.delete(`${apiBase(serverUuid)}/favorites`, {
    params: { file },
  });
};
