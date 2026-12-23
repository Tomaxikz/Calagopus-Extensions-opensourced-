import type { Rec } from '../types/menu.ts';
import { asRec, asStr, isRec, uniqueKey, writableSection } from './model.ts';

type PermissionType = 'has permission' | 'permission';

function findPermission(requirements: unknown, type: PermissionType) {
  if (!isRec(requirements) && !Array.isArray(requirements)) {
    return null;
  }

  for (const [key, rule] of Object.entries(requirements)) {
    if (!isRec(rule)) {
      continue;
    }

    const ruleType = asStr(rule.type).toLowerCase().replace(/\s+/g, ' ');
    if (ruleType === type && rule.permission !== undefined) {
      return { key, rule };
    }
  }

  return null;
}

export function permissionOf(container: unknown, type: PermissionType): string | null {
  const match = findPermission(asRec(container).requirements, type);

  return match ? asStr(match.rule.permission) : null;
}

export function writePermission(
  raw: Rec,
  key: 'view_requirement' | 'open_requirement',
  type: PermissionType,
  value: string | null,
  previous: string | null,
): void {
  if (value === previous) {
    return;
  }

  const container = writableSection(raw, key);
  const requirements = container.requirements;
  const match = findPermission(requirements, type);
  if (value === null) {
    if (!match || (!Array.isArray(requirements) && !isRec(requirements))) {
      return;
    }

    if (Array.isArray(requirements)) {
      requirements.splice(Number(match.key), 1);
    } else {
      delete requirements[match.key];
    }

    if (Object.keys(requirements).length === 0) {
      delete container.requirements;
    }
    if (Object.keys(container).length === 0) {
      delete raw[key];
    }
    return;
  }

  if (match) {
    match.rule.permission = value;
    return;
  }

  const rule = { type, permission: value };
  if (Array.isArray(requirements)) {
    requirements.push(rule);
  } else if (isRec(requirements)) {
    requirements[uniqueKey(Object.keys(requirements), 'perm')] = rule;
  } else if (requirements == null) {
    container.requirements = type === 'permission' ? [rule] : { perm: rule };
  } else {
    throw new Error(`The ${key} rules are not a list or a mapping. Edit them in the text editor.`);
  }
}
