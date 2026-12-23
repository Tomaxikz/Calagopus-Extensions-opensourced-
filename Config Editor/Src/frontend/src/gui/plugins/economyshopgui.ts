import type { GuiItem, GuiMenu, GuiPluginAdapter, Rec } from '../../types/menu.ts';
import {
  applyExtra,
  asNonnegativeNumber,
  asNum,
  asRec,
  writableSection,
  asStr,
  asStrList,
  clampRows,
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
import { writeSingleSlot } from '../slots.ts';
import { writeShopPrices } from './shopPrices.ts';

const ITEM_KEYS = ['material', 'buy', 'sell', 'slot', 'name', 'displayname', 'lore', 'displaylore'];
const PAGE_KEYS = ['gui-rows', 'title', 'items'];

function firstPage(root: Rec): Rec {
  const pages = asRec(root.pages);
  const [firstKey] = Object.keys(pages);
  return firstKey === undefined ? {} : asRec(pages[firstKey]);
}

function nameKey(raw: Rec): string {
  return 'displayname' in raw || !('name' in raw) ? 'displayname' : 'name';
}

function loreKey(raw: Rec): string {
  return 'displaylore' in raw || !('lore' in raw) ? 'displaylore' : 'lore';
}

function parseItem(id: string, raw: Rec): GuiItem {
  const slot = asNonnegativeNumber(raw.slot);

  return emptyItem({
    id,
    slots: slot === null ? [] : [slot],
    material: normalizeMaterial(raw.material),
    name: asStr(raw[nameKey(raw)]),
    lore: asStrList(raw[loreKey(raw)]),
    price: { buy: asNonnegativeNumber(raw.buy), sell: asNonnegativeNumber(raw.sell) },
    extra: pickExtra(raw, ITEM_KEYS),
  });
}

function writeItem(raw: Rec, item: GuiItem, original: GuiItem | null): void {
  const previous = original ?? emptyItem();
  const isNew = original === null;

  patch(raw, 'material', rawMaterial(item.material), rawMaterial(previous.material), false, isNew);
  writeSingleSlot(raw, item.slots, previous.slots);

  patch(raw, nameKey(raw), item.name, previous.name, item.name === '');
  patch(raw, loreKey(raw), item.lore, previous.lore, item.lore.length === 0);

  writeShopPrices(raw, { buy: 'buy', sell: 'sell' }, item.price, previous.price, isNew);

  applyExtra(raw, ITEM_KEYS, item.extra, previous.extra);
}

function parseDoc(doc: unknown): GuiMenu {
  const root = asRec(doc);
  const page = firstPage(root);
  const items = asRec(page.items);

  return emptyMenu('economyshopgui', 'legacy', {
    title: asStr(page.title),
    rows: clampRows(asNum(page['gui-rows']) ?? 6),
    items: parseItems(items, parseItem),
    extra: pickExtra(page, PAGE_KEYS),
  });
}

export const economyShopGuiAdapter: GuiPluginAdapter = {
  id: 'economyshopgui',
  name: 'EconomyShopGUI',
  website: 'https://gpplugins.gitbook.io/economyshopgui',
  textFormat: 'legacy',
  menuDirectories: ['plugins/EconomyShopGUI/shops'],
  extensions: ['.yml', '.yaml'],

  detect(path, doc) {
    const root = asRec(doc);
    const page = firstPage(root);
    const items = Object.values(asRec(page.items));

    return detectScore([
      [pathHas(path, 'economyshopgui'), 0.5],
      [isRec(root.pages), 0.4],
      ['gui-rows' in page, 0.3],
      [items.some((item) => isRec(item) && ('buy' in item || 'sell' in item)), 0.3],
    ]);
  },

  parse: parseDoc,

  serialize(menu, original) {
    const previous = parseDoc(original);
    const root = cloneDeep(asRec(original));
    if (deepEqual(menu, previous)) {
      return root;
    }

    const pages = writableSection(root, 'pages');
    const key = Object.keys(pages)[0] ?? 'page1';
    const page = writableSection(pages, key);

    patch(page, 'title', menu.title, previous.title, menu.title === '');
    patch(page, 'gui-rows', menu.rows, previous.rows, false);

    syncKeyed(page, 'items', menu.items, previous.items, writeItem);
    applyExtra(page, PAGE_KEYS, menu.extra, previous.extra);

    return root;
  },

  template(name) {
    return { pages: { page1: { 'gui-rows': 6, title: `&8${name}`, items: {} } } };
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
