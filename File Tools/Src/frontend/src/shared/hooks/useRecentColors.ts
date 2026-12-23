import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'ft-image-recent-colors';

export const RECENT_LIMIT = 8;

const HEX = /^#[0-9a-f]{6}$/i;

export function pushRecentColor(list: string[], color: string, limit: number = RECENT_LIMIT): string[] {
  if (!HEX.test(color)) {
    return list;
  }

  const normalized = color.toLowerCase();
  return [normalized, ...list.filter((item) => item !== normalized)].slice(0, limit);
}

export function parseRecentColors(raw: string | null, limit: number = RECENT_LIMIT): string[] {
  if (!raw) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter((item): item is string => typeof item === 'string' && HEX.test(item)).slice(0, limit);
  } catch {
    return [];
  }
}

function load(): string[] {
  try {
    return parseRecentColors(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
}

let recent: string[] | null = null;
const listeners = new Set<() => void>();

function current(): string[] {
  if (recent === null) {
    recent = load();
  }
  return recent;
}

export function rememberColor(color: string): void {
  const next = pushRecentColor(current(), color);
  if (next === recent) {
    return;
  }

  recent = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Restricted storage still allows the palette to update for this session.
  }

  for (const listener of listeners) {
    listener();
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function useRecentColors(): string[] {
  return useSyncExternalStore(subscribe, current, current);
}
