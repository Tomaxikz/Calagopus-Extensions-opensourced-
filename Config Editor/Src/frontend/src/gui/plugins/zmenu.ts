import type { GuiItem, GuiMenu, GuiPluginAdapter, Rec } from '../../types/menu.ts';
import {
  applyExtra,
  asNum,
  asRec,
  asStr,
  asStrList,
  cloneDeep,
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
  sizeToRows,
  syncKeyed,
} from '../model.ts';
import { permissionOf, writePermission } from '../requirements.ts';
import { parseSlotSpec, writeSlotSpec } from '../slots.ts';
import { readActions, writeActions } from './zmenuActions.ts';

const ITEM_KEYS = ['slot', 'slots', 'item', 'actions', 'priority', 'view_requirement'];
const MENU_KEYS = ['name', 'size', 'items'];

function parseItem(id: string, raw: Rec): GuiItem {
  const icon = asRec(raw.item);
  return emptyItem({
    id,
    slots: parseSlotSpec(raw.slots ?? raw.slot),
    material: normalizeMaterial(icon.material),
    amount: asNum(icon.amount) ?? 1,
    name: asStr(icon.name),
    lore: asStrList(icon.lore),
    glow: icon.glow === true,
    customModelData: asNum(icon.modelID),
    priority: asNum(raw.priority),
    viewPermission: permissionOf(raw.view_requirement, 'permission'),
    actions: readActions(raw.actions),
    extra: pickExtra(raw, ITEM_KEYS),
  });
}

function writeItem(raw: Rec, item: GuiItem, original: GuiItem | null): void {
  const previous = original ?? emptyItem();
  const icon = asRec(raw.item);
  const material = rawMaterial(item.material);
  const previousMaterial = rawMaterial(previous.material);

  patch(icon, 'material', material, previousMaterial, false, original === null);
  patch(icon, 'name', item.name, previous.name, item.name === '');
  patch(icon, 'lore', item.lore, previous.lore, item.lore.length === 0);
  patch(icon, 'amount', item.amount, previous.amount, item.amount === 1);
  patch(icon, 'glow', item.glow, previous.glow, !item.glow);
  patch(icon, 'modelID', item.customModelData, previous.customModelData, item.customModelData === null);
  if (Object.keys(icon).length > 0) {
    raw.item = icon;
  }

  writeSlotSpec(raw, item.slots, previous.slots);

  patch(raw, 'priority', item.priority, previous.priority, item.priority === null);
  writePermission(raw, 'view_requirement', 'permission', item.viewPermission, previous.viewPermission);
  writeActions(raw, item.actions, previous.actions);
  applyExtra(raw, ITEM_KEYS, item.extra, previous.extra);
}

function parseDoc(doc: unknown): GuiMenu {
  const root = asRec(doc);
  const items = asRec(root.items);

  return emptyMenu('zmenu', 'minimessage', {
    title: asStr(root.name),
    rows: sizeToRows(asNum(root.size) ?? 27),
    items: parseItems(items, parseItem),
    extra: pickExtra(root, MENU_KEYS),
  });
}

export const zMenuAdapter: GuiPluginAdapter = {
  id: 'zmenu',
  name: 'zMenu',
  website: 'https://docs.zmenu.dev',
  textFormat: 'minimessage',
  menuDirectories: ['plugins/zMenu/inventories'],
  extensions: ['.yml', '.yaml'],

  detect(path, doc) {
    const r = asRec(doc);
    const items = Object.values(asRec(r.items));

    return detectScore([
      [pathHas(path, 'zmenu'), 0.5],
      ['name' in r && 'size' in r, 0.2],
      [isRec(r.items), 0.1],
      [items.some((i) => isRec(i) && isRec(i.item)), 0.4],
      [items.some((i) => isRec(i) && Array.isArray(i.actions)), 0.1],
    ]);
  },

  parse: parseDoc,

  serialize(menu, original) {
    const base = parseDoc(original);
    const root = cloneDeep(asRec(original));
    if (menu.title !== base.title) {
      root.name = menu.title;
    }
    if (menu.rows !== base.rows) {
      root.size = menu.rows * 9;
    }

    syncKeyed(root, 'items', menu.items, base.items, writeItem);
    applyExtra(root, MENU_KEYS, menu.extra, base.extra);

    return root;
  },

  template(name) {
    return { name: `<dark_gray>${name}`, size: 27, items: {} };
  },

  capabilities: {
    multiSlot: true,
    prices: false,
    clickTypes: false,
    viewPermission: true,
    priority: true,
    updateInterval: false,
    openCommands: false,
  },
};
