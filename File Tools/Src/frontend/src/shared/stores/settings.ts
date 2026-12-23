import { create } from 'zustand';
import {
  defaultSettings,
  type Feature,
  type FileToolsSettings,
  getPublicSettings,
  type IconPack,
  iconPacks,
  updateAdminSettings,
} from '../api/settings.ts';
import { isVendorPack, loadPack } from '../icons/packs.ts';

export function featureOn(feature: Feature) {
  return useFileToolsStore.getState().settings.features[feature];
}

const userPackKey = 'dev.tomaxikz.filetools:icon-pack';

function readUserPack(): IconPack | null {
  try {
    const value = localStorage.getItem(userPackKey);
    return iconPacks.find((pack) => pack === value) ?? null;
  } catch {
    return null;
  }
}

interface FileToolsStore {
  settings: FileToolsSettings;
  userPack: IconPack | null;
  setSettings: (settings: FileToolsSettings) => void;
  setUserPack: (pack: IconPack | null) => void;
}

export const useFileToolsStore = create<FileToolsStore>((set) => ({
  settings: defaultSettings,
  userPack: readUserPack(),

  setSettings: (settings) => set({ settings }),

  setUserPack: (pack) => {
    set({ userPack: pack });

    try {
      if (pack) {
        localStorage.setItem(userPackKey, pack);
      } else {
        localStorage.removeItem(userPackKey);
      }
    } catch {
      return;
    }
  },
}));

export function effectivePack(state: Pick<FileToolsStore, 'settings' | 'userPack'>): IconPack {
  return state.settings.icons.allow_user_choice && state.userPack ? state.userPack : state.settings.icons.pack;
}

export function preloadActivePack() {
  const pack = effectivePack(useFileToolsStore.getState());
  return isVendorPack(pack) ? loadPack(pack) : Promise.resolve();
}

export async function loadPublicSettings() {
  preloadActivePack();

  try {
    const settings = await getPublicSettings();
    useFileToolsStore.getState().setSettings(settings);
    await preloadActivePack();
  } catch {
    return;
  }
}

export async function saveAdminSettings(settings: FileToolsSettings): Promise<FileToolsSettings> {
  const saved = await updateAdminSettings(settings);
  useFileToolsStore.getState().setSettings(saved);

  return saved;
}
