import type { Registration } from './sdk/contract.ts';
import type { PartSummary } from './sdk/types/parts.ts';

interface ExtensionName {
  id: string;
  name: string;
}

export interface Contribution extends ExtensionName {
  label: string;
  recipients: ExtensionName[];
  usedLocally: boolean;
}

export interface Hook {
  key: string;
  title: string;
  active: boolean;
  providers: Contribution[];
  users: ExtensionName[];
}

export interface HookGroup extends ExtensionName {
  icon?: Registration['icon'];
  hooks: Hook[];
}

function providerOwner(id: string, packages: string[]) {
  // Match the longest package first. Older providers use a dotted suffix instead of a slash.
  for (const name of packages) {
    if (id === name || id.startsWith(name + '/') || id.startsWith(name + '.')) {
      return name;
    }
  }

  return id.split('/')[0];
}

export function groupHooks(hooks: PartSummary[], entries: Registration[]) {
  const registrations = new Map<string, Registration>();
  for (const entry of entries) {
    if (entry.packageName) {
      registrations.set(entry.packageName, entry);
    }
  }

  const packages = [...registrations.keys()].sort((a, b) => b.length - a.length);
  const connected = new Map<string, HookGroup>();
  const available = new Map<string, HookGroup>();
  let availableCount = 0;

  function displayName(id: string) {
    return registrations.get(id)?.name ?? id;
  }

  for (const { key, title, users, providers } of hooks) {
    const active = providers.length > 0 && users.length > 0;
    const groups = active ? connected : available;
    if (!active) {
      availableCount++;
    }

    const separator = key.indexOf('/');
    const owner = separator > 0 ? key.slice(0, separator) : '';
    let group = groups.get(owner);
    if (!group) {
      group = {
        id: owner,
        name: owner ? displayName(owner) : 'Other hooks',
        icon: registrations.get(owner)?.icon,
        hooks: [],
      };
      groups.set(owner, group);
    }

    const consumers = users.map((id) => ({ id, name: displayName(id) }));
    const contributions = providers.map(({ id, label }) => {
      const source = providerOwner(id, packages);

      return {
        id,
        label,
        name: displayName(source),
        recipients: consumers.filter((consumer) => consumer.id !== source),
        usedLocally: users.includes(source),
      };
    });

    group.hooks.push({ key, title, active, users: consumers, providers: contributions });
  }

  function sorted(groups: Map<string, HookGroup>) {
    return Array.from(groups.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  return { connected: sorted(connected), available: sorted(available), availableCount };
}
