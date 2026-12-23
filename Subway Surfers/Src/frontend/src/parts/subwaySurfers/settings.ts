import type { ComponentType } from 'react';
import { definePart } from '../../sdk/parts';

export const SETTINGS_PANEL = definePart<ComponentType>(
  'dev.tomaxikz.subwaysurfersmeme/settings-panel/v1',
  'Additional Subway Surfers settings panels',
  (value): value is ComponentType => typeof value === 'function',
);
