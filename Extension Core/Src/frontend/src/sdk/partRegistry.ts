import type { ExtensionContext } from 'shared';
import type { Part, Provided } from './types/parts.ts';
import { findCore } from './contract.ts';

interface CoreParts {
  providePartV2(key: string, title: string, provider: Provided<unknown>): boolean;
  getPartsV2(key: string): Provided<unknown>[];
  usePartV2(key: string, title: string, user: string): boolean;
  subscribePartsV2(listener: () => void): () => void;
  partsVersionV2(): number;
  registerCapabilityV1(key: string, provider: { id: string }): boolean;
  getCapabilitiesV1(key: string): { id: string; label?: unknown }[];
}

export function coreParts(ctx: ExtensionContext): Partial<CoreParts> | undefined {
  try {
    return findCore<CoreParts>(ctx);
  } catch {
    return undefined;
  }
}

function accepted<T>(part: Part<T>, value: unknown): value is T {
  try {
    return part.accepts(value);
  } catch {
    return false;
  }
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

// Keys look like `<owner package>/<name>/v<number>`. Bump the number when the value's shape changes.
export function definePart<T>(key: string, title: string, accepts: (value: unknown) => value is T): Part<T> {
  return { key, title, accepts };
}

// Offer a value under a part. Returns false when Core is missing or inactive, or the value has the wrong shape.
export function providePart<T>(ctx: ExtensionContext, part: Part<T>, provider: Provided<T>): boolean {
  try {
    if (!provider.id || !accepted(part, provider.value)) {
      return false;
    }

    const core = coreParts(ctx);
    if (core?.providePartV2) {
      return core.providePartV2(part.key, part.title, provider) === true;
    }
    if (core?.registerCapabilityV1 && isObject(provider.value)) {
      const capability = { ...provider.value, id: provider.id, label: provider.label };

      return core.registerCapabilityV1(part.key, capability) === true;
    }

    return false;
  } catch {
    return false;
  }
}

// Everything currently offered under a part. Values with the wrong shape are left out.
export function getParts<T>(ctx: ExtensionContext, part: Part<T>): Provided<T>[] {
  try {
    const core = coreParts(ctx);
    let found: Provided<unknown>[];
    if (core?.getPartsV2) {
      found = core.getPartsV2(part.key);
    } else {
      const legacy = core?.getCapabilitiesV1?.(part.key) ?? [];
      found = legacy.map((value) => ({
        id: value.id,
        label: typeof value.label === 'string' ? value.label : value.id,
        value,
      }));
    }

    return found.filter((provider): provider is Provided<T> => accepted(part, provider.value));
  } catch {
    return [];
  }
}

// Tell Core that `user` reads this part, so the Compatibility page can show the connection.
export function declarePartUse<T>(ctx: ExtensionContext, part: Part<T>, user: string): boolean {
  try {
    return coreParts(ctx)?.usePartV2?.(part.key, part.title, user) === true;
  } catch {
    return false;
  }
}
