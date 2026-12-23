import { definePart } from '../../sdk/parts.tsx';

export interface MenuSuggestions {
  suggestions: readonly string[];
}

function hasSuggestions(value: unknown): value is MenuSuggestions {
  if (!value || typeof value !== 'object' || !('suggestions' in value) || !Array.isArray(value.suggestions)) {
    return false;
  }

  for (const suggestion of value.suggestions) {
    if (
      typeof suggestion !== 'string' ||
      !suggestion ||
      suggestion !== suggestion.trim() ||
      /[\r\n]/.test(suggestion)
    ) {
      return false;
    }
  }

  return true;
}

export const MENU_MATERIALS = definePart(
  'dev.tomaxikz.configeditor/menu-materials/v1',
  'Menu item material suggestions',
  hasSuggestions,
);

export const MENU_PLACEHOLDERS = definePart(
  'dev.tomaxikz.configeditor/menu-placeholders/v1',
  'Menu text placeholder suggestions',
  hasSuggestions,
);
