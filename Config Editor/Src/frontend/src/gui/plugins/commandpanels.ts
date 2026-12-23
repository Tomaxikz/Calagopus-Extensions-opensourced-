import type { GuiAction, GuiItem, GuiMenu, GuiPluginAdapter, Rec } from '../../types/menu.ts';
import {
  applyExtra,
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
  fileBaseName,
  isRec,
  normalizeMaterial,
  openCommands,
  writeOpenCommands,
  parseItems,
  patch,
  pathHas,
  pickExtra,
  rawMaterial,
} from '../model.ts';
import { type ActionPrefixes, formatPrefixedAction, parsePrefixedAction } from './prefixedActions.ts';

const ITEM_KEYS = ['material', 'name', 'lore', 'stack', 'enchanted', 'custom-model-data', 'commands'];
const PANEL_KEYS = ['title', 'rows', 'perm', 'command', 'item'];

const PREFIXES: ActionPrefixes = [
  ['console=', 'console'],
  ['msg=', 'message'],
  ['open=', 'open'],
  ['sound=', 'sound'],
];

function parseCommand(text: string): GuiAction {
  const trimmed = text.trim();
  if (trimmed === 'cpc') {
    return { kind: 'close', value: '', click: 'any' };
  }

  const command = parsePrefixedAction(trimmed, PREFIXES, 'any');
  if (command) {
    return command;
  }

  if (/^[a-z-]+=/i.test(trimmed)) {
    return { kind: 'raw', value: text, click: 'any' };
  }

  return { kind: 'command', value: text, click: 'any' };
}

function formatCommand(action: GuiAction): string {
  if (action.kind === 'close') {
    return 'cpc';
  }

  return formatPrefixedAction(action, PREFIXES) ?? action.value;
}

function firstPanel(doc: unknown): Rec {
  const panels = asRec(asRec(doc).panels);
  const [key] = Object.keys(panels);

  return key === undefined ? {} : asRec(panels[key]);
}

function parseItem(id: string, raw: Rec): GuiItem {
  const slot = Number(id);
  const enchanted = raw.enchanted;

  return emptyItem({
    id,
    slots: Number.isInteger(slot) && slot >= 0 ? [slot] : [],
    material: normalizeMaterial(raw.material),
    amount: asNum(raw.stack) ?? 1,
    name: asStr(raw.name),
    lore: asStrList(raw.lore),
    glow: enchanted === true || enchanted === 'true',
    customModelData: asNum(raw['custom-model-data']),
    actions: asStrList(raw.commands).map(parseCommand),
    extra: pickExtra(raw, ITEM_KEYS),
  });
}

function writeItem(raw: Rec, item: GuiItem, original: GuiItem | null): void {
  const previous = original ?? emptyItem();
  patch(raw, 'material', rawMaterial(item.material), rawMaterial(previous.material), false, original === null);
  patch(raw, 'name', item.name, previous.name, item.name === '');
  patch(raw, 'lore', item.lore, previous.lore, item.lore.length === 0);
  patch(raw, 'stack', item.amount, previous.amount, item.amount === 1);
  patch(raw, 'enchanted', item.glow, previous.glow, !item.glow);
  patch(raw, 'custom-model-data', item.customModelData, previous.customModelData, item.customModelData === null);

  const commands = item.actions.map(formatCommand);
  const previousCommands = previous.actions.map(formatCommand);
  patch(raw, 'commands', commands, previousCommands, commands.length === 0);

  applyExtra(raw, ITEM_KEYS, item.extra, previous.extra);
}

function writeSlots(items: Rec, edited: GuiItem[], originals: GuiItem[]): Rec {
  const originalById = new Map(originals.map((item) => [item.id, item]));
  const slots = new Map(Object.entries(items));
  // Clear the original positions first so swapping two items cannot overwrite either one.
  for (const item of originals) {
    slots.delete(item.id);
  }

  for (const item of edited) {
    const original = originalById.get(item.id);
    if (!original) {
      continue;
    }

    const raw = asRec(items[item.id]);
    writeItem(raw, item, original);
    const moved = item.slots.length > 0 && !deepEqual(item.slots, original.slots);
    const key = moved ? String(item.slots[0]) : item.id;
    if (slots.has(key)) {
      throw new Error(`Slot ${key} is already in use. Move one of the items before saving.`);
    }

    slots.set(key, raw);
  }

  for (const item of edited) {
    if (originalById.has(item.id)) {
      continue;
    }

    let slot = item.slots[0] ?? 0;
    if (slots.has(String(slot))) {
      slot = 0;
      while (slots.has(String(slot))) {
        slot++;
      }
    }

    const raw: Rec = {};
    writeItem(raw, item, null);
    slots.set(String(slot), raw);
  }

  return Object.fromEntries(slots);
}

function parseDoc(doc: unknown): GuiMenu {
  const panel = firstPanel(doc);
  const items = asRec(panel.item);
  return emptyMenu('commandpanels', 'legacy', {
    title: asStr(panel.title),
    rows: clampRows(asNum(panel.rows) ?? 3),
    openCommands: openCommands(panel.command),
    openPermission: panel.perm === undefined ? null : asStr(panel.perm),
    items: parseItems(items, parseItem),
    extra: pickExtra(panel, PANEL_KEYS),
  });
}

export const commandPanelsAdapter: GuiPluginAdapter = {
  id: 'commandpanels',
  name: 'CommandPanels',
  website: 'https://commandpanels.net',
  textFormat: 'legacy',
  menuDirectories: ['plugins/CommandPanels/panels'],
  extensions: ['.yml', '.yaml'],

  detect(path, doc) {
    const root = asRec(doc);
    const panel = firstPanel(root);

    return detectScore([
      [pathHas(path, 'commandpanels'), 0.5],
      [isRec(root.panels), 0.5],
      [isRec(panel.item), 0.2],
    ]);
  },

  parse: parseDoc,

  serialize(menu, original) {
    const base = parseDoc(original);
    const root = cloneDeep(asRec(original));
    if (deepEqual(menu, base)) {
      return root;
    }

    const panels = writableSection(root, 'panels');
    const key = Object.keys(panels)[0] ?? 'panel';
    const panel = writableSection(panels, key);
    patch(panel, 'title', menu.title, base.title, false);
    patch(panel, 'rows', menu.rows, base.rows, false);
    patch(panel, 'perm', menu.openPermission, base.openPermission, menu.openPermission === null);
    writeOpenCommands(panel, menu.openCommands, base.openCommands);

    if (!deepEqual(menu.items, base.items)) {
      panel.item = writeSlots(writableSection(panel, 'item'), menu.items, base.items);
    }

    applyExtra(panel, PANEL_KEYS, menu.extra, base.extra);

    return root;
  },

  template(name) {
    const key =
      fileBaseName(name)
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_') || 'panel';
    return {
      panels: {
        [key]: {
          title: `&8${name}`,
          rows: 3,
          perm: `commandpanel.panel.${key}`,
          command: key,
          empty: 'BLACK_STAINED_GLASS_PANE',
          item: {},
        },
      },
    };
  },

  capabilities: {
    multiSlot: false,
    prices: false,
    clickTypes: false,
    viewPermission: false,
    priority: false,
    updateInterval: false,
    openCommands: true,
  },
};
