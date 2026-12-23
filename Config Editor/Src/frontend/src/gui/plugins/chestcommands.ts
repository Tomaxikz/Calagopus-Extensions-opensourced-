import type { GuiAction, GuiItem, GuiMenu, GuiPluginAdapter, Rec } from '../../types/menu.ts';
import {
  applyExtra,
  asNum,
  asRec,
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
  openCommands,
  writeOpenCommands,
  patch,
  pathHas,
  pickExtra,
  rawMaterial,
  syncKeyed,
} from '../model.ts';
import { chestPositionToSlot, slotToChestPosition } from '../slots.ts';
import { COMMAND_PREFIXES, formatPrefixedAction, parsePrefixedAction } from './prefixedActions.ts';

const SETTINGS = 'menu-settings';
const ITEM_KEYS = [
  'MATERIAL',
  'POSITION-X',
  'POSITION-Y',
  'AMOUNT',
  'NAME',
  'LORE',
  'PRICE',
  'VIEW-PERMISSION',
  'ACTIONS',
];

const SETTINGS_KEYS = ['name', 'rows', 'command', 'auto-refresh'];

function parseAction(text: string): GuiAction {
  return parsePrefixedAction(text.trim(), COMMAND_PREFIXES, 'any') ?? { kind: 'raw', value: text, click: 'any' };
}

function formatActions(actions: GuiAction[]): string[] {
  const commands: string[] = [];
  for (const action of actions) {
    const command = action.kind === 'raw' ? action.value : formatPrefixedAction(action, COMMAND_PREFIXES);
    if (command !== null) {
      commands.push(command);
    }
  }

  return commands;
}

function parseItem(id: string, raw: Rec): GuiItem {
  const x = asNum(raw['POSITION-X']);
  const y = asNum(raw['POSITION-Y']);
  const price = asNum(raw.PRICE);

  return emptyItem({
    id,
    slots: x !== null && y !== null && x >= 1 && y >= 1 ? [chestPositionToSlot(x, y)] : [],
    material: normalizeMaterial(raw.MATERIAL),
    amount: asNum(raw.AMOUNT) ?? 1,
    name: asStr(raw.NAME),
    lore: asStrList(raw.LORE),
    viewPermission: raw['VIEW-PERMISSION'] === undefined ? null : asStr(raw['VIEW-PERMISSION']),
    actions: asStrList(raw.ACTIONS).map(parseAction),
    price: price === null ? null : { buy: price, sell: null },
    extra: pickExtra(raw, ITEM_KEYS),
  });
}

function writeItem(raw: Rec, item: GuiItem, original: GuiItem | null): void {
  const previous = original ?? emptyItem();
  patch(raw, 'MATERIAL', rawMaterial(item.material), rawMaterial(previous.material), false, original === null);
  if (!deepEqual(item.slots, previous.slots)) {
    if (item.slots.length === 0) {
      delete raw['POSITION-X'];
      delete raw['POSITION-Y'];
    } else {
      const position = slotToChestPosition(item.slots[0]);
      raw['POSITION-X'] = position.x;
      raw['POSITION-Y'] = position.y;
    }
  }

  patch(raw, 'AMOUNT', item.amount, previous.amount, item.amount === 1);
  patch(raw, 'NAME', item.name, previous.name, item.name === '');
  patch(raw, 'LORE', item.lore, previous.lore, item.lore.length === 0);
  patch(raw, 'VIEW-PERMISSION', item.viewPermission, previous.viewPermission, item.viewPermission === null);

  const buyPrice = item.price?.buy ?? null;
  patch(raw, 'PRICE', buyPrice, previous.price?.buy ?? null, buyPrice === null);

  const actions = formatActions(item.actions);
  const previousActions = formatActions(previous.actions);
  patch(raw, 'ACTIONS', actions, previousActions, item.actions.length === 0);

  applyExtra(raw, ITEM_KEYS, item.extra, previous.extra);
}

function parseDoc(doc: unknown): GuiMenu {
  const root = asRec(doc);
  const settings = asRec(root[SETTINGS]);
  const interval = asNum(settings['auto-refresh']);

  return emptyMenu('chestcommands', 'legacy', {
    title: asStr(settings.name),
    rows: clampRows(asNum(settings.rows) ?? 3),
    openCommands: openCommands(settings.command),
    updateInterval: interval,
    items: Object.keys(root)
      .filter((key) => key !== SETTINGS && isRec(root[key]))
      .map((key) => parseItem(key, asRec(root[key]))),
    extra: pickExtra(settings, SETTINGS_KEYS),
  });
}

export const chestCommandsAdapter: GuiPluginAdapter = {
  id: 'chestcommands',
  name: 'ChestCommands',
  website: 'https://github.com/filoghost/ChestCommands',
  textFormat: 'legacy',
  menuDirectories: ['plugins/ChestCommands/menu'],
  extensions: ['.yml', '.yaml'],

  detect(path, doc) {
    const root = asRec(doc);

    return detectScore([
      [pathHas(path, 'chestcommands'), 0.5],
      [isRec(root[SETTINGS]), 0.7],
      [Object.values(root).some((item) => isRec(item) && ('POSITION-X' in item || 'MATERIAL' in item)), 0.2],
    ]);
  },

  parse: parseDoc,

  serialize(menu, original) {
    const base = parseDoc(original);
    const root = cloneDeep(asRec(original));
    const settings = asRec(root[SETTINGS]);
    patch(settings, 'name', menu.title, base.title, false);
    patch(settings, 'rows', menu.rows, base.rows, false);
    writeOpenCommands(settings, menu.openCommands, base.openCommands);

    patch(settings, 'auto-refresh', menu.updateInterval, base.updateInterval, menu.updateInterval === null);
    applyExtra(settings, SETTINGS_KEYS, menu.extra, base.extra);
    if (Object.keys(settings).length > 0) {
      root[SETTINGS] = settings;
    }

    syncKeyed(root, null, menu.items, base.items, writeItem);

    return root;
  },

  template(name) {
    return {
      [SETTINGS]: { name: `&8${name}`, rows: 3, command: name.toLowerCase().replace(/[^a-z0-9_]+/g, '_') || 'menu' },
    };
  },

  capabilities: {
    multiSlot: false,
    prices: true,
    clickTypes: false,
    viewPermission: true,
    priority: false,
    updateInterval: true,
    openCommands: true,
  },
};
