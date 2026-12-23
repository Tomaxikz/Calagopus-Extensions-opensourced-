import type { GuiItem, Rec } from '../types/menu.ts';
import { deepEqual } from '../lib/deepEqual.ts';

export function firstFreeSlot(items: GuiItem[], size: number): number | null {
  const occupied = new Set(items.flatMap((item) => item.slots));
  for (let slot = 0; slot < size; slot++) {
    if (!occupied.has(slot)) {
      return slot;
    }
  }

  return null;
}

function replaceSlot(item: GuiItem, from: number, to: number): GuiItem {
  const slots = item.slots.map((slot) => (slot === from ? to : slot));

  return { ...item, slots: [...new Set(slots)] };
}

export function moveItemSlot(items: GuiItem[], itemIndex: number, from: number, to: number): GuiItem[] {
  const occupant = items.findIndex((item, index) => index !== itemIndex && item.slots.includes(to));

  return items.map((item, index) => {
    if (index === itemIndex) {
      return replaceSlot(item, from, to);
    }
    if (index === occupant) {
      return replaceSlot(item, to, from);
    }

    return item;
  });
}

export function toggleItemSlot(items: GuiItem[], itemIndex: number, slot: number): GuiItem[] {
  return items.map((item, index) => {
    if (index !== itemIndex) {
      return item;
    }
    if (!item.slots.includes(slot)) {
      return { ...item, slots: [...item.slots, slot].sort((a, b) => a - b) };
    }
    if (item.slots.length === 1) {
      return item;
    }

    return { ...item, slots: item.slots.filter((entry) => entry !== slot) };
  });
}

export function parseSlotSpec(spec: unknown, max = 53): number[] {
  const slots: number[] = [];
  const seen = new Set<number>();
  const add = (slot: number) => {
    if (Number.isInteger(slot) && slot >= 0 && slot <= max && !seen.has(slot)) {
      seen.add(slot);
      slots.push(slot);
    }
  };

  const visit = (value: unknown) => {
    if (typeof value === 'number') {
      add(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) {
        visit(entry);
      }
      return;
    }
    if (typeof value !== 'string') {
      return;
    }

    for (const part of value.split(',')) {
      const token = part.trim();
      if (token === '') {
        continue;
      }

      const range = /^(\d+)\s*(?:-|\.\.|to)\s*(\d+)$/.exec(token);
      if (range) {
        const first = Number(range[1]);
        const last = Number(range[2]);
        const start = Math.min(first, last);
        const end = Math.min(Math.max(first, last), max);
        for (let slot = start; slot <= end; slot++) {
          add(slot);
        }
      } else if (/^\d+$/.test(token)) {
        add(Number(token));
      }
    }
  };

  visit(spec);

  return slots;
}

export function formatSlotList(slots: number[]): (number | string)[] {
  const sorted = [...new Set(slots)].sort((a, b) => a - b);
  const ranges: (number | string)[] = [];
  let start = 0;
  while (start < sorted.length) {
    let end = start;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) {
      end++;
    }

    if (end - start >= 2) {
      ranges.push(`${sorted[start]}-${sorted[end]}`);
    } else {
      ranges.push(...sorted.slice(start, end + 1));
    }

    start = end + 1;
  }

  return ranges;
}

export function formatSlotSpec(slots: number[]): string {
  return formatSlotList(slots).join(',');
}

export function slotToRowCol(slot: number): { row: number; col: number } {
  return { row: Math.floor(slot / 9), col: slot % 9 };
}

export function rowColToSlot(row: number, col: number): number {
  return row * 9 + col;
}

export function chestPositionToSlot(x: number, y: number): number {
  return (y - 1) * 9 + (x - 1);
}

export function slotToChestPosition(slot: number): { x: number; y: number } {
  return { x: (slot % 9) + 1, y: Math.floor(slot / 9) + 1 };
}

export function shapeSlots(shape: string[], char: string): number[] {
  const out: number[] = [];
  shape.forEach((line, row) => {
    const chars = Array.from(line);
    chars.forEach((c, col) => {
      if (c === char && col < 9) {
        out.push(rowColToSlot(row, col));
      }
    });
  });

  return out;
}

export function shapeChars(shape: string[], blank = ' '): string[] {
  const characters = new Set<string>();
  for (const line of shape) {
    for (const char of line) {
      if (char !== blank) {
        characters.add(char);
      }
    }
  }

  return [...characters];
}

export function buildShape(rows: number, charSlots: Map<string, number[]>, filler = ' '): string[] {
  const grid: string[][] = Array.from({ length: rows }, () => Array.from({ length: 9 }, () => filler));
  for (const [char, slots] of charSlots) {
    for (const slot of slots) {
      if (!Number.isInteger(slot) || slot < 0 || slot >= rows * 9) {
        continue;
      }

      const { row, col } = slotToRowCol(slot);
      grid[row][col] = char;
    }
  }

  return grid.map((row) => row.join(''));
}

export function writeSingleSlot(raw: Rec, slots: number[], previous: number[]): void {
  if (deepEqual(slots, previous)) {
    return;
  }

  if (slots.length === 0) {
    delete raw.slot;
  } else {
    raw.slot = slots[0];
  }
}

export function writeSlotSpec(raw: Rec, slots: number[], previous: number[]): void {
  if (deepEqual(slots, previous)) {
    return;
  }

  if (slots.length === 0) {
    delete raw.slot;
    delete raw.slots;
  } else if (slots.length === 1) {
    delete raw.slots;
    raw.slot = slots[0];
  } else {
    delete raw.slot;
    raw.slots = formatSlotList(slots);
  }
}
