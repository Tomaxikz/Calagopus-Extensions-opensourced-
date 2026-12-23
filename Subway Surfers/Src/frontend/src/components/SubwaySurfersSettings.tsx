import type { ExtensionContext } from 'shared';
import { useAdminCan } from '@/plugins/usePermissions.ts';
import { SETTINGS_PERMISSION } from '../coreIntegration';
import { SETTINGS_PANEL } from '../parts/subwaySurfers/settings';
import { CoreNotice } from '../sdk/CoreNotice';
import { CoreUpdates } from '../sdk/CoreUpdates';
import { PartBoundary, PartSlot } from '../sdk/parts';
import { SubwaySurfersSettingsPage } from './SubwaySurfersSettingsPage.tsx';

interface SettingsProps {
  ctx: ExtensionContext;
  cardPackageName?: string;
}

export function SubwaySurfersSettings({ ctx, cardPackageName }: SettingsProps) {
  if (!useAdminCan(SETTINGS_PERMISSION)) {
    return null;
  }

  const corePanel = cardPackageName === undefined ? <CoreUpdates /> : <CoreNotice packageName={cardPackageName} />;

  return (
    <>
      <PartBoundary>{corePanel}</PartBoundary>
      <SubwaySurfersSettingsPage />
      <PartBoundary>
        <PartSlot ctx={ctx} part={SETTINGS_PANEL} props={{}} />
      </PartBoundary>
    </>
  );
}
