import { useMemo } from 'react';
import type { MenuSuggestions } from '../../parts/configEditor/menu.ts';
import { type Part, useParts } from '../../sdk/parts.tsx';

export function useMenuSuggestions(part: Part<MenuSuggestions>, builtIn: string[]) {
  const providers = useParts(window.extensionContext, part);
  return useMemo(() => {
    if (providers.length === 0) {
      return builtIn;
    }

    const choices = new Set(builtIn);
    for (const { value } of providers) {
      for (const suggestion of value.suggestions) {
        choices.add(suggestion);
      }
    }

    return Array.from(choices);
  }, [builtIn, providers]);
}
