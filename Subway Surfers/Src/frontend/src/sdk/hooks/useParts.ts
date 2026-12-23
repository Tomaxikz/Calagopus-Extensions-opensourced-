import type { ExtensionContext } from 'shared';
import { useMemo, useSyncExternalStore } from 'react';
import type { Part, Provided } from '../types/parts.ts';
import { coreParts, getParts } from '../partRegistry.ts';

const noSubscription = () => () => undefined;
const noVersion = () => 0;

// React hook version of getParts. Re-renders when an extension provides something later.
export function useParts<T>(ctx: ExtensionContext, part: Part<T>): Provided<T>[] {
  const core = coreParts(ctx);
  const version = useSyncExternalStore(
    core?.subscribePartsV2 ? (listener) => core.subscribePartsV2!(listener) : noSubscription,
    core?.partsVersionV2 ? () => core.partsVersionV2!() : noVersion,
  );

  return useMemo(() => getParts(ctx, part), [ctx, part, version]);
}
