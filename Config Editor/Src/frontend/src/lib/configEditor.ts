import type { TreeNodeData } from '@mantine/core';
import type { ConfigNodeProps, FieldGroup } from '../types/configEditor.ts';
import type { ConfigFormat, ConfigTreeEntry, ConfigValue, ParsedField } from './types.ts';
import { deepEqual } from './deepEqual.ts';
import { matchesIni } from './ini.ts';

export function entriesToNodes(entries: ConfigTreeEntry[]): TreeNodeData[] {
  return entries.map((entry) => ({
    label: entry.name,
    value: entry.path,
    hasChildren: entry.directory && entry.hasChildren,
    children: entry.directory ? undefined : [],
    nodeProps: {
      directory: entry.directory,
      file: entry.file,
      format: entry.format,
      path: entry.path,
    } satisfies ConfigNodeProps,
  }));
}

export function replaceNodeChildren(nodes: TreeNodeData[], value: string, children: TreeNodeData[]): TreeNodeData[] {
  return nodes.map((node) => {
    if (node.value === value) {
      return {
        ...node,
        children,
        hasChildren: children.length > 0,
      };
    }

    if (node.children) {
      return {
        ...node,
        children: replaceNodeChildren(node.children, value, children),
      };
    }

    return node;
  });
}

export function updateDraft(pending: Record<string, ConfigValue>, field: ParsedField, value: ConfigValue) {
  if (!deepEqual(value, field.value)) {
    return { ...pending, [field.id]: value };
  }

  const next = { ...pending };
  delete next[field.id];

  return next;
}

export function fieldGroups(fields: ParsedField[], generalLabel: string): FieldGroup[] {
  const groups = new Map<string, FieldGroup>();
  const objectPaths = new Set(
    fields.filter((field) => field.kind === 'object').map((field) => JSON.stringify(field.path)),
  );

  for (const field of fields) {
    const path = field.path;
    // The object editor already shows its descendants.
    const hasObjectParent = path.some((_, depth) => {
      const ancestorPath = path.slice(0, depth);

      return objectPaths.has(JSON.stringify(ancestorPath));
    });

    if (hasObjectParent) {
      continue;
    }

    const section = path.length > 1 ? path[0] : undefined;
    const key = section === undefined ? '__general' : `section:${section}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, label: section ?? generalLabel, fields: [] };
      groups.set(key, group);
    }

    group.fields.push(field);
  }

  return [...groups.values()];
}

export function parentDirectory(path: string): string {
  const index = path.lastIndexOf('/');
  return index <= 0 ? '/' : path.slice(0, index);
}

export function fileLabel(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path;
}

export function formatFromPath(path: string): ConfigFormat | null {
  const fileName = fileLabel(path).toLowerCase();

  if (fileName.endsWith('.env')) {
    return 'env';
  }

  const dot = fileName.lastIndexOf('.');
  if (dot <= 0) {
    return null;
  }

  const extension = fileName.slice(dot + 1);

  switch (extension) {
    case 'cfg':
    case 'properties':
      return 'properties';
    case 'json':
      return 'json';
    case 'toml':
      return 'toml';
    case 'yaml':
    case 'yml':
      return 'yaml';
    default:
      return null;
  }
}

type SearchFile = Pick<ConfigTreeEntry, 'name' | 'file'>;

export function configSearchResults(response: SearchFile[] | { entries: SearchFile[] }): string[] {
  // Early Panel 1.2 versions return the entries directly.
  const entries = Array.isArray(response) ? response : response.entries;

  return entries
    .filter((entry) => entry.file && formatFromPath(entry.name) !== null)
    .slice(0, 50)
    .map((entry) => (entry.name.startsWith('/') ? entry.name : `/${entry.name}`));
}

// Files the Config Editor can edit as a form inside another extension's file editor.
export function hasFormEditor(path: string): boolean {
  const fileName = path.split('/').pop();

  if (!fileName) {
    return false;
  }

  if (matchesIni(path)) {
    return true;
  }

  const format = formatFromPath(path);
  if (format !== 'json') {
    return format !== null;
  }

  const name = fileName.toLowerCase();
  // Arbitrary JSON may be player data, a generated asset, or a dependency lock.
  if (/(?:^|\/)(?:node_modules|vendor)(?:\/|$)/i.test(path) || /(?:[-.]lock|\.min)\.json$/.test(name)) {
    return false;
  }

  return (
    /(?:^|\/)(?:config|configs|configuration|settings)\//i.test(path) ||
    /(?:^|[._-])(?:config|settings)(?:[._-]|$)/.test(name) ||
    ['ops.json', 'whitelist.json', 'banned-ips.json', 'banned-players.json', 'package.json', 'tsconfig.json'].includes(
      name,
    )
  );
}
