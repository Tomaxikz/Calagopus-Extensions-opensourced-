import type { GuiItem, Rec } from '../../types/menu.ts';

// Both shop plugins use -1 for a disabled price. Leave the original spelling of unchanged prices alone.
export function writeShopPrices(
  raw: Rec,
  keys: { buy: string; sell: string },
  price: GuiItem['price'],
  previous: GuiItem['price'],
  writeDefaults: boolean,
): void {
  const buy = price?.buy ?? null;
  const sell = price?.sell ?? null;

  if (writeDefaults || buy !== (previous?.buy ?? null)) {
    raw[keys.buy] = buy ?? -1;
  }
  if (writeDefaults || sell !== (previous?.sell ?? null)) {
    raw[keys.sell] = sell ?? -1;
  }
}
