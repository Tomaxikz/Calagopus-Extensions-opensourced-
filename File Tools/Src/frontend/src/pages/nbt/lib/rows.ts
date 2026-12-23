import { type Path, pathKey } from './edit.ts';
import { type ArrayTag, isArrayTag, isContainerTag, type NbtTag } from './nbt.ts';
import { formatValue } from './snbt.ts';

export const VALUES_PER_ROW = 8;

export type TreeRow =
  | {
      kind: 'tag';
      key: string;
      path: Path;
      depth: number;
      name: string | null;
      index: number;
      tag: NbtTag;
      parent: 'compound' | 'list' | null;
      siblings: number;
      open: boolean;
      expandable: boolean;
      match: boolean;
    }
  | { kind: 'values'; key: string; path: Path; depth: number; start: number; tag: ArrayTag };

export const isExpandable = (tag: NbtTag) =>
  (isContainerTag(tag) || isArrayTag(tag)) && (tag.value as ArrayLike<unknown>).length > 0;

const selfMatches = (name: string | null, tag: NbtTag, query: string) =>
  (name !== null && name.toLowerCase().includes(query)) ||
  (!isContainerTag(tag) && !isArrayTag(tag) && formatValue(tag).toLowerCase().includes(query));

export const buildRows = (rootName: string, root: NbtTag, expanded: ReadonlySet<string>, search: string): TreeRow[] => {
  const query = search.trim().toLowerCase();
  const inside = new Map<NbtTag, boolean>();
  const hasMatchInside = (tag: NbtTag): boolean => {
    if (!isContainerTag(tag)) {
      return false;
    }

    const known = inside.get(tag);
    if (known !== undefined) {
      return known;
    }

    const found =
      tag.type === 'compound'
        ? tag.value.some((entry) => selfMatches(entry.name, entry.tag, query) || hasMatchInside(entry.tag))
        : tag.value.some((item) => selfMatches(null, item, query) || hasMatchInside(item));
    inside.set(tag, found);

    return found;
  };

  const rows: TreeRow[] = [];
  const visit = (
    path: Path,
    depth: number,
    name: string | null,
    index: number,
    tag: NbtTag,
    parent: 'compound' | 'list' | null,
    siblings: number,
  ) => {
    const key = pathKey(path);
    const match = !!query && selfMatches(name, tag, query);
    const nested = !!query && hasMatchInside(tag);
    if (query && !match && !nested && parent !== null) {
      return;
    }

    const expandable = isExpandable(tag);
    const open = expandable && (nested || expanded.has(key));
    rows.push({ kind: 'tag', key, path, depth, name, index, tag, parent, siblings, open, expandable, match });
    if (!open) {
      return;
    }

    if (tag.type === 'compound') {
      tag.value.forEach((entry, i) => {
        visit([...path, i], depth + 1, entry.name, i, entry.tag, 'compound', tag.value.length);
      });
    } else if (tag.type === 'list') {
      tag.value.forEach((item, i) => {
        visit([...path, i], depth + 1, null, i, item, 'list', tag.value.length);
      });
    } else if (isArrayTag(tag)) {
      for (let start = 0; start < tag.value.length; start += VALUES_PER_ROW) {
        rows.push({ kind: 'values', key: `${key}#${start}`, path, depth: depth + 1, start, tag });
      }
    }
  };
  visit([], 0, rootName, 0, root, null, 1);

  return rows;
};

const parseKey = (key: string) => (key === '' ? [] : key.split('/').map(Number));

export const shiftExpanded = (expanded: ReadonlySet<string>, parent: Path, from: number, delta: 1 | -1) => {
  const next = new Set<string>();
  for (const key of expanded) {
    const path = parseKey(key);
    const prefix = parent.every((index, i) => path[i] === index);
    if (!prefix || path.length <= parent.length) {
      next.add(key);
      continue;
    }

    const index = path[parent.length];
    if (delta === -1 && index === from) {
      continue;
    }

    if (index >= from + (delta === -1 ? 1 : 0)) {
      path[parent.length] = index + delta;
    }
    next.add(pathKey(path));
  }

  return next;
};

export const swapExpanded = (expanded: ReadonlySet<string>, parent: Path, a: number, b: number) => {
  const next = new Set<string>();
  for (const key of expanded) {
    const path = parseKey(key);
    const prefix = path.length > parent.length && parent.every((index, i) => path[i] === index);
    if (prefix && (path[parent.length] === a || path[parent.length] === b)) {
      path[parent.length] = path[parent.length] === a ? b : a;
    }

    next.add(pathKey(path));
  }

  return next;
};

export const allContainerKeys = (root: NbtTag) => {
  const keys = new Set<string>();
  const walk = (tag: NbtTag, path: Path) => {
    if (!isContainerTag(tag) || !tag.value.length) {
      return;
    }

    keys.add(pathKey(path));
    if (tag.type === 'compound') {
      tag.value.forEach((entry, i) => walk(entry.tag, [...path, i]));
    } else {
      tag.value.forEach((item, i) => walk(item, [...path, i]));
    }
  };
  walk(root, []);

  return keys;
};
