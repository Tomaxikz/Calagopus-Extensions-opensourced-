import type { Feature } from '../api/settings.ts';
import { useFileToolsStore } from '../stores/settings.ts';

export function useFeature(feature: Feature) {
  return useFileToolsStore((state) => state.settings.features[feature]);
}
