import { create } from 'zustand';

export const vendorPacks = ['material', 'vscode', 'catppuccin', 'symbols', 'seti'] as const;
export type VendorPack = (typeof vendorPacks)[number];

interface PackMapping {
  attribution: string;
  license: string;
  file: string;
  folder: string;
  fileNames: Record<string, string>;
  fileExtensions: Record<string, string>;
  folderNames: Record<string, string>;
  icons: Record<string, string>;
}

const loaders: Record<VendorPack, () => Promise<{ default: PackMapping }>> = {
  material: () => import('./packs/material.json'),
  vscode: () => import('./packs/vscode.json'),
  catppuccin: () => import('./packs/catppuccin.json'),
  symbols: () => import('./packs/symbols.json'),
  seti: () => import('./packs/seti.json'),
};

const mappings = new Map<VendorPack, PackMapping>();
const pending = new Map<VendorPack, Promise<void>>();

export const usePackStore = create<{ loaded: number }>(() => ({ loaded: 0 }));

export function isVendorPack(pack: string): pack is VendorPack {
  return (vendorPacks as readonly string[]).includes(pack);
}

export function loadPack(pack: VendorPack): Promise<void> {
  if (mappings.has(pack)) {
    return Promise.resolve();
  }

  let promise = pending.get(pack);
  if (!promise) {
    promise = loaders[pack]()
      .then((module) => {
        mappings.set(pack, module.default);
        usePackStore.setState((state) => ({ loaded: state.loaded + 1 }));
      })
      .catch(() => {
        pending.delete(pack);
      });
    pending.set(pack, promise);
  }

  return promise;
}

export function packAttribution(pack: VendorPack) {
  return mappings.get(pack)?.attribution ?? null;
}

const dataUrls = new Map<string, string>();

export function packIconUrl(pack: VendorPack, icon: string) {
  const key = `${pack}/${icon}`;
  let url = dataUrls.get(key);
  if (!url) {
    const svg = mappings.get(pack)?.icons[icon] ?? '';
    url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    dataUrls.set(key, url);
  }

  return url;
}

export function lookupPackIcon(pack: VendorPack, name: string, directory: boolean): string | null {
  const mapping = mappings.get(pack);
  if (!mapping) {
    loadPack(pack);
    return null;
  }

  const lower = name.toLowerCase();
  if (directory) {
    return mapping.folderNames[lower] ?? (mapping.folder || null);
  }

  const byName = mapping.fileNames[lower];
  if (byName) {
    return byName;
  }

  const parts = lower.split('.');
  for (let i = parts[0] ? 1 : 2; i < parts.length; i++) {
    const icon = mapping.fileExtensions[parts.slice(i).join('.')];
    if (icon) {
      return icon;
    }
  }

  return mapping.file;
}
