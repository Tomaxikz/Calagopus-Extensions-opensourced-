import type { GuiPluginAdapter, GuiPluginId } from '../../types/menu.ts';
import { bossShopProAdapter } from './bossshoppro.ts';
import { chestCommandsAdapter } from './chestcommands.ts';
import { commandPanelsAdapter } from './commandpanels.ts';
import { deluxeMenusAdapter } from './deluxemenus.ts';
import { economyShopGuiAdapter } from './economyshopgui.ts';
import { shopGuiPlusAdapter } from './shopguiplus.ts';
import { trMenuAdapter } from './trmenu.ts';
import { zMenuAdapter } from './zmenu.ts';

export type { GuiPluginAdapter } from '../../types/menu.ts';

export const adapters: GuiPluginAdapter[] = [
  deluxeMenusAdapter,
  commandPanelsAdapter,
  chestCommandsAdapter,
  trMenuAdapter,
  zMenuAdapter,
  bossShopProAdapter,
  shopGuiPlusAdapter,
  economyShopGuiAdapter,
];

export function adapterFor(id: GuiPluginId): GuiPluginAdapter {
  const found = adapters.find((a) => a.id === id);
  if (!found) {
    throw new Error(`Unknown GUI plugin: ${id}`);
  }

  return found;
}

export function detectAdapter(path: string, doc: unknown): GuiPluginAdapter | null {
  let best: GuiPluginAdapter | null = null;
  let bestScore = 0;
  for (const adapter of adapters) {
    const score = adapter.detect(path, doc);
    if (score > bestScore) {
      best = adapter;
      bestScore = score;
    }
  }

  return bestScore >= 0.4 ? best : null;
}
