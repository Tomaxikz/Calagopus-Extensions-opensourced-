import type { ComponentType } from 'react';
import type { AdminRouteDefinition, ExtensionContext } from 'shared';

export const CORE = 'dev.tomaxikz.extensioncore';
export const CORE_REPOSITORY = 'Tomaxikz/Exensions-Core';
export const CORE_ARCHIVE = 'dev_tomaxikz_extensioncore.c7s.zip';
export const CORE_ASSET = `https://github.com/${CORE_REPOSITORY}/releases/latest/download/${CORE_ARCHIVE}`;

export function published(url: string) {
  return url.startsWith('https://') && !url.includes('PLACEHOLDER');
}

export interface Registration {
  name: string;
  slug: string;
  permission: string;
  component: ComponentType;
  packageName?: string;
  icon?: AdminRouteDefinition['icon'];
  dedicatedPath?: string;
}

export function findCore<T>(ctx: ExtensionContext): Partial<T> | undefined {
  return ctx.extensions.find((ext) => ext.packageName === CORE) as Partial<T> | undefined;
}

export function registerSettings(ctx: ExtensionContext, entry: Registration) {
  const core = findCore<{ registerSettingsV1(entry: Registration): boolean }>(ctx);

  return core?.registerSettingsV1?.(entry) === true;
}
