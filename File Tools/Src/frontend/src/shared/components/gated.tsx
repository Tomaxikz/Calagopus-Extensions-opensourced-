import { type Feature } from '../api/settings.ts';
import { useFeature } from '../hooks/useFeature.ts';
import FeatureOff from './FeatureOff.tsx';

export function gated(feature: Feature, Page: React.FC): React.FC {
  return function GatedPage() {
    return useFeature(feature) ? <Page /> : <FeatureOff />;
  };
}

export function EmptyHeaderSection() {
  return null;
}
