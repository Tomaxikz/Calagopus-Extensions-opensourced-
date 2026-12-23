import type { Sheet, SheetChanges, StylePatch } from '../api/api.ts';

export interface Pending {
  edits: Map<string, string>;
  formats: Map<string, StylePatch>;
  merges: Map<number, Sheet['merges']>;
  sizes: Map<string, number>;
}

export type Change = { kind: keyof Pending; key: string | number; before: unknown; after: unknown };

const clonePending = (pending: Pending): Pending => ({
  edits: new Map(pending.edits),
  formats: new Map(pending.formats),
  merges: new Map(pending.merges),
  sizes: new Map(pending.sizes),
});

const same = (a: unknown, b: unknown) =>
  a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));

function setIn(pending: Pending, kind: keyof Pending, key: string | number, value: unknown) {
  const map = pending[kind] as Map<string | number, unknown>;
  if (value === undefined) {
    map.delete(key);
  } else {
    map.set(key, value);
  }
}

export function beginChanges(pending: Pending) {
  const draft = clonePending(pending);
  const batch: Change[] = [];
  const set = (kind: keyof Pending, key: string | number, after: unknown) => {
    const before = (draft[kind] as Map<string | number, unknown>).get(key);
    if (same(before, after)) {
      return;
    }

    batch.push({ kind, key, before, after });
    setIn(draft, kind, key, after);
  };

  return { draft, batch, set };
}

export function replayChanges(pending: Pending, batch: Change[], forward: boolean) {
  const next = clonePending(pending);
  const ordered = forward ? batch : [...batch].reverse();
  for (const change of ordered) {
    setIn(next, change.kind, change.key, forward ? change.after : change.before);
  }

  return next;
}

function cellAddress(key: string) {
  const [sheet, row, col] = key.split(':').map(Number);
  return { sheet, row, col };
}

export function sheetChanges(sheets: Pick<Sheet, 'merges'>[], pending: Pending): SheetChanges {
  const edits = Array.from(pending.edits, ([key, value]) => ({ ...cellAddress(key), value }));
  const formats = Array.from(pending.formats, ([key, set]) => ({ ...cellAddress(key), set }));

  const merges: SheetChanges['merges'] = [];
  for (const [sheet, ranges] of pending.merges) {
    const original = sheets[sheet].merges;
    const before = new Set(original.map((range) => range.join(',')));
    const after = new Set(ranges.map((range) => range.join(',')));
    for (const range of original) {
      if (!after.has(range.join(','))) {
        merges.push({ sheet, range, merge: false });
      }
    }

    for (const range of ranges) {
      if (!before.has(range.join(','))) {
        merges.push({ sheet, range, merge: true });
      }
    }
  }

  const sizes = Array.from(pending.sizes, ([key, size]) => {
    const [kind, sheet, index] = key.split(':');
    return kind === 'c'
      ? { sheet: Number(sheet), col: Number(index), size }
      : { sheet: Number(sheet), row: Number(index), size };
  });

  return { edits, formats, merges, sizes };
}
