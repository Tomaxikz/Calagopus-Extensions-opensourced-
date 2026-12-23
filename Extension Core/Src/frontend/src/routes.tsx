import type { AdminRouteDefinition } from 'shared';
import { faPuzzlePiece } from '@fortawesome/free-solid-svg-icons';
import AdminContentContainer from '@/elements/containers/AdminContentContainer.tsx';
import type { Registration } from './sdk/contract.ts';

export const dedicatedRoutesKey = 'dedicated_admin_routes';
export const managerPath = '/tomaxikz-manager';
export const managerTitle = 'Tomaxikz Manager';

function adminPathKey(path: string) {
  const base = path.replace(/\/\*$/, '').replace(/^\/+|\/+$/g, '');

  return '/' + base.toLowerCase();
}

export function validSettingsEntry(entry: Registration) {
  if (!entry.slug || entry.slug === 'catalog' || entry.slug === 'compatibility') {
    return false;
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.slug)) {
    return false;
  }
  if (entry.dedicatedPath !== undefined && !/^\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.dedicatedPath)) {
    return false;
  }

  if (!entry.name?.trim() || !entry.permission?.trim()) {
    return false;
  }

  return typeof entry.component === 'function';
}

export function addDedicatedRoutes(items: AdminRouteDefinition[], entries: Registration[]) {
  const existing = new Set(items.map(({ path }) => adminPathKey(path)));
  for (const { slug, name, component: Page, permission, icon, dedicatedPath } of entries) {
    const path = dedicatedPath ?? '/tomaxikz/' + slug;
    if (existing.has(path)) {
      continue;
    }

    existing.add(path);
    items.push({
      path,
      name,
      permission,
      icon: icon ?? faPuzzlePiece,
      category: 'system',
      element: () => (
        <AdminContentContainer title={name}>
          <Page />
        </AdminContentContainer>
      ),
    });
  }
}
