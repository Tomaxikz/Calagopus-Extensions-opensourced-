import { create } from 'zustand';
import { DEFAULT_MOTION_OPTIONS, MOTION_MODES, type MotionMode, type MotionOptions } from './motionRender.ts';

const STORAGE_KEY = 'dev.tomaxikz.filetools:motion';

function readOptions(): MotionOptions {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<MotionOptions> | null;
    if (!raw) {
      return DEFAULT_MOTION_OPTIONS;
    }

    return {
      mode: MOTION_MODES.includes(raw.mode as MotionMode) ? (raw.mode as MotionMode) : DEFAULT_MOTION_OPTIONS.mode,
      intensity:
        typeof raw.intensity === 'number'
          ? Math.min(1.6, Math.max(0.4, raw.intensity))
          : DEFAULT_MOTION_OPTIONS.intensity,
      dropEffects: raw.dropEffects ?? DEFAULT_MOTION_OPTIONS.dropEffects,
      beatZoom: raw.beatZoom ?? DEFAULT_MOTION_OPTIONS.beatZoom,
      beatNotes: raw.beatNotes ?? DEFAULT_MOTION_OPTIONS.beatNotes,
    };
  } catch {
    return DEFAULT_MOTION_OPTIONS;
  }
}

interface MotionSettingsStore {
  options: MotionOptions;
  update: (patch: Partial<MotionOptions>) => void;
}

export const useMotionSettings = create<MotionSettingsStore>((set, get) => ({
  options: readOptions(),
  update: (patch) => {
    const options = { ...get().options, ...patch };
    set({ options });

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(options));
    } catch {
      return;
    }
  },
}));
