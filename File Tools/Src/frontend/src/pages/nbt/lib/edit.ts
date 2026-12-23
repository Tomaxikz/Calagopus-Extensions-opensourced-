import { type ArrayTag, type NbtEntry, type NbtTag, type TagType } from './nbt.ts';
import { snbtKey } from './snbt.ts';

export type Path = readonly number[];

export const pathKey = (path: Path) => path.join('/');

export const childAt = (tag: NbtTag, index: number): NbtTag => {
  if (tag.type === 'compound') {
    return tag.value[index].tag;
  }
  if (tag.type === 'list') {
    return tag.value[index];
  }

  throw new Error(`A ${tag.type} tag has no children.`);
};

export const tagAt = (root: NbtTag, path: Path): NbtTag => path.reduce(childAt, root);

const updateAt = (tag: NbtTag, path: Path, update: (tag: NbtTag) => NbtTag): NbtTag => {
  if (!path.length) {
    return update(tag);
  }

  const [index, ...rest] = path;
  if (tag.type === 'compound') {
    const value = tag.value.slice();
    value[index] = { name: value[index].name, tag: updateAt(value[index].tag, rest, update) };

    return { ...tag, value };
  }
  if (tag.type === 'list') {
    const value = tag.value.slice();
    value[index] = updateAt(value[index], rest, update);

    return { ...tag, value };
  }

  throw new Error(`A ${tag.type} tag has no children.`);
};

export const defaultTag = (type: TagType): NbtTag => {
  switch (type) {
    case 'long':
      return { type, value: 0n };
    case 'string':
      return { type, value: '' };
    case 'byteArray':
      return { type, value: new Int8Array(0) };
    case 'intArray':
      return { type, value: new Int32Array(0) };
    case 'longArray':
      return { type, value: new BigInt64Array(0) };
    case 'list':
      return { type, itemType: null, value: [] };
    case 'compound':
      return { type, value: [] };
    default:
      return { type, value: 0 };
  }
};

export const uniqueName = (entries: readonly NbtEntry[], base: string) => {
  const taken = new Set(entries.map((entry) => entry.name));
  if (!taken.has(base)) {
    return base;
  }

  for (let n = 2; ; n++) {
    const candidate = `${base}${n}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
};

export const setTag = (root: NbtTag, path: Path, tag: NbtTag) => updateAt(root, path, () => tag);

export const setArrayItem = (root: NbtTag, path: Path, index: number, value: number | bigint) =>
  updateAt(root, path, (tag) => {
    const array = tag as ArrayTag;
    const next = array.value.slice() as typeof array.value;
    (next as { [index: number]: number | bigint })[index] = value;

    return { ...array, value: next } as NbtTag;
  });

export const resizeArray = (root: NbtTag, path: Path, index: number, remove: boolean) =>
  updateAt(root, path, (tag) => {
    const array = tag as ArrayTag;
    const values = Array.from(array.value as ArrayLike<number | bigint>);
    if (remove) {
      values.splice(index, 1);
    } else {
      values.splice(index, 0, array.type === 'longArray' ? 0n : 0);
    }
    if (array.type === 'byteArray') {
      return { type: array.type, value: Int8Array.from(values as number[]) };
    }
    if (array.type === 'intArray') {
      return { type: array.type, value: Int32Array.from(values as number[]) };
    }

    return { type: array.type, value: BigInt64Array.from(values as bigint[]) };
  });

export class EditError extends Error {
  constructor(public code: 'nameTaken' | 'nameEmpty' | 'wrongListType') {
    super(code);
  }
}

export const renameEntry = (root: NbtTag, parent: Path, index: number, name: string) =>
  updateAt(root, parent, (tag) => {
    if (tag.type !== 'compound') {
      return tag;
    }
    if (!name) {
      throw new EditError('nameEmpty');
    }
    if (tag.value.some((entry, i) => i !== index && entry.name === name)) {
      throw new EditError('nameTaken');
    }

    const value = tag.value.slice();
    value[index] = { name, tag: value[index].tag };

    return { ...tag, value };
  });

export const insertChild = (root: NbtTag, parent: Path, index: number, child: NbtTag, name = '') =>
  updateAt(root, parent, (tag) => {
    if (tag.type === 'compound') {
      const value = tag.value.slice();
      value.splice(index, 0, { name: uniqueName(tag.value, name || child.type), tag: child });

      return { ...tag, value };
    }
    if (tag.type === 'list') {
      if (tag.value.length && tag.itemType !== child.type) {
        throw new EditError('wrongListType');
      }

      const value = tag.value.slice();
      value.splice(index, 0, child);

      return { ...tag, itemType: child.type, value };
    }

    return tag;
  });

export const removeChild = (root: NbtTag, parent: Path, index: number) =>
  updateAt(root, parent, (tag) => {
    if (tag.type === 'compound') {
      return { ...tag, value: tag.value.filter((_, i) => i !== index) };
    }
    if (tag.type === 'list') {
      return { ...tag, value: tag.value.filter((_, i) => i !== index) };
    }

    return tag;
  });

export const duplicateChild = (root: NbtTag, parent: Path, index: number) => {
  const container = tagAt(root, parent);
  if (container.type === 'compound') {
    const entry = container.value[index];
    return insertChild(root, parent, index + 1, entry.tag, entry.name);
  }

  return insertChild(root, parent, index + 1, childAt(container, index));
};

export const moveChild = (root: NbtTag, parent: Path, from: number, to: number) =>
  updateAt(root, parent, (tag) => {
    if (tag.type !== 'compound' && tag.type !== 'list') {
      return tag;
    }

    const value = tag.value.slice() as unknown[];
    if (to < 0 || to >= value.length) {
      return tag;
    }

    const [moved] = value.splice(from, 1);
    value.splice(to, 0, moved);

    return { ...tag, value } as NbtTag;
  });

const INTEGER_RANGES = {
  byte: [-128, 127],
  short: [-32768, 32767],
  int: [-2147483648, 2147483647],
} as const;

const LONG_MIN = -(2n ** 63n);
const LONG_MAX = 2n ** 63n - 1n;

export type ParsedNumber = { value: number | bigint } | { error: 'notNumber' | 'outOfRange' };

export const parseNumber = (type: TagType, text: string): ParsedNumber => {
  const trimmed = text.trim().replace(/^(-?[\d.]+(?:e[+-]?\d+)?)[bslfd]$/i, '$1');
  if (type === 'long') {
    if (!/^[+-]?\d+$/.test(trimmed)) {
      return { error: 'notNumber' };
    }

    const value = BigInt(trimmed);
    return value < LONG_MIN || value > LONG_MAX ? { error: 'outOfRange' } : { value };
  }
  if (type === 'byte' || type === 'short' || type === 'int') {
    if (type === 'byte' && /^(true|false)$/i.test(trimmed)) {
      return { value: trimmed.toLowerCase() === 'true' ? 1 : 0 };
    }
    if (!/^[+-]?\d+$/.test(trimmed)) {
      return { error: 'notNumber' };
    }

    const value = Number(trimmed);
    const [min, max] = INTEGER_RANGES[type];
    return value < min || value > max ? { error: 'outOfRange' } : { value };
  }
  if (!/^[+-]?(NaN|Infinity|(\d+\.?\d*|\.\d+)(e[+-]?\d+)?)$/i.test(trimmed)) {
    return { error: 'notNumber' };
  }

  const value = Number(trimmed.replace(/nan/i, 'NaN').replace(/infinity/i, 'Infinity'));
  if (type === 'float') {
    const rounded = Math.fround(value);
    return Number.isFinite(value) && !Number.isFinite(rounded) ? { error: 'outOfRange' } : { value: rounded };
  }

  return { value };
};

export const integerRange = (type: TagType): readonly [string, string] | null => {
  if (type === 'long') {
    return [LONG_MIN.toString(), LONG_MAX.toString()];
  }
  if (type === 'byte' || type === 'short' || type === 'int') {
    const [min, max] = INTEGER_RANGES[type];
    return [String(min), String(max)];
  }

  return null;
};

export const nbtPath = (root: NbtTag, path: Path) => {
  let out = '';
  let tag = root;
  for (const index of path) {
    if (tag.type === 'compound') {
      const name = tag.value[index].name;
      out += out ? `.${snbtKey(name)}` : snbtKey(name);
    } else {
      out += `[${index}]`;
    }

    tag = childAt(tag, index);
  }

  return out;
};

export const uuidFromInts = (ints: Int32Array) => {
  const hex = Array.from(ints, (value) => (value >>> 0).toString(16).padStart(8, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};
