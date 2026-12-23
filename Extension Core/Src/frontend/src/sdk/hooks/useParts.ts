import type { ExtensionContext } from 'shared';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { Part, Provided } from '../types/parts.ts';
import { coreParts, getParts } from '../partRegistry.ts';

const noop = () => undefined;

// React hook version of getParts. Re-renders when an extension provides something later.
export function useParts<T>(ctx: ExtensionContext, part: Part<T>): Provided<T>[] {
  const core = coreParts(ctx);
  const subscribe = useCallback((listener: () => void) => core?.subscribePartsV2?.(listener) ?? noop, [core]);
  const version = useSyncExternalStore(subscribe, () => core?.partsVersionV2?.() ?? 0);

  return useMemo(() => getParts(ctx, part), [ctx, part, version]);
}
