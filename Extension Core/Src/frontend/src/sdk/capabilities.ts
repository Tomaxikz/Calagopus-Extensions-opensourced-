import type { ComponentType } from 'react';
import type { ExtensionContext } from 'shared';
import type { FileEditorStringContentProps } from 'shared/src/registries/pages/server/files';
import { findCore } from './contract.ts';

export interface Provider {
  readonly id: string;
}

export interface Capability<T extends Provider> {
  readonly key: string;
  readonly accepts: (provider: Provider) => provider is T;
}

export interface FileEditorProvider extends Provider {
  label: string;
  matches: (path: string) => boolean;
  component: ComponentType<FileEditorStringContentProps>;
}

export const FILE_EDITOR_CAPABILITY: Capability<FileEditorProvider> = {
  key: 'dev.tomaxikz.filetools/file-editor/v1',
  accepts(provider): provider is FileEditorProvider {
    const editor = provider as Partial<FileEditorProvider>;

    return (
      typeof editor.label === 'string' &&
      !!editor.label.trim() &&
      typeof editor.matches === 'function' &&
      typeof editor.component === 'function'
    );
  },
};

interface CoreCapabilities {
  registerCapabilityV1(key: string, provider: Provider): boolean;
  getCapabilitiesV1(key: string): Provider[];
}

export function registerCapability<T extends Provider>(
  ctx: ExtensionContext,
  capability: Capability<T>,
  provider: T,
): boolean {
  if (!capability.accepts(provider)) {
    return false;
  }

  return findCore<CoreCapabilities>(ctx)?.registerCapabilityV1?.(capability.key, provider) ?? false;
}

export function getCapabilities<T extends Provider>(ctx: ExtensionContext, capability: Capability<T>): T[] {
  const providers = findCore<CoreCapabilities>(ctx)?.getCapabilitiesV1?.(capability.key) ?? [];

  return providers.filter(capability.accepts);
}
