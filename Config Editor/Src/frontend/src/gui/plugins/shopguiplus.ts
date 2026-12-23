import type { GuiItem, GuiMenu, GuiPluginAdapter, Rec } from '../../types/menu.ts';
import {
  applyExtra,
  asNonnegativeNumber,
  asNum,
  asRec,
  writableSection,
  asStr,
  asStrList,
  cloneDeep,
  deepEqual,
  detectScore,
  emptyItem,
  emptyMenu,
  fileBaseName,
  isRec,
  normalizeMaterial,
  parseItems,
  patch,
  pathHas,
  pickExtra,
  rawMaterial,
  sizeToRows,
  syncKeyed,
} from '../model.ts';
import { writeSingleSlot } from '../slots.ts';
import { writeShopPrices } from './shopPrices.ts';

const ITEM_KEYS = ['type', 'item', 'buyPrice', 'sellPrice', 'slot', 'commands'];
const SHOP_KEYS = ['name', 'size', 'items'];

function findShop(root: Rec): Rec | null {
  for (const container of [asRec(root.shops), root]) {
    for (const shop of Object.values(container)) {
      if (isRec(shop) && isRec(shop.items)) {
        return shop;
      }
    }
  }

  return null;
}

function itemCommands(item: GuiItem): string[] {
  return item.actions
    .filter((action) => action.kind === 'console' || action.kind === 'command')
    .map((action) => action.value);
}

function parseItem(id: string, raw: Rec): GuiItem {
  const icon = asRec(raw.item);
  const buy = asNonnegativeNumber(raw.buyPrice);
  const sell = asNonnegativeNumber(raw.sellPrice);
  const slot = asNonnegativeNumber(raw.slot);

  return emptyItem({
    id,
    slots: slot === null ? [] : [slot],
    material: normalizeMaterial(icon.material),
    amount: asNum(icon.quantity) ?? 1,
    name: asStr(icon.name),
    lore: asStrList(icon.lore),
    actions: asStrList(raw.commands).map((value) => ({ kind: 'console', value, click: 'any' })),
    price: asStr(raw.type).toLowerCase() === 'dummy' && buy === null && sell === null ? null : { buy, sell },
    extra: pickExtra(raw, ITEM_KEYS),
  });
}

function writeItem(raw: Rec, item: GuiItem, original: GuiItem | null): void {
  const previous = original ?? emptyItem();
  const isNew = original === null;
  const icon = asRec(raw.item);

  patch(icon, 'material', rawMaterial(item.material), rawMaterial(previous.material), false, isNew);
  patch(icon, 'quantity', item.amount, previous.amount, item.amount === 1);
  patch(icon, 'name', item.name, previous.name, item.name === '');
  patch(icon, 'lore', item.lore, previous.lore, item.lore.length === 0);
  if (Object.keys(icon).length > 0) {
    raw.item = icon;
  }

  if (isNew && !('type' in raw)) {
    raw.type = 'item';
  }

  writeSingleSlot(raw, item.slots, previous.slots);

  const writeNewPrices = isNew && item.price !== null;
  writeShopPrices(raw, { buy: 'buyPrice', sell: 'sellPrice' }, item.price, previous.price, writeNewPrices);

  const commands = itemCommands(item);
  patch(raw, 'commands', commands, itemCommands(previous), commands.length === 0);

  applyExtra(raw, ITEM_KEYS, item.extra, previous.extra);
}

function parseDoc(doc: unknown): GuiMenu {
  const shop = findShop(asRec(doc)) ?? {};
  const items = asRec(shop.items);

  return emptyMenu('shopguiplus', 'legacy', {
    title: asStr(shop.name),
    rows: sizeToRows(asNum(shop.size) ?? 54),
    items: parseItems(items, parseItem),
    extra: pickExtra(shop, SHOP_KEYS),
  });
}

export const shopGuiPlusAdapter: GuiPluginAdapter = {
  id: 'shopguiplus',
  name: 'ShopGUIPlus',
  website: 'https://docs.brcdev.net',
  textFormat: 'legacy',
  menuDirectories: ['plugins/ShopGUIPlus/shops'],
  extensions: ['.yml', '.yaml'],

  detect(path, doc) {
    const root = asRec(doc);
    const shop = findShop(root);
    const items = Object.values(asRec(shop?.items));

    return detectScore([
      [pathHas(path, 'shopguiplus'), 0.5],
      [shop !== null, 0.3],
      [items.some((item) => isRec(item) && ('buyPrice' in item || 'sellPrice' in item)), 0.4],
      [items.some((item) => isRec(item) && 'type' in item), 0.2],
      [!('pages' in root) && shop !== null, 0.1],
    ]);
  },

  parse: parseDoc,

  serialize(menu, original) {
    const previous = parseDoc(original);
    const root = cloneDeep(asRec(original));
    if (deepEqual(menu, previous)) {
      return root;
    }

    const shop = findShop(root) ?? writableSection(root, 'shop');

    patch(shop, 'name', menu.title, previous.title, false);
    if (menu.rows !== previous.rows) {
      shop.size = menu.rows * 9;
    }

    syncKeyed(shop, 'items', menu.items, previous.items, writeItem);
    applyExtra(shop, SHOP_KEYS, menu.extra, previous.extra);

    return root;
  },

  template(name) {
    const id = fileBaseName(name).replace(/[^A-Za-z0-9_]+/g, '_') || 'shop';
    return { [id]: { name: `&8${name}`, size: 54, items: {} } };
  },

  capabilities: {
    multiSlot: false,
    prices: true,
    clickTypes: false,
    viewPermission: false,
    priority: false,
    updateInterval: false,
    openCommands: false,
  },
};
