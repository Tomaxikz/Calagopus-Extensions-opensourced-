import { detectFormat, type Level, type LogFormat } from './formats.ts';
import { stripStyles, stripWithMap } from './styles.ts';
import { type DateOrder, readTime } from './times.ts';
import { analyzeTrace, type TraceInfo } from './traces.ts';

export interface LogEntry {
  id: number;
  line: number;
  time?: string;
  at?: number;
  level: Level;
  thread?: string;
  source?: string;
  message: string;
  detail: string[];
  fields?: Record<string, string>;
  trace?: TraceInfo | null;
}

const TRACE_LINE = /^\s*(?:at\s+\S|Caused by:|Suppressed:|\.\.\. \d+ (?:more|common frames omitted))/;
// oxlint-disable-next-line no-control-regex -- ANSI color codes start with the escape character.
const OPENS_RED = /^(?:\x1b\[[01]?m)*(?:\x1b\[(?!(?:38|48);)(?:\d+;)*(?:31|91)(?:;\d+)*m|§[c4]|\^[18](?![\d.]))/;
// oxlint-disable-next-line no-control-regex -- ANSI color codes start with the escape character.
const OPENS_YELLOW = /^(?:\x1b\[[01]?m)*(?:\x1b\[(?!(?:38|48);)(?:\d+;)*(?:33|93)(?:;\d+)*m|§[e6]|\^3(?![\d.]))/;

const colorLevel = (message: string): Level | undefined => {
  if (OPENS_RED.test(message)) {
    return 'error';
  }

  return OPENS_YELLOW.test(message) ? 'warn' : undefined;
};

export class LogParser {
  readonly entries: LogEntry[] = [];
  private lineNumber = 0;
  private lastDayless: number | undefined;
  private dayOffset = 0;
  private dateOrder: DateOrder | undefined;

  constructor(readonly format: LogFormat) {}

  push(lines: string[]) {
    const firstChanged = Math.max(0, this.entries.length - 1);
    for (const raw of lines) {
      this.add(raw);
    }

    for (let i = firstChanged; i < this.entries.length; i++) {
      this.finish(this.entries[i]);
    }

    return firstChanged;
  }

  private add(raw: string) {
    this.lineNumber++;
    const { text, map } = stripWithMap(raw);
    const head = text.trim() ? this.format.parse(text) : null;
    const previous = this.entries[this.entries.length - 1];
    const traceLine = head && previous && TRACE_LINE.test(head.message) && previous.thread === head.thread;
    if (!head || traceLine) {
      if (!previous) {
        if (text.trim()) {
          this.entries.push({ id: 0, line: this.lineNumber, level: 'none', message: raw, detail: [] });
        }
      } else if (text.trim()) {
        previous.detail.push(traceLine && head ? this.original(raw, map, text, head.message) : raw);
      }

      return;
    }

    let at: number | undefined;
    if (head.time) {
      const read = readTime(head.time, this.dateOrder);
      if (read?.order && read.order !== this.dateOrder) {
        this.dateOrder = read.order;
        for (const entry of this.entries) {
          const again = entry.time ? readTime(entry.time, read.order) : null;
          if (again && !again.dayless) {
            entry.at = again.ms;
          }
        }
      }
      if (read?.dayless) {
        if (this.lastDayless !== undefined && read.ms < this.lastDayless - 3600000) {
          this.dayOffset++;
        }
        this.lastDayless = read.ms;
        at = read.ms + this.dayOffset * 86400000;
      } else if (read) {
        at = read.ms;
      }
    }

    const message = this.original(raw, map, text, head.message);
    this.entries.push({
      id: this.entries.length,
      line: this.lineNumber,
      time: head.time,
      at,
      level: head.level && head.level !== 'none' ? head.level : (colorLevel(message) ?? 'none'),
      thread: head.thread,
      source: head.source,
      message,
      detail: head.extra ? [...head.extra] : [],
      fields: head.fields,
    });
  }

  private original(raw: string, map: number[] | null, plain: string, message: string) {
    if (!map) {
      return message;
    }

    const start = plain.lastIndexOf(message);
    if (start < 0) {
      return message;
    }
    if (plain.length - start !== message.length) {
      return message;
    }

    return raw.slice(start > 0 ? map[start - 1] + 1 : 0);
  }

  private finish(entry: LogEntry) {
    entry.trace = entry.detail.length
      ? analyzeTrace([stripStyles(entry.message), ...entry.detail.map(stripStyles)])
      : null;
    if (entry.trace && entry.level === 'none') {
      entry.level = 'error';
    }
  }
}

export function splitLines(text: string) {
  const lines = text.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') {
    lines.pop();
  }

  return lines;
}

export function parseLog(text: string, format?: LogFormat) {
  const lines = splitLines(text);
  const parser = new LogParser(format ?? detectFormat(lines));
  parser.push(lines);

  return parser;
}

export async function decodeLog(bytes: Uint8Array) {
  let data = bytes;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
    data = new Uint8Array(await new Response(stream).arrayBuffer());
  }

  return new TextDecoder('utf-8').decode(data);
}

export const SEVERITY: Record<Level, number> = { fatal: 0, error: 1, warn: 2, info: 3, debug: 4, trace: 5, none: 6 };

export function countLevels(entries: LogEntry[]) {
  const counts: Record<Level, number> = { fatal: 0, error: 0, warn: 0, info: 0, debug: 0, trace: 0, none: 0 };
  for (const entry of entries) counts[entry.level]++;

  return counts;
}

export interface Problem {
  key: string;
  level: Level;
  title: string;
  culprit?: string;
  entries: number[];
}

export function normalizeMessage(text: string) {
  return text
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '#')
    .replace(/0x[0-9a-f]+/gi, '#')
    .replace(/"[^"]*"|'[^']*'/g, '"#"')
    .replace(/\d+(?:\.\d+)?/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

const shortType = (type: string) => type.split('.').pop() ?? type;

export function groupProblems(entries: LogEntry[]): Problem[] {
  const groups = new Map<string, Problem>();
  for (const entry of entries) {
    if (SEVERITY[entry.level] > SEVERITY.warn) {
      continue;
    }

    const trace = entry.trace;
    const root = trace ? trace.blocks[trace.rootIndex] : undefined;
    const plain = stripStyles(entry.message);
    const key = trace ? `trace:${trace.signature}` : `${entry.level}:${normalizeMessage(plain)}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        level: entry.level,
        title: root
          ? `${shortType(root.type) || 'Error'}${root.message ? `: ${root.message.split('\n')[0]}` : ''}`
          : plain,
        culprit: trace?.culprit?.name,
        entries: [],
      };
      groups.set(key, group);
    }
    if (SEVERITY[entry.level] < SEVERITY[group.level]) {
      group.level = entry.level;
    }
    group.entries.push(entry.id);
  }

  return [...groups.values()].sort(
    (a, b) =>
      SEVERITY[a.level] - SEVERITY[b.level] || b.entries.length - a.entries.length || a.entries[0] - b.entries[0],
  );
}

export interface TimelineBucket {
  counts: Record<'error' | 'warn' | 'other', number>;
  first: number;
  last: number;
  start: number;
}

export function buildTimeline(entries: LogEntry[], size = 120) {
  if (entries.length < 2) {
    return null;
  }

  const timed = entries.filter((entry) => entry.at !== undefined);
  const byTime = timed.length >= entries.length * 0.5;
  const position = (entry: LogEntry, index: number) => (byTime ? (entry.at ?? Number.NaN) : index);
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;
  entries.forEach((entry, index) => {
    const value = position(entry, index);
    if (Number.isNaN(value)) {
      return;
    }

    start = Math.min(start, value);
    end = Math.max(end, value);
  });
  if (!Number.isFinite(start) || end <= start) {
    return null;
  }

  const buckets: TimelineBucket[] = Array.from({ length: size }, (_, i) => ({
    counts: { error: 0, warn: 0, other: 0 },
    first: -1,
    last: -1,
    start: start + ((end - start) * i) / size,
  }));
  entries.forEach((entry, index) => {
    const value = position(entry, index);
    if (Number.isNaN(value)) {
      return;
    }

    const bucket = buckets[Math.min(size - 1, Math.floor(((value - start) / (end - start)) * size))];
    if (bucket.first < 0) {
      bucket.first = entry.id;
    }
    bucket.last = entry.id;
    if (entry.level === 'fatal' || entry.level === 'error') {
      bucket.counts.error++;
    } else if (entry.level === 'warn') {
      bucket.counts.warn++;
    } else {
      bucket.counts.other++;
    }
  });

  return { buckets, start, end, byTime };
}
