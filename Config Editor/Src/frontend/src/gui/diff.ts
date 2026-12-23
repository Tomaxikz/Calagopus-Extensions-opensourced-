export type DiffKind = 'same' | 'add' | 'remove';

export interface DiffLine {
  kind: DiffKind;
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

// Limit the comparison table to 16 MiB. Larger edits show the changed middle as one replacement.
function commonLengths(before: string[], after: string[]): Uint32Array | null {
  const width = after.length + 1;
  const cells = (before.length + 1) * width;
  if (cells > 4 * 1024 * 1024) {
    return null;
  }

  const table = new Uint32Array(cells);
  for (let row = before.length - 1; row >= 0; row--) {
    for (let column = after.length - 1; column >= 0; column--) {
      const current = row * width + column;
      if (before[row] === after[column]) {
        table[current] = table[current + width + 1] + 1;
      } else {
        table[current] = Math.max(table[current + width], table[current + 1]);
      }
    }
  }

  return table;
}

export function diffLines(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split('\n');
  const b = after === '' ? [] : after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start++;
  }

  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const width = midB.length + 1;
  const table = commonLengths(midA, midB);

  const out: DiffLine[] = [];
  let oldNo = 1;
  let newNo = 1;
  const push = (kind: DiffKind, text: string) => {
    out.push({
      kind,
      text,
      oldLine: kind === 'add' ? null : oldNo,
      newLine: kind === 'remove' ? null : newNo,
    });
    if (kind !== 'add') {
      oldNo++;
    }
    if (kind !== 'remove') {
      newNo++;
    }
  };

  for (let k = 0; k < start; k++) {
    push('same', a[k]);
  }

  let i = 0;
  let j = 0;
  while (table && i < midA.length && j < midB.length) {
    if (midA[i] === midB[j]) {
      push('same', midA[i]);
      i++;
      j++;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      push('remove', midA[i]);
      i++;
    } else {
      push('add', midB[j]);
      j++;
    }
  }

  for (; i < midA.length; i++) {
    push('remove', midA[i]);
  }

  for (; j < midB.length; j++) {
    push('add', midB[j]);
  }

  for (let k = endA; k < a.length; k++) {
    push('same', a[k]);
  }

  return out;
}

export interface DiffStats {
  added: number;
  removed: number;
}

export function diffStats(lines: DiffLine[]): DiffStats {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === 'add') {
      added++;
    } else if (line.kind === 'remove') {
      removed++;
    }
  }

  return { added, removed };
}

export function collapseDiff(lines: DiffLine[], context = 3): (DiffLine | { skipped: number })[] {
  const keep = Array.from(lines, () => false);
  lines.forEach((line, index) => {
    if (line.kind === 'same') {
      return;
    }

    const start = Math.max(0, index - context);
    const end = Math.min(lines.length - 1, index + context);
    for (let lineIndex = start; lineIndex <= end; lineIndex++) {
      keep[lineIndex] = true;
    }
  });
  const out: (DiffLine | { skipped: number })[] = [];
  let skipped = 0;
  lines.forEach((line, index) => {
    if (keep[index]) {
      if (skipped > 0) {
        out.push({ skipped });
      }
      skipped = 0;
      out.push(line);
    } else {
      skipped++;
    }
  });
  if (skipped > 0) {
    out.push({ skipped });
  }

  return out;
}
