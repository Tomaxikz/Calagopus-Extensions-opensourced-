import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { axiosInstance } from '@/api/axios.ts';

const PACKAGE_NAME = 'dev.tomaxikz.subwaysurfersmeme';
const SETTINGS_PATH = `/extensions/${PACKAGE_NAME}/settings`;

const settingsSchema = z.object({ enabled: z.boolean() });
type OverlaySettings = z.infer<typeof settingsSchema>;

function parseSettings(data: unknown): OverlaySettings {
  const result = settingsSchema.safeParse(data);
  if (!result.success) {
    throw new Error('The panel returned an invalid overlay setting.');
  }

  return result.data;
}

export const subwaySurfersSettingsQuery = queryOptions({
  queryKey: ['extensions', PACKAGE_NAME, 'settings'] as const,
  queryFn: async ({ signal }) => {
    const { data } = await axiosInstance.get<unknown>(`/api/client${SETTINGS_PATH}`, { signal });

    return parseSettings(data);
  },
});

export async function updateSubwaySurfersSettings(settings: OverlaySettings): Promise<OverlaySettings> {
  const { data } = await axiosInstance.put<unknown>(`/api/admin${SETTINGS_PATH}`, settings);

  return parseSettings(data);
}
