export interface LyricWord {
  time: number;
  text: string;
}

export interface LyricLine {
  time: number | null;
  text: string;
  words?: LyricWord[];
  end?: number;
}

export interface Lyrics {
  synced: boolean;
  lines: LyricLine[];
}

const timeTag = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;
const wordTag = /<(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)>/g;
const metaTag = /^\[(?:(?:ar|ti|al|au|by|re|ve|length|offset):[^\]]*|#[^\]]*)\]$/i;

export function parseLyrics(source: string): Lyrics {
  let offset = 0;
  const offsetMatch = source.match(/\[offset:\s*([+-]?\d+)\]/i);
  if (offsetMatch) {
    offset = Number(offsetMatch[1]) / 1000;
  }

  const synced: LyricLine[] = [];
  const plain: LyricLine[] = [];

  for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (metaTag.test(line)) {
      continue;
    }

    const times: number[] = [];
    let rest = line;
    timeTag.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = timeTag.exec(line))) {
      times.push(Number(match[1]) * 60 + Number(match[2].replace(':', '.')) - offset);
    }
    if (times.length) {
      rest = line.replace(timeTag, '').trim();
    }

    if (times.length) {
      const timed = readWordTimes(rest, offset);
      for (const time of times) synced.push({ time: Math.max(0, time), ...timed });
    } else {
      plain.push({ time: null, text: line });
    }
  }

  if (synced.length) {
    synced.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
    return { synced: true, lines: synced };
  }

  while (plain.length && !plain[0].text) plain.shift();
  while (plain.length && !plain[plain.length - 1].text) plain.pop();

  return { synced: false, lines: plain };
}

function readWordTimes(text: string, offset: number): Omit<LyricLine, 'time'> {
  wordTag.lastIndex = 0;
  if (!wordTag.test(text)) {
    return { text };
  }

  const words: LyricWord[] = [];
  let end: number | undefined;
  let lead = '';
  let match: RegExpExecArray | null;
  let last: { time: number; from: number } | null = null;
  wordTag.lastIndex = 0;
  while ((match = wordTag.exec(text))) {
    const segment = text.slice(last ? last.from : 0, match.index);
    if (last) {
      words.push({ time: last.time, text: segment });
    } else {
      lead = segment;
    }
    last = {
      time: Math.max(0, Number(match[1]) * 60 + Number(match[2].replace(':', '.')) - offset),
      from: wordTag.lastIndex,
    };
  }
  if (last) {
    const tail = text.slice(last.from);
    if (tail.trim()) {
      words.push({ time: last.time, text: tail });
    } else {
      end = last.time;
    }
  }
  if (lead.trim() && words.length) {
    words[0] = { time: words[0].time, text: lead + words[0].text };
  }
  const kept = words.filter((word) => word.text);
  return {
    text: kept
      .map((word) => word.text)
      .join('')
      .replace(/\s+/g, ' ')
      .trim(),
    words: kept,
    end,
  };
}

export function hasLyrics(lyrics: Lyrics | null): lyrics is Lyrics {
  return !!lyrics && lyrics.lines.some((line) => line.text);
}

export function formatTimestamp(seconds: number) {
  const safe = Math.max(0, seconds);
  const m = Math.floor(safe / 60);
  const s = safe - m * 60;
  return `[${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}]`;
}

export function stripTimestamps(line: string) {
  return line.replace(timeTag, '').replace(/^\s+/, '');
}
