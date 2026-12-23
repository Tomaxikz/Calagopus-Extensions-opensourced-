import type { LyricLine, Lyrics } from './lrc.ts';

export interface RowWord {
  text: string;
  start: number | null;
  backing: boolean;
}

export interface LyricRow {
  kind: 'line' | 'section' | 'break';
  source: number;
  start: number | null;
  end: number | null;
  label: string;
  words: RowWord[];
}

const SECTION_NAME =
  /^(?:verse|chorus|pre-?chorus|post-?chorus|bridge|intro|outro|hook|refrain|interlude|instrumental|solo|breakdown|drop|build-?up|spoken|skit)\b/i;

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

const TOKEN =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}][^\S\n]*|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+\s*/gu;

const SYLLABLE_SECONDS = 0.3;
const BREAK_SECONDS = 5;
const HOLD_SECONDS = 2.5;

export function sectionLabel(text: string) {
  const square = /^\s*\[([^\]]{1,40})\]\s*$/.exec(text);
  if (square) {
    return square[1].trim();
  }

  const round = /^\s*\(([^)]{1,40})\)\s*$/.exec(text);
  if (round && SECTION_NAME.test(round[1].trim())) {
    return round[1].trim();
  }

  const named = /^\s*([^:]{1,30}):\s*$/.exec(text);
  if (named && SECTION_NAME.test(named[1].trim())) {
    return named[1].trim();
  }

  return null;
}

export function syllables(word: string) {
  if (CJK.test(word)) {
    return 1;
  }

  const letters = word.toLowerCase().replace(/[^\p{L}]/gu, '');
  if (!letters) {
    return 0;
  }

  let groups = letters.match(/[aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüýÿ]+/g)?.length ?? 1;
  if (groups > 1 && /[^aeiouy]e$/.test(letters) && !/[^aeiouy]le$/.test(letters)) {
    groups--;
  }

  return Math.max(1, groups);
}

export function splitWords(text: string): RowWord[] {
  const words: RowWord[] = [];
  let depth = 0;
  for (const token of text.match(TOKEN) ?? []) {
    const opens = (token.match(/\(/g) ?? []).length;
    const closes = (token.match(/\)/g) ?? []).length;
    const backing = depth > 0 || token.trimStart().startsWith('(');
    words.push({ text: token, start: null, backing });
    depth = Math.max(0, depth + opens - closes);
  }

  return words;
}

function timeWords(line: LyricLine, next: number | null): { words: RowWord[]; end: number } {
  const start = line.time ?? 0;
  if (line.words?.length) {
    const full = line.words.map((word) => word.text).join('');
    const bounds: { from: number; time: number }[] = [];
    let offset = 0;
    for (const word of line.words) {
      bounds.push({ from: offset, time: word.time });
      offset += word.text.length;
    }

    let cursor = 0;
    const words = splitWords(full).map((word) => {
      const at = full.indexOf(word.text, cursor);
      cursor = at + word.text.length;
      let time = bounds[0].time;
      for (const bound of bounds)
        if (bound.from <= at) {
          time = bound.time;
        }

      return { ...word, start: time };
    });
    const last = words[words.length - 1];
    const estimated = (last?.start ?? start) + syllables(last?.text ?? '') * SYLLABLE_SECONDS + 0.6;
    return { words, end: line.end ?? Math.min(next ?? Number.POSITIVE_INFINITY, estimated) };
  }

  const words = splitWords(line.text);
  const weights = words.map((word, index) => syllables(word.text) + (index === words.length - 1 ? 1 : 0));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const room = next !== null ? Math.max(0.2, next - start) : Number.POSITIVE_INFINITY;
  const sung = Math.min(room * 0.9, total * SYLLABLE_SECONDS + 0.35);
  let at = start;
  for (let index = 0; index < words.length; index++) {
    words[index].start = at;
    at += total ? (weights[index] / total) * sung : 0;
  }

  return { words, end: start + sung };
}

export function buildRows(lyrics: Lyrics, options: { breaks?: boolean } = {}): LyricRow[] {
  const breaks = options.breaks ?? true;
  const rows: LyricRow[] = [];
  const lines = lyrics.lines;

  if (!lyrics.synced) {
    return lines.map((line, source) => {
      const label = sectionLabel(line.text);
      return label !== null
        ? { kind: 'section', source, start: null, end: null, label, words: [] }
        : { kind: 'line', source, start: null, end: null, label: '', words: splitWords(line.text) };
    });
  }

  const nextSung = (from: number) => {
    for (let index = from + 1; index < lines.length; index++) {
      if (lines[index].text.trim() && sectionLabel(lines[index].text) === null) {
        return lines[index].time;
      }
    }

    return null;
  };

  const first = nextSung(-1);
  if (breaks && first !== null && first >= BREAK_SECONDS && lines[0]?.text.trim()) {
    rows.push({ kind: 'break', source: -1, start: 0, end: first, label: '', words: [] });
  }

  for (let source = 0; source < lines.length; source++) {
    const line = lines[source];
    const start = line.time ?? 0;
    const next = lines[source + 1]?.time ?? null;
    const label = sectionLabel(line.text);
    if (label !== null) {
      rows.push({ kind: 'section', source, start, end: next, label, words: [] });
      continue;
    }
    if (!line.text.trim()) {
      if (breaks) {
        rows.push({ kind: 'break', source, start, end: nextSung(source) ?? next ?? start + 4, label: '', words: [] });
      } else {
        rows.push({ kind: 'line', source, start, end: next, label: '', words: [] });
      }
      continue;
    }

    const { words, end } = timeWords(line, next);
    rows.push({ kind: 'line', source, start, end, label: '', words });
    const following = lines[source + 1];
    const pauseFrom = (line.end ?? end) + HOLD_SECONDS;
    if (breaks && next !== null && following?.text.trim() && next - pauseFrom >= BREAK_SECONDS) {
      rows.push({ kind: 'break', source: -1, start: pauseFrom, end: next, label: '', words: [] });
    }
  }

  return rows;
}

export function activeRow(rows: LyricRow[], time: number) {
  let found = -1;
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    if (row.start === null || row.start > time + 0.05) {
      if (row.start !== null) {
        break;
      }
      continue;
    }

    if (row.kind !== 'section') {
      found = index;
    }
  }

  return found;
}

export function wordsSung(row: LyricRow, time: number) {
  let count = 0;
  for (const word of row.words) {
    if (word.start === null || word.start > time + 0.05) {
      break;
    }

    count++;
  }

  return count;
}

export const BREAK_DOTS = [0.1, 0.4, 0.7];

export interface LyricPosition {
  active: number;
  sung: number;
  dots: number;
}

export const NO_POSITION: LyricPosition = { active: -1, sung: 0, dots: 0 };

export function lyricPosition(rows: LyricRow[], time: number): LyricPosition {
  const active = activeRow(rows, time);
  const row = rows[active];
  if (!row) {
    return NO_POSITION;
  }
  if (row.kind === 'break') {
    const span = row.start !== null && row.end !== null ? row.end - row.start : 0;
    const progress = span > 0 ? (time - (row.start ?? 0)) / span : 0;
    return { active, sung: 0, dots: BREAK_DOTS.filter((at) => progress >= at).length };
  }

  return { active, sung: wordsSung(row, time), dots: 0 };
}

export const samePosition = (a: LyricPosition, b: LyricPosition) =>
  a.active === b.active && a.sung === b.sung && a.dots === b.dots;

export function trailingBacking(words: RowWord[]): number {
  let start = words.length;
  while (start > 0 && words[start - 1].backing) start--;

  return start > 0 && start < words.length ? start : -1;
}

export interface ShowcaseState {
  shown: number[];
  bracket: boolean;
}

export function showcaseWords(row: LyricRow | undefined, sung: number): ShowcaseState {
  if (!row || row.kind !== 'line') {
    return { shown: [], bracket: false };
  }

  const tail = trailingBacking(row.words);
  const count = Math.min(sung, row.words.length);
  if (tail > 0 && count > tail) {
    return { shown: range(tail, count), bracket: true };
  }

  return { shown: range(0, count), bracket: false };
}

const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
