import type { GuiAction, GuiActionKind, GuiClickType } from '../../types/menu.ts';

export type ActionPrefixes = ReadonlyArray<readonly [prefix: string, kind: GuiActionKind]>;

// ChestCommands and TrMenu accept both command names. Write the first spelling when an action changes.
export const COMMAND_PREFIXES: ActionPrefixes = [
  ['command:', 'command'],
  ['player:', 'command'],
  ['console:', 'console'],
  ['tell:', 'message'],
  ['open:', 'open'],
  ['sound:', 'sound'],
];

export function parsePrefixedAction(text: string, prefixes: ActionPrefixes, click: GuiClickType): GuiAction | null {
  const lower = text.toLowerCase();
  for (const [prefix, kind] of prefixes) {
    if (lower.startsWith(prefix)) {
      return { kind, value: text.slice(prefix.length).trim(), click };
    }
  }

  return null;
}

export function formatPrefixedAction(action: GuiAction, prefixes: ActionPrefixes): string | null {
  const match = prefixes.find(([, kind]) => kind === action.kind);
  return match ? `${match[0]} ${action.value}` : null;
}
