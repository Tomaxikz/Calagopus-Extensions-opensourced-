import type { ExtensionContext } from 'shared';
import { offerOverlayHelp } from './parts/aiAssistant/overlayHelp';
import { CLIP_SOURCE, HIDDEN_ROUTE } from './parts/subwaySurfers/overlay';
import { SETTINGS_PANEL } from './parts/subwaySurfers/settings';
import { type Registration, registerSettings } from './sdk/contract';
import { declarePartUse } from './sdk/parts';

export const SETTINGS_PERMISSION = 'extensions.*';

export function registerWithCore(
  ctx: ExtensionContext,
  packageName: string,
  component: Registration['component'],
): boolean {
  declarePartUse(ctx, CLIP_SOURCE, packageName);
  declarePartUse(ctx, HIDDEN_ROUTE, packageName);
  declarePartUse(ctx, SETTINGS_PANEL, packageName);
  offerOverlayHelp(ctx, packageName);

  const registration: Registration = {
    slug: 'subway-surfers',
    name: 'Subway Surfers',
    packageName,
    permission: SETTINGS_PERMISSION,
    component,
  };

  try {
    return registerSettings(ctx, registration);
  } catch {
    return false;
  }
}
