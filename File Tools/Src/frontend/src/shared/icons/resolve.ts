import type { IconDefinition, IconName } from '@fortawesome/fontawesome-svg-core';
import { faFolder } from '@fortawesome/free-solid-svg-icons';
import { type IconPack, type IconRule, type IconSettings } from '../api/settings.ts';
import { effectivePack, useFileToolsStore } from '../stores/settings.ts';
import { detectFileKind, detectFolderKind, fileKinds, findIconChoice, folderKinds, type IconKind } from './catalog.ts';
import { isVendorPack, lookupPackIcon, packIconUrl } from './packs.ts';

interface IconTarget {
  name: string;
  mime?: string;
  directory?: boolean;
}

interface Swatch {
  color: string | null;
  tintIcon: boolean;
  image?: string;
}

const blankIcon: IconDefinition = { prefix: 'fas', iconName: 'file' as IconName, icon: [512, 512, [], '', ''] };

const styleId = 'dev-tomaxikz-filetools-icon-colors';
const clones = new Map<string, IconDefinition>();
const swatches = new Map<string, Swatch>();
let flushQueued = false;

function rowRules(name: string, color: string, style: IconSettings['item_style']) {
  const icon = `svg[data-icon='${name}']`;
  const list = `tr[data-index]:has(${icon})`;
  const tree = `div:has(> [data-file-manager-tree-name] ${icon})`;
  switch (style) {
    case 'stripe':
      return [
        `${list} > td:first-child{box-shadow:inset 3px 0 0 ${color}}`,
        `${tree}{background-image:linear-gradient(to right, ${color} 3px, transparent 3px)}`,
      ];
    case 'border':
      return [`${list}, ${tree}{outline:1px solid color-mix(in srgb, ${color} 60%, transparent);outline-offset:-1px}`];
    case 'tint': {
      const tint = `color-mix(in srgb, ${color} 10%, transparent)`;
      return [`${list}, ${tree}{background-image:linear-gradient(${tint}, ${tint})}`];
    }
    default:
      return [];
  }
}

function flushStyles() {
  flushQueued = false;
  let style = document.getElementById(styleId) as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement('style');
    style.id = styleId;
    document.head.appendChild(style);
  }

  const itemStyle = useFileToolsStore.getState().settings.icons.item_style;
  const rules: string[] = [];
  for (const [name, swatch] of swatches) {
    if (swatch.image) {
      rules.push(
        `svg[data-icon='${name}']{background:url("${swatch.image}") center/contain no-repeat;color:transparent !important}`,
      );
    } else if (swatch.tintIcon && swatch.color) {
      rules.push(`svg[data-icon='${name}']{color:${swatch.color} !important}`);
    }
    if (swatch.color && !name.startsWith('ftp')) {
      rules.push(...rowRules(name, swatch.color, itemStyle));
    }
  }

  style.textContent = rules.join('\n');
}

function queueFlush() {
  if (flushQueued) {
    return;
  }

  flushQueued = true;
  queueMicrotask(flushStyles);
}

useFileToolsStore.subscribe(queueFlush);

function named(
  icon: IconDefinition,
  name: string,
  color: string | null,
  tintIcon: boolean,
  image?: string,
): IconDefinition {
  const key = `${name}|${icon.prefix}|${icon.iconName}`;
  let result = clones.get(key);
  if (!result) {
    result = { ...icon, iconName: name as IconName };
    clones.set(key, result);
  }

  const current = swatches.get(name);
  if (!current || current.color !== color || current.tintIcon !== tintIcon || current.image !== image) {
    swatches.set(name, { color, tintIcon, image });
    queueFlush();
  }

  return result;
}

const globCache = new Map<string, RegExp>();

function globToRegExp(pattern: string) {
  let regex = globCache.get(pattern);
  if (!regex) {
    const source = pattern
      .split('')
      .map((char) => {
        if (char === '*') {
          return '.*';
        }
        if (char === '?') {
          return '.';
        }

        return char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
      })
      .join('');
    regex = new RegExp(`^${source}$`, 'i');
    globCache.set(pattern, regex);
  }

  return regex;
}

export function ruleMatches(rule: IconRule, target: IconTarget) {
  if (rule.folder !== !!target.directory) {
    return false;
  }

  const pattern = rule.pattern.trim();
  const name = target.name.toLowerCase();
  if (pattern.includes('*') || pattern.includes('?')) {
    return globToRegExp(pattern).test(target.name);
  }
  if (pattern.startsWith('.') && !target.directory) {
    return name.endsWith(pattern.toLowerCase());
  }

  return name === pattern.toLowerCase();
}

function iconForPack(kind: IconKind, pack: IconPack, folder: boolean, icons: IconSettings) {
  if (folder && icons.folder_style === 'folder') {
    return faFolder;
  }
  if (pack === 'minimal') {
    return kind.minimal;
  }
  if (pack === 'brands') {
    return kind.brand;
  }

  return kind.classic;
}

export function resolveIcon(
  target: IconTarget,
  override?: { pack?: IconPack; icons?: IconSettings },
): IconDefinition | undefined {
  const state = useFileToolsStore.getState();
  const icons = override?.icons ?? state.settings.icons;
  const pack = override?.pack ?? effectivePack(state);
  const prefix = override ? `ftp-${pack}-` : 'ft';

  const ruleIndex = icons.rules.findIndex((rule) => ruleMatches(rule, target));
  if (ruleIndex !== -1) {
    const rule = icons.rules[ruleIndex];
    const choice = findIconChoice(rule.icon);
    if (choice) {
      return rule.color ? named(choice.icon, `${prefix}r-${ruleIndex}`, rule.color, true) : choice.icon;
    }
  }

  if (pack === 'default' || (target.directory && !icons.folder_icons)) {
    return undefined;
  }

  if (isVendorPack(pack)) {
    const packIcon = lookupPackIcon(pack, target.name, !!target.directory);
    if (!packIcon) {
      return undefined;
    }

    const kindId = target.directory ? detectFolderKind(target.name) : detectFileKind(target.name, target.mime);
    const color = kindId ? ((target.directory ? folderKinds : fileKinds)[kindId]?.color ?? null) : null;
    return named(
      blankIcon,
      `${prefix}v-${pack}-${packIcon}--${kindId ?? 'none'}`,
      color,
      false,
      packIconUrl(pack, packIcon),
    );
  }

  let kind: IconKind | undefined;
  if (target.directory) {
    const kindId = detectFolderKind(target.name);
    kind = kindId ? folderKinds[kindId] : undefined;
  } else {
    const kindId = detectFileKind(target.name, target.mime);
    kind = kindId ? fileKinds[kindId] : undefined;
  }
  if (!kind) {
    return undefined;
  }

  const icon = iconForPack(kind, pack, !!target.directory, icons);
  const colored = pack === 'colored' || pack === 'brands';
  return named(icon, `${prefix}${target.directory ? 'd' : 'f'}-${kind.id}`, kind.color, colored);
}

export function resolveColor(target: IconTarget, icons: IconSettings): string | null {
  const rule = icons.rules.find((candidate) => ruleMatches(candidate, target));
  if (rule?.color) {
    return rule.color;
  }
  if (target.directory) {
    if (!icons.folder_icons) {
      return null;
    }

    const kindId = detectFolderKind(target.name);
    return kindId ? (folderKinds[kindId]?.color ?? null) : null;
  }

  const kindId = detectFileKind(target.name, target.mime);
  return kindId ? (fileKinds[kindId]?.color ?? null) : null;
}

export function itemHighlightStyle(color: string | null, style: IconSettings['item_style']): React.CSSProperties {
  if (!color) {
    return {};
  }

  switch (style) {
    case 'stripe':
      return { boxShadow: `inset 3px 0 0 ${color}` };
    case 'border':
      return { outline: `1px solid color-mix(in srgb, ${color} 60%, transparent)`, outlineOffset: -1 };
    case 'tint':
      return { backgroundColor: `color-mix(in srgb, ${color} 10%, transparent)` };
    default:
      return {};
  }
}
