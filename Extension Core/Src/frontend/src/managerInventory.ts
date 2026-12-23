import type { AdminExtensionList } from '@/api/admin/extensions/getAdminExtensions.ts';
import type { ExtensionStatus } from '@/api/admin/extensions/manage/getExtensionStatus.ts';
import type { AdminBackendExtension } from '@/lib/schemas/admin/backendExtension.ts';
import { newestCompatibleRelease, type Release } from './api/releases.ts';
import { catalog } from './catalog.ts';
import { CORE, type Registration } from './sdk/contract.ts';
import { health } from './sdk/inventory.ts';

export interface InventoryItem {
  id: string;
  name: string;
  extension?: AdminBackendExtension;
  pending?: AdminBackendExtension;
  state: ReturnType<typeof health> | '';
  update?: Release;
}

const catalogById = new Map(catalog.map((item) => [item.id, item]));

function indexByPackage<T extends Registration | AdminBackendExtension>(entries: T[] = []) {
  const packages = new Map<string, T>();

  for (const entry of entries) {
    let id = entry.packageName;

    // Older extensions registered a route slug without a package name.
    if (!id && 'slug' in entry) {
      id = catalog.find((item) => item.slug === entry.slug)?.id;
    }

    // Multiple pending archives can name the same package. Keep the first match.
    if (id && !packages.has(id)) {
      packages.set(id, entry);
    }
  }

  return packages;
}

export function managerInventory(
  registrations: Registration[],
  inventory?: AdminExtensionList,
  status?: ExtensionStatus,
  releases?: Record<string, Release[]>,
) {
  const settings = indexByPackage(registrations);
  const installed = indexByPackage(inventory?.extensions);
  const pending = indexByPackage(status?.pendingExtensions);
  const coreVersion = installed.get(CORE)?.version;

  const ids = inventory ? new Set([...installed.keys(), ...pending.keys()]) : new Set([CORE, ...settings.keys()]);

  const items: InventoryItem[] = [];
  for (const id of ids) {
    const catalogEntry = catalogById.get(id);
    const registration = settings.get(id);
    const isTomaxikzPackage = id.startsWith('dev.tomaxikz.') || id.startsWith('com.tomaxikz.');
    if (!catalogEntry && !registration && !isTomaxikzPackage) {
      continue;
    }

    const extension = installed.get(id);
    let update: Release | undefined;

    // Core has its own release check.
    if (id !== CORE) {
      update = newestCompatibleRelease(releases?.[id], extension?.version, status?.runningPanelVersion, coreVersion);
    }

    items.push({
      id,
      name: catalogEntry?.name ?? registration?.name ?? extension?.metadataToml.name ?? id,
      extension,
      pending: pending.get(id),
      state: inventory ? health(id, inventory, status, id === CORE || !!registration) : '',
      update,
    });
  }

  items.sort((a, b) => {
    if (a.id === b.id) {
      return 0;
    }
    if (a.id === CORE) {
      return -1;
    }
    if (b.id === CORE) {
      return 1;
    }

    return a.name.localeCompare(b.name);
  });

  return { items, coreVersion };
}
