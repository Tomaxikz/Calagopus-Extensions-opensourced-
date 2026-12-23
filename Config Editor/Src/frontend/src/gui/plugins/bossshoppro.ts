import type { GuiAction, GuiItem, GuiMenu, GuiPluginAdapter, Rec } from '../../types/menu.ts';
import {
  applyExtra,
  asNum,
  asRec,
  asStr,
  asStrList,
  sizeToRows,
  cloneDeep,
  deepEqual,
  detectScore,
  emptyItem,
  emptyMenu,
  isRec,
  normalizeMaterial,
  parseItems,
  patch,
  pathHas,
  pickExtra,
  rawMaterial,
  syncKeyed,
} from '../model.ts';

const LOCATION_OFFSET = 1;
const ITEM_KEYS = ['MenuItem', 'RewardType', 'Reward', 'PriceType', 'Price', 'InventoryLocation', 'ExtraPermission'];
const MENU_KEYS = ['ShopName', 'DisplayName', 'shop'];

interface MenuItemParts {
  type: string | null;
  amount: number | null;
  name: string | null;
  lore: string[] | null;
}

function menuItemEntries(value: unknown): unknown[] {
  return Array.isArray(value) ? value : asStrList(value);
}

function menuEntry(entry: unknown) {
  if (typeof entry !== 'string') {
    return null;
  }

  const separator = entry.indexOf(':');
  if (separator < 0) {
    return null;
  }

  return {
    key: entry.slice(0, separator).trim().toLowerCase(),
    value: entry.slice(separator + 1).trim(),
  };
}

function splitMenuItem(raw: unknown): MenuItemParts {
  const parts: MenuItemParts = { type: null, amount: null, name: null, lore: null };
  for (const line of menuItemEntries(raw)) {
    const entry = menuEntry(line);
    if (!entry) {
      continue;
    }

    switch (entry.key) {
      case 'type':
        parts.type ??= entry.value;
        break;
      case 'amount':
        parts.amount ??= asNum(entry.value);
        break;
      case 'name':
        parts.name ??= entry.value;
        break;
      case 'lore':
        parts.lore ??= entry.value.split('#');
        break;
    }
  }

  return parts;
}

function setEntry(raw: Rec, key: string, value: string | null): void {
  // Only the first matching entry is editable. Preserve duplicates and non-string entries on the clone.
  const entries = menuItemEntries(raw.MenuItem);
  raw.MenuItem = entries;
  const index = entries.findIndex((line) => menuEntry(line)?.key === key);

  if (value === null) {
    if (index >= 0) {
      entries.splice(index, 1);
    }
    return;
  }

  const replacement = `${key}:${value}`;
  if (index < 0) {
    entries.push(replacement);
  } else {
    entries[index] = replacement;
  }
}

function parseActions(raw: Rec): GuiAction[] {
  const rewardType = asStr(raw.RewardType).toLowerCase();
  const rewards = asStrList(raw.Reward);
  if (rewardType === 'command') {
    return rewards.map((value) => ({ kind: 'console', value, click: 'any' }));
  }
  if (rewardType === 'playercommand') {
    return rewards.map((value) => ({ kind: 'command', value, click: 'any' }));
  }
  if (rewardType === 'shop' && rewards.length > 0) {
    return [{ kind: 'open', value: rewards[0], click: 'any' }];
  }

  return [];
}

function writeActions(raw: Rec, actions: GuiAction[]): void {
  const firstReward = actions.find((action) => ['command', 'console', 'open'].includes(action.kind));
  if (!firstReward) {
    if (['command', 'playercommand', 'shop'].includes(asStr(raw.RewardType).toLowerCase())) {
      delete raw.RewardType;
      delete raw.Reward;
    }
    return;
  }

  if (firstReward.kind === 'open') {
    raw.RewardType = 'shop';
    raw.Reward = firstReward.value;
    return;
  }

  raw.RewardType = firstReward.kind === 'console' ? 'command' : 'playercommand';
  raw.Reward = actions.filter((action) => action.kind === firstReward.kind).map((action) => action.value);
}

function writeMoneyPrice(raw: Rec, buy: number | null, previous: number | null): void {
  if (buy === previous) {
    return;
  }
  if (buy !== null) {
    raw.PriceType = 'money';
    raw.Price = buy;
    return;
  }

  if (asStr(raw.PriceType).toLowerCase() === 'money') {
    delete raw.PriceType;
    delete raw.Price;
  }
}

function parseItem(id: string, raw: Rec): GuiItem {
  const parts = splitMenuItem(raw.MenuItem);
  const inventoryLocation = asNum(raw.InventoryLocation);
  const priceType = asStr(raw.PriceType).toLowerCase();
  const price = asNum(raw.Price);

  return emptyItem({
    id,
    slots: inventoryLocation === null ? [] : [Math.max(0, inventoryLocation - LOCATION_OFFSET)],
    material: normalizeMaterial(parts.type),
    amount: parts.amount ?? 1,
    name: parts.name ?? '',
    lore: parts.lore ?? [],
    viewPermission: raw.ExtraPermission === undefined ? null : asStr(raw.ExtraPermission),
    actions: parseActions(raw),
    price: priceType === 'money' && price !== null ? { buy: price, sell: null } : null,
    extra: pickExtra(raw, ITEM_KEYS),
  });
}

function writeItem(raw: Rec, item: GuiItem, original: GuiItem | null): void {
  const previous = original ?? emptyItem();
  if (original === null || item.material !== previous.material) {
    setEntry(raw, 'type', rawMaterial(item.material));
  }

  if (item.amount !== previous.amount) {
    const amount = item.amount === 1 ? null : String(item.amount);
    setEntry(raw, 'amount', amount);
  }

  if (item.name !== previous.name) {
    setEntry(raw, 'name', item.name || null);
  }

  if (!deepEqual(item.lore, previous.lore)) {
    const lore = item.lore.length === 0 ? null : item.lore.join('#');
    setEntry(raw, 'lore', lore);
  }

  if (!deepEqual(item.slots, previous.slots)) {
    if (item.slots.length === 0) {
      delete raw.InventoryLocation;
    } else {
      raw.InventoryLocation = item.slots[0] + LOCATION_OFFSET;
    }
  }

  patch(raw, 'ExtraPermission', item.viewPermission, previous.viewPermission, item.viewPermission === null);

  if (!deepEqual(item.actions, previous.actions)) {
    writeActions(raw, item.actions);
  }

  writeMoneyPrice(raw, item.price?.buy ?? null, previous.price?.buy ?? null);
  applyExtra(raw, ITEM_KEYS, item.extra, previous.extra);
}

function parseDoc(doc: unknown): GuiMenu {
  const root = asRec(doc);
  const shop = asRec(root.shop);
  const items = parseItems(shop, parseItem);
  const maxSlot = items.reduce((highest, item) => Math.max(highest, ...item.slots), 0);

  return emptyMenu('bossshoppro', 'legacy', {
    title: asStr(root.DisplayName ?? root.ShopName),
    rows: sizeToRows(maxSlot + 1),
    items,
    extra: pickExtra(root, MENU_KEYS),
  });
}

export const bossShopProAdapter: GuiPluginAdapter = {
  id: 'bossshoppro',
  name: 'BossShopPro',
  website: 'https://www.spigotmc.org/resources/222/',
  textFormat: 'legacy',
  menuDirectories: ['plugins/BossShopPro/shops'],
  extensions: ['.yml', '.yaml'],

  detect(path, doc) {
    const root = asRec(doc);
    const shop = Object.values(asRec(root.shop));

    return detectScore([
      [pathHas(path, 'bossshop'), 0.5],
      ['ShopName' in root, 0.5],
      [isRec(root.shop), 0.2],
      [shop.some((item) => isRec(item) && ('MenuItem' in item || 'RewardType' in item)), 0.3],
    ]);
  },

  parse: parseDoc,

  serialize(menu, original) {
    const previous = parseDoc(original);
    const root = cloneDeep(asRec(original));

    const usesShopName = 'ShopName' in root && !('DisplayName' in root);
    patch(root, usesShopName ? 'ShopName' : 'DisplayName', menu.title, previous.title, false);

    syncKeyed(root, 'shop', menu.items, previous.items, writeItem);

    applyExtra(root, MENU_KEYS, menu.extra, previous.extra);

    return root;
  },

  template(name) {
    const id = name.replace(/[^A-Za-z0-9_]+/g, '_') || 'Shop';
    return { ShopName: id, DisplayName: `&8${name}`, shop: {} };
  },

  capabilities: {
    multiSlot: false,
    prices: true,
    clickTypes: false,
    viewPermission: true,
    priority: false,
    updateInterval: false,
    openCommands: false,
  },
};
