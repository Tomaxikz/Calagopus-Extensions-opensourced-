import type { GuiAction, GuiClickType, GuiItem, GuiMenu, GuiPluginAdapter, Rec } from '../../types/menu.ts';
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
  isRec,
  normalizeMaterial,
  parseItems,
  patch,
  setOrDelete,
  pathHas,
  pickExtra,
  rawMaterial,
} from '../model.ts';
import { buildShape, shapeChars, shapeSlots } from '../slots.ts';
import { COMMAND_PREFIXES, formatPrefixedAction, parsePrefixedAction } from './prefixedActions.ts';

const CLICKS: Array<[GuiClickType, string]> = [
  ['any', 'all'],
  ['left', 'left'],
  ['right', 'right'],
  ['shift_left', 'shift_left'],
  ['shift_right', 'shift_right'],
  ['middle', 'middle'],
];

const ITEM_KEYS = ['display', 'actions'];
const MENU_KEYS = ['Title', 'Shape', 'Icons', 'Bindings'];
const CHAR_POOL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@$%&*+=?~';

function parseAction(text: string, click: GuiClickType): GuiAction {
  const trimmed = text.trim();
  if (trimmed.toLowerCase() === 'close') {
    return { kind: 'close', value: '', click };
  }

  // TrMenu also accepts whitespace before the colon.
  const command = trimmed.replace(/^(\w+)\s+:/, '$1:');
  return parsePrefixedAction(command, COMMAND_PREFIXES, click) ?? { kind: 'raw', value: text, click };
}

function formatAction(action: GuiAction): string {
  if (action.kind === 'close') {
    return 'close';
  }

  return formatPrefixedAction(action, COMMAND_PREFIXES) ?? action.value;
}

function clickOf(key: string): GuiClickType | null {
  const normalized = key.toLowerCase().replaceAll('-', '_');
  return CLICKS.find(([, name]) => name === normalized)?.[0] ?? null;
}

function parseActions(raw: unknown): GuiAction[] {
  if (Array.isArray(raw) || typeof raw === 'string') {
    return asStrList(raw).map((command) => parseAction(command, 'any'));
  }

  const actions: GuiAction[] = [];
  for (const [key, value] of Object.entries(asRec(raw))) {
    const click = clickOf(key);
    if (!click) {
      continue;
    }

    for (const command of asStrList(value)) {
      actions.push(parseAction(command, click));
    }
  }

  return actions;
}

function writeActions(raw: Rec, actions: GuiAction[], previous: GuiAction[]): void {
  const grouped = isRec(raw.actions);
  if (!grouped && actions.every((action) => action.click === 'any')) {
    setOrDelete(raw, 'actions', actions.map(formatAction), actions.length === 0);
    return;
  }

  const byClick = asRec(raw.actions);
  for (const [click, key] of CLICKS) {
    const next = actions.filter((action) => action.click === click);
    const before = previous.filter((action) => action.click === click);
    if (grouped && deepEqual(next, before)) {
      continue;
    }

    const names = Object.keys(byClick).filter((name) => clickOf(name) === click);
    for (const name of names) {
      delete byClick[name];
    }
    if (next.length > 0) {
      byClick[names[0] ?? key] = next.map(formatAction);
    }
  }

  setOrDelete(raw, 'actions', byClick, Object.keys(byClick).length === 0);
}

function parseItem(id: string, raw: Rec, shape: string[]): GuiItem {
  const display = asRec(raw.display);
  const material = display.mats ?? display.material;

  return emptyItem({
    id,
    slots: shapeSlots(shape, id),
    material: normalizeMaterial(Array.isArray(material) ? material[0] : material),
    amount: asNum(display.amount) ?? 1,
    name: asStr(Array.isArray(display.name) ? display.name[0] : display.name),
    lore: asStrList(display.lore),
    glow: display.shiny === true,
    actions: parseActions(raw.actions),
    extra: pickExtra(raw, ITEM_KEYS),
  });
}

function writeItem(raw: Rec, item: GuiItem, original: GuiItem | null): void {
  const previous = original ?? emptyItem();
  const display = asRec(raw.display);
  if (original === null || item.material !== previous.material) {
    const key = 'material' in display && !('mats' in display) ? 'material' : 'mats';
    const material = display[key];
    const nextMaterial = rawMaterial(item.material);
    if (Array.isArray(material)) {
      material[0] = nextMaterial;
    } else {
      display[key] = nextMaterial;
    }
  }

  if (item.name !== previous.name) {
    if (Array.isArray(display.name)) {
      display.name[0] = item.name;
    } else {
      setOrDelete(display, 'name', item.name, item.name === '');
    }
  }

  patch(display, 'lore', item.lore, previous.lore, item.lore.length === 0);
  patch(display, 'amount', item.amount, previous.amount, item.amount === 1);
  patch(display, 'shiny', item.glow, previous.glow, !item.glow);
  if (Object.keys(display).length > 0) {
    raw.display = display;
  }

  if (!deepEqual(item.actions, previous.actions)) {
    writeActions(raw, item.actions, previous.actions);
  }
  applyExtra(raw, ITEM_KEYS, item.extra, previous.extra);
}

function parseDoc(doc: unknown): GuiMenu {
  const root = asRec(doc);
  const shape = asStrList(root.Shape);
  const icons = asRec(root.Icons);

  return emptyMenu('trmenu', 'legacy', {
    title: asStr(Array.isArray(root.Title) ? root.Title[0] : root.Title),
    rows: clampRows(shape.length || 3),
    openCommands: asStrList(asRec(root.Bindings).Commands),
    items: parseItems(icons, (id, icon) => parseItem(id, icon, shape)),
    extra: pickExtra(root, MENU_KEYS),
  });
}

function writeIcons(root: Rec, menu: GuiMenu, base: GuiMenu): void {
  const icons = writableSection(root, 'Icons');
  const originalById = new Map(base.items.map((item) => [item.id, item]));
  const kept = new Set(menu.items.map((item) => item.id));
  const removed = new Set<string>();
  for (const item of base.items) {
    if (!kept.has(item.id)) {
      delete icons[item.id];
      removed.add(item.id);
    }
  }

  const shape = asStrList(root.Shape);
  const taken = new Set([...Object.keys(icons), ...shapeChars(shape)]);
  const placements = new Map<string, number[]>();
  let rebuild = menu.rows !== base.rows || removed.size > 0;
  for (const item of menu.items) {
    const original = originalById.get(item.id);
    if (original) {
      if (!deepEqual(item, original)) {
        writeItem(asRec(icons[item.id]), item, original);
      }
      if (!deepEqual(item.slots, original.slots)) {
        rebuild = true;
      }
      placements.set(item.id, item.slots);
      continue;
    }

    const keepId = Array.from(item.id).length === 1 && item.id !== ' ' && !taken.has(item.id);
    const character = keepId ? item.id : Array.from(CHAR_POOL).find((candidate) => !taken.has(candidate));
    if (!character) {
      throw new Error('No unused TrMenu characters remain. Remove an icon before adding another.');
    }

    const raw: Rec = {};
    writeItem(raw, item, null);
    icons[character] = raw;
    taken.add(character);
    placements.set(character, item.slots);
    rebuild = true;
  }

  if (!rebuild) {
    return;
  }

  // Keep unmodeled glyphs unless the user explicitly placed a new item over one.
  const layout = new Map<string, number[]>();
  for (const character of shapeChars(shape)) {
    if (!placements.has(character) && !removed.has(character)) {
      layout.set(character, shapeSlots(shape, character));
    }
  }
  for (const [character, slots] of placements) {
    layout.set(character, slots);
  }

  root.Shape = buildShape(menu.rows, layout);
}

export const trMenuAdapter: GuiPluginAdapter = {
  id: 'trmenu',
  name: 'TrMenu',
  website: 'https://trmenu.trixey.me',
  textFormat: 'legacy',
  menuDirectories: ['plugins/TrMenu/menus'],
  extensions: ['.yml', '.yaml'],

  detect(path, doc) {
    const root = asRec(doc);

    return detectScore([
      [pathHas(path, 'trmenu'), 0.5],
      ['Shape' in root, 0.4],
      [isRec(root.Icons), 0.4],
    ]);
  },

  parse: parseDoc,

  serialize(menu, original) {
    const base = parseDoc(original);
    const root = cloneDeep(asRec(original));
    if (menu.title !== base.title) {
      if (Array.isArray(root.Title)) {
        root.Title[0] = menu.title;
      } else {
        root.Title = menu.title;
      }
    }

    if (!deepEqual(menu.openCommands, base.openCommands)) {
      const bindings = writableSection(root, 'Bindings');
      if (menu.openCommands.length === 0) {
        delete bindings.Commands;
      } else {
        bindings.Commands = [...menu.openCommands];
      }

      if (Object.keys(bindings).length === 0) {
        delete root.Bindings;
      }
    }

    if (menu.rows !== base.rows || !deepEqual(menu.items, base.items)) {
      writeIcons(root, menu, base);
    }

    applyExtra(root, MENU_KEYS, menu.extra, base.extra);

    return root;
  },

  template(name) {
    return {
      Title: `&8${name}`,
      Shape: ['#########', '#       #', '#########'],
      Icons: {
        '#': { display: { mats: 'BLACK_STAINED_GLASS_PANE', name: ' ' } },
      },
      Bindings: { Commands: [name.toLowerCase().replace(/[^a-z0-9_]+/g, '_') || 'menu'] },
    };
  },

  capabilities: {
    multiSlot: true,
    prices: false,
    clickTypes: true,
    viewPermission: false,
    priority: false,
    updateInterval: false,
    openCommands: true,
  },
};
