import type { GuiAction, GuiActionKind, Rec } from '../../types/menu.ts';
import { asStr, asStrList, deepEqual, isRec, setOrDelete } from '../model.ts';

function readEntry(entry: unknown): GuiAction[] {
  if (!isRec(entry)) {
    return [];
  }

  const action = (kind: GuiActionKind, value: string): GuiAction => ({ kind, value, click: 'any' });
  switch (asStr(entry.type).toLowerCase()) {
    case 'player_command':
    case 'command':
      return asStrList(entry.commands ?? entry.command).map((text) => action('command', text));
    case 'console_command':
    case 'console':
      return asStrList(entry.commands ?? entry.command).map((text) => action('console', text));
    case 'message':
      return asStrList(entry.messages ?? entry.message).map((text) => action('message', text));
    case 'inventory':
      return [action('open', asStr(entry.inventory))];
    case 'close':
      return [action('close', '')];
    case 'sound':
      return [action('sound', asStr(entry.sound))];
    default:
      return [action('raw', JSON.stringify(entry))];
  }
}

export function readActions(list: unknown): GuiAction[] {
  return Array.isArray(list) ? list.flatMap(readEntry) : [];
}

function newEntry({ kind, value }: GuiAction): Rec {
  switch (kind) {
    case 'command':
      return { type: 'player_command', commands: [value] };
    case 'console':
      return { type: 'console_command', commands: [value] };
    case 'message':
      return { type: 'message', messages: [value] };
    case 'open':
      return { type: 'inventory', inventory: value };
    case 'close':
      return { type: 'close' };
    case 'sound':
      return { type: 'sound', sound: value };
    case 'raw': {
      let parsed: unknown;
      try {
        parsed = JSON.parse(value);
      } catch {
        throw new Error('The raw action contains invalid JSON. Fix it before saving.');
      }
      if (!isRec(parsed)) {
        throw new Error('Enter a JSON object for the raw action.');
      }

      return parsed;
    }
    default:
      throw new Error(`zMenu does not support the ${kind} action. Choose another action.`);
  }
}

function editEntry(entry: Rec, actions: GuiAction[]): Rec {
  const { kind, value } = actions[0];
  switch (kind) {
    case 'command':
    case 'console':
    case 'message': {
      const field = kind === 'message' ? 'message' : 'command';
      const key = entry[`${field}s`] == null ? field : `${field}s`;
      const values = actions.map((action) => action.value);

      return { ...entry, [key]: Array.isArray(entry[key]) ? values : value };
    }
    case 'sound':
      return { ...entry, sound: value };
    case 'open':
      return { ...entry, inventory: value };
    default:
      return newEntry(actions[0]);
  }
}

// A command list shares settings such as a delay. Match moved rows first, then edited rows of the same kind.
function actionSources(entries: unknown[], actions: GuiAction[]) {
  const sources = entries.flatMap((entry) => readEntry(entry).map((action) => ({ entry, action })));
  const remaining = new Set(sources);

  const take = (next: GuiAction, exact: boolean) => {
    for (const source of remaining) {
      if (source.action.kind !== next.kind || (exact && source.action.value !== next.value)) {
        continue;
      }

      remaining.delete(source);
      return source.entry;
    }

    return undefined;
  };

  const matches = actions.map((action) => take(action, true));

  return actions.map((action, index) => matches[index] ?? take(action, false));
}

export function writeActions(raw: Rec, actions: GuiAction[], previous: GuiAction[]): void {
  if (deepEqual(actions, previous)) {
    return;
  }
  if (raw.actions != null && !Array.isArray(raw.actions)) {
    throw new Error('The actions section is not a list. Edit it in the text editor.');
  }

  const entries: unknown[] = raw.actions ?? [];
  const sources = actionSources(entries, actions);
  const output: unknown[] = [];
  let index = 0;
  while (index < actions.length) {
    const source = sources[index];
    if (!isRec(source)) {
      output.push(newEntry(actions[index]));
      index++;
      continue;
    }

    const start = index++;
    while (sources[index] === source) {
      index++;
    }

    const group = actions.slice(start, index);
    output.push(deepEqual(group, readEntry(source)) ? source : editEntry(source, group));
  }

  // Rows that the form cannot display still belong in the file.
  entries.forEach((entry, position) => {
    if (readEntry(entry).length === 0) {
      output.splice(position, 0, entry);
    }
  });

  setOrDelete(raw, 'actions', output, output.length === 0);
}
