import { type Adjustments, defaultAdjustments, type EffectId } from './editorState.ts';

export type PresetId = 'vivid' | 'warm' | 'cool' | 'mono' | 'fade' | 'dramatic' | 'vintage';

export interface Preset {
  id: PresetId;
  values: Partial<Omit<Adjustments, 'effects'>>;
  effects?: EffectId[];
}

export const PRESETS: Preset[] = [
  { id: 'vivid', values: { contrast: 14, saturation: 22, vibrance: 30, sharpen: 12 } },
  { id: 'warm', values: { temperature: 32, tint: 6, saturation: 8, exposure: 4 } },
  { id: 'cool', values: { temperature: -32, tint: -4, saturation: 4 } },
  { id: 'mono', values: { contrast: 18, brightness: 2 }, effects: ['grayscale'] },
  {
    id: 'fade',
    values: {
      contrast: -18,
      brightness: 8,
      saturation: -18,
      shadows: 30,
      highlights: -10,
    },
  },
  {
    id: 'dramatic',
    values: {
      contrast: 36,
      highlights: -34,
      shadows: 28,
      saturation: -12,
      vignette: 45,
      sharpen: 20,
    },
  },
  {
    id: 'vintage',
    values: {
      temperature: 18,
      tint: 8,
      contrast: -10,
      saturation: -24,
      vignette: 35,
      noise: 8,
    },
  },
];

export function presetAdjustments(preset: Preset): Adjustments {
  return { ...defaultAdjustments(), ...preset.values, effects: [...(preset.effects ?? [])] };
}
