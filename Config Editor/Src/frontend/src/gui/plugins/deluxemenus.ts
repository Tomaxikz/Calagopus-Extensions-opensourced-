import type {
  GuiAction,
  GuiClickType,
  GuiInventoryType,
  GuiItem,
  GuiMenu,
  GuiPluginAdapter,
  Rec,
} from '../../types/menu.ts';
import {
  applyExtra,
  asNum,
  asRec,
  asStr,
  asStrList,
  cloneDeep,
  deepEqual,
  detectScore,
  emptyItem,
  emptyMenu,
  isRec,
  looksLikeTexture,
  normalizeMaterial,
  parseItems,
  patch,
  pathHas,
  pickExtra,
  rawMaterial,
  setOrDelete,
  sizeToRows,
  syncKeyed,
} from '../model.ts';
import { permissionOf, writePermission } from '../requirements.ts';
import { parseSlotSpec, writeSlotSpec } from '../slots.ts';

const CLICK_KEYS: Array<[GuiClickType, string]> = [
  ['any', 'click_commands'],
  ['left', 'left_click_commands'],
  ['right', 'right_click_commands'],
  ['shift_left', 'shift_left_click_commands'],
  ['shift_right', 'shift_right_click_commands'],
  ['middle', 'middle_click_commands'],
];

const ITEM_KEYS = [
  'material',
  'slot',
  'slots',
  'amount',
  'display_name',
  'lore',
  'enchantment_glint_override',
  'model_data',
  'priority',
  'view_requirement',
  ...CLICK_KEYS.map((c) => c[1]),
];

const MENU_KEYS = [
  'menu_title',
  'open_command',
  'size',
  'inventory_type',
  'open_requirement',
  'update_interval',
  'items',
];

const TAG_KINDS: Record<string, GuiAction['kind']> = {
  player: 'command',
  console: 'console',
  message: 'message',
  openguimenu: 'open',
  openmenu: 'open',
  close: 'close',
  sound: 'sound',
};

function parseCommand(text: string, click: GuiClickType): GuiAction {
  const m = /^\s*\[(\w+)\]\s?(.*)$/s.exec(text);
  if (m) {
    const tag = m[1].toLowerCase();
    if (Object.hasOwn(TAG_KINDS, tag)) {
      return { kind: TAG_KINDS[tag], value: m[2].trim(), click };
    }
  }

  return { kind: 'raw', value: text, click };
}

function formatCommand(a: GuiAction): string {
  switch (a.kind) {
    case 'command':
      return `[player] ${a.value}`;
    case 'console':
      return `[console] ${a.value}`;
    case 'message':
      return `[message] ${a.value}`;
    case 'open':
      return `[openguimenu] ${a.value}`;
    case 'close':
      return '[close]';
    case 'sound':
      return `[sound] ${a.value}`;
    default:
      return a.value;
  }
}

function parseMaterial(value: unknown): string {
  const text = asStr(value).trim();
  const m = /^(basehead|head|texture)-(.+)$/i.exec(text);
  if (m) {
    return `head:${m[2]}`;
  }

  return normalizeMaterial(text);
}

function formatMaterial(material: string): string {
  if (material.startsWith('head:')) {
    const spec = material.slice(5);
    return looksLikeTexture(spec) ? `basehead-${spec}` : `head-${spec}`;
  }

  return rawMaterial(material);
}

function parseItem(id: string, raw: Rec): GuiItem {
  const actions: GuiAction[] = [];
  for (const [click, key] of CLICK_KEYS) {
    for (const command of asStrList(raw[key])) {
      actions.push(parseCommand(command, click));
    }
  }

  return emptyItem({
    id,
    slots: parseSlotSpec(raw.slots ?? raw.slot),
    material: parseMaterial(raw.material),
    amount: asNum(raw.amount) ?? 1,
    name: asStr(raw.display_name),
    lore: asStrList(raw.lore),
    glow: raw.enchantment_glint_override === true,
    customModelData: asNum(raw.model_data),
    priority: asNum(raw.priority),
    viewPermission: permissionOf(raw.view_requirement, 'has permission'),
    actions,
    extra: pickExtra(raw, ITEM_KEYS),
  });
}

function writeItem(raw: Rec, item: GuiItem, original: GuiItem | null): void {
  const previous = original ?? emptyItem();
  patch(raw, 'material', formatMaterial(item.material), formatMaterial(previous.material), false, original === null);
  writeSlotSpec(raw, item.slots, previous.slots);

  patch(raw, 'amount', item.amount, previous.amount, item.amount === 1);
  patch(raw, 'display_name', item.name, previous.name, item.name === '');
  patch(raw, 'lore', item.lore, previous.lore, item.lore.length === 0);
  patch(raw, 'enchantment_glint_override', item.glow, previous.glow, !item.glow);
  patch(raw, 'model_data', item.customModelData, previous.customModelData, item.customModelData === null);
  patch(raw, 'priority', item.priority, previous.priority, item.priority === null);
  writePermission(raw, 'view_requirement', 'has permission', item.viewPermission, previous.viewPermission);

  for (const [click, key] of CLICK_KEYS) {
    const commands = item.actions.filter((action) => action.click === click);
    const previousCommands = previous.actions.filter((action) => action.click === click);
    if (!deepEqual(commands, previousCommands)) {
      setOrDelete(raw, key, commands.map(formatCommand), commands.length === 0);
    }
  }

  applyExtra(raw, ITEM_KEYS, item.extra, previous.extra);
}

function parseDoc(doc: unknown): GuiMenu {
  const raw = asRec(doc);
  const type = asStr(raw.inventory_type).toLowerCase();
  const inv: GuiInventoryType = type === 'hopper' || type === 'dispenser' || type === 'dropper' ? type : 'chest';
  const items = asRec(raw.items);

  return emptyMenu('deluxemenus', 'legacy', {
    title: asStr(raw.menu_title),
    rows: sizeToRows(asNum(raw.size) ?? 27),
    inventoryType: inv,
    openCommands: asStrList(raw.open_command),
    openPermission: permissionOf(raw.open_requirement, 'has permission'),
    updateInterval: asNum(raw.update_interval),
    items: parseItems(items, parseItem),
    extra: pickExtra(raw, MENU_KEYS),
  });
}

export const deluxeMenusAdapter: GuiPluginAdapter = {
  id: 'deluxemenus',
  name: 'DeluxeMenus',
  website: 'https://wiki.helpch.at/clips-plugins/deluxemenus',
  textFormat: 'legacy',
  menuDirectories: ['plugins/DeluxeMenus/gui_menus'],
  extensions: ['.yml', '.yaml'],

  detect(path, doc) {
    const r = asRec(doc);
    return detectScore([
      [pathHas(path, 'deluxemenus'), 0.5],
      ['menu_title' in r, 0.5],
      [isRec(r.items), 0.1],
      ['open_command' in r || 'size' in r, 0.1],
    ]);
  },

  parse: parseDoc,

  serialize(menu, original) {
    const base = parseDoc(original);
    const root = cloneDeep(asRec(original));
    patch(root, 'menu_title', menu.title, base.title, false);
    if (menu.rows !== base.rows) {
      root.size = menu.rows * 9;
    }
    const inventoryType = menu.inventoryType.toUpperCase();
    const previousInventoryType = base.inventoryType.toUpperCase();
    patch(root, 'inventory_type', inventoryType, previousInventoryType, menu.inventoryType === 'chest');
    if (!deepEqual(menu.openCommands, base.openCommands)) {
      if (menu.openCommands.length === 0) {
        delete root.open_command;
      } else if (menu.openCommands.length === 1) {
        root.open_command = menu.openCommands[0];
      } else {
        root.open_command = [...menu.openCommands];
      }
    }

    writePermission(root, 'open_requirement', 'has permission', menu.openPermission, base.openPermission);
    patch(root, 'update_interval', menu.updateInterval, base.updateInterval, menu.updateInterval === null);

    syncKeyed(root, 'items', menu.items, base.items, writeItem);
    applyExtra(root, MENU_KEYS, menu.extra, base.extra);

    return root;
  },

  template(name) {
    return {
      menu_title: `&8${name}`,
      open_command: name.toLowerCase().replace(/[^a-z0-9_]+/g, '_') || 'menu',
      size: 27,
      items: {},
    };
  },

  capabilities: {
    multiSlot: true,
    prices: false,
    clickTypes: true,
    viewPermission: true,
    priority: true,
    updateInterval: true,
    openCommands: true,
  },
};
