import type {
  TextFormat,
  GuiClickType,
  GuiActionKind,
  GuiPluginId,
  GuiAction,
  GuiItem,
  GuiMenu,
  Rec,
} from '../types/menu.ts';
import { deepEqual } from '../lib/deepEqual.ts';

export { deepEqual };

export const CLICK_TYPES: GuiClickType[] = ['any', 'left', 'right', 'shift_left', 'shift_right', 'middle'];

export const ACTION_KINDS: GuiActionKind[] = [
  'command',
  'console',
  'message',
  'open',
  'close',
  'sound',
  'buy',
  'sell',
  'raw',
];

export function inventorySize(menu: Pick<GuiMenu, 'rows' | 'inventoryType'>): number {
  if (menu.inventoryType === 'hopper') {
    return 5;
  }
  if (menu.inventoryType === 'dispenser' || menu.inventoryType === 'dropper') {
    return 9;
  }

  return clampRows(menu.rows) * 9;
}

export function clampRows(rows: number): number {
  if (!Number.isFinite(rows)) {
    return 3;
  }

  return Math.min(6, Math.max(1, Math.round(rows)));
}

export function sizeToRows(size: number): number {
  return clampRows(Math.ceil(size / 9));
}

export function emptyItem(overrides: Partial<GuiItem> = {}): GuiItem {
  return {
    id: '',
    slots: [],
    material: 'stone',
    amount: 1,
    name: '',
    lore: [],
    glow: false,
    customModelData: null,
    priority: null,
    viewPermission: null,
    actions: [],
    price: null,
    extra: {},
    ...overrides,
  };
}

export function emptyMenu(plugin: GuiPluginId, textFormat: TextFormat, overrides: Partial<GuiMenu> = {}): GuiMenu {
  return {
    plugin,
    title: '',
    rows: 3,
    inventoryType: 'chest',
    openCommands: [],
    openPermission: null,
    updateInterval: null,
    items: [],
    extra: {},
    textFormat,
    ...overrides,
  };
}

export function defaultAction(kind: GuiActionKind = 'command'): GuiAction {
  return { kind, value: '', click: 'any' };
}

export function isRec(value: unknown): value is Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

export function asRec(value: unknown): Rec {
  return isRec(value) ? value : {};
}

export function asStr(value: unknown, fallback = ''): string {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  return fallback;
}

export function asNum(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }

  return null;
}

export function asNonnegativeNumber(value: unknown): number | null {
  const number = asNum(value);
  return number !== null && number >= 0 ? number : null;
}

export function asStrList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((entry) => asStr(entry));
  }
  if (typeof value === 'string') {
    return [value];
  }

  return [];
}

export function cloneDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((entry) => cloneDeep(entry)) as T;
  }
  if (value instanceof Date) {
    return new Date(value.getTime()) as T;
  }
  if (isRec(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, cloneDeep(entry)])) as T;
  }

  return value;
}

export function pickExtra(raw: Rec, modeled: readonly string[]): Rec {
  const entries = Object.entries(raw).filter(([key]) => !modeled.includes(key));

  return cloneDeep(Object.fromEntries(entries));
}

// A YAML key named "__proto__" is ordinary data, including when adding a new item.
function setEntry(raw: Rec, key: string, value: unknown): void {
  Object.defineProperty(raw, key, { value, enumerable: true, writable: true, configurable: true });
}

export function applyExtra(raw: Rec, modeled: readonly string[], next: Rec, previous: Rec): void {
  if (deepEqual(next, previous)) {
    return;
  }

  for (const key of Object.keys(previous)) {
    if (!Object.hasOwn(next, key) && !modeled.includes(key)) {
      delete raw[key];
    }
  }

  for (const [key, value] of Object.entries(next)) {
    if (modeled.includes(key)) {
      continue;
    }

    if (!Object.hasOwn(raw, key) || !deepEqual(value, previous[key])) {
      setEntry(raw, key, cloneDeep(value));
    }
  }
}

export function setOrDelete(raw: Rec, key: string, value: unknown, remove: boolean): void {
  if (remove) {
    delete raw[key];
  } else {
    raw[key] = value;
  }
}

export function uniqueKey(existing: Iterable<string>, base: string): string {
  const used = new Set(existing);
  const clean = base.trim() || 'item';
  if (!used.has(clean)) {
    return clean;
  }

  let suffix = 2;
  while (used.has(`${clean}_${suffix}`)) {
    suffix++;
  }

  return `${clean}_${suffix}`;
}

export function parseItems(container: Rec, parse: (id: string, raw: Rec) => GuiItem): GuiItem[] {
  const items: GuiItem[] = [];
  for (const [id, raw] of Object.entries(container)) {
    if (isRec(raw)) {
      items.push(parse(id, raw));
    }
  }

  return items;
}

export function writableSection(parent: Rec, key: string): Rec {
  const section = parent[key];
  if (isRec(section)) {
    return section;
  }
  if (section != null) {
    throw new Error(`The ${key} section is not a mapping. Edit it in the text editor.`);
  }

  const created = {};
  setEntry(parent, key, created);
  return created;
}

export function syncKeyed(
  parent: Rec,
  section: string | null,
  items: GuiItem[],
  originals: GuiItem[],
  write: (raw: Rec, item: GuiItem, original: GuiItem | null) => void,
): void {
  if (deepEqual(items, originals)) {
    return;
  }

  // ChestCommands stores items beside its settings. Only remove keys the adapter actually parsed.
  const container = section === null ? parent : writableSection(parent, section);
  const kept = new Set(items.map((item) => item.id));
  const originalById = new Map(originals.map((item) => [item.id, item]));
  for (const id of originalById.keys()) {
    if (!kept.has(id)) {
      delete container[id];
    }
  }

  for (const item of items) {
    const original = originalById.get(item.id);
    if (original) {
      if (!deepEqual(item, original)) {
        write(asRec(container[item.id]), item, original);
      }
      continue;
    }

    const key = uniqueKey(Object.keys(container), item.id);
    const raw: Rec = {};
    write(raw, item, null);
    setEntry(container, key, raw);
  }
}

export function openCommands(command: unknown): string[] {
  if (Array.isArray(command)) {
    return asStrList(command);
  }

  return asStr(command)
    .split(';')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function writeOpenCommands(raw: Rec, commands: string[], previous: string[]): void {
  if (deepEqual(commands, previous)) {
    return;
  }

  if (commands.length === 0) {
    delete raw.command;
  } else {
    raw.command = Array.isArray(raw.command) ? [...commands] : commands.join('; ');
  }
}

export function fileBaseName(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? path;
  return name.replace(/\.[^.]+$/, '');
}

export function pathHas(path: string, needle: string): boolean {
  return path.toLowerCase().replaceAll('\\', '/').includes(needle.toLowerCase());
}

export function patch(raw: Rec, key: string, next: unknown, prev: unknown, remove: boolean, force = false): void {
  if (!force && deepEqual(next, prev)) {
    return;
  }

  setOrDelete(raw, key, next, remove);
}

export function looksLikeTexture(value: string): boolean {
  return value.length >= 40 && /^[A-Za-z0-9+/=_-]+$/.test(value);
}

export function normalizeMaterial(value: unknown): string {
  const text = asStr(value).trim();
  if (text === '') {
    return 'stone';
  }

  return /^[A-Za-z0-9_:]+$/.test(text) ? text.toLowerCase().replace(/^minecraft:/, '') : text;
}

export function rawMaterial(material: string): string {
  return /^[a-z0-9_]+$/.test(material) ? material.toUpperCase() : material;
}

export function detectScore(parts: Array<[boolean, number]>): number {
  const score = parts.reduce((sum, [matched, weight]) => sum + (matched ? weight : 0), 0);

  return Math.max(0, Math.min(1, score));
}
