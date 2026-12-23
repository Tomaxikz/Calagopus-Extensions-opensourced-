const CLOCK = String.raw`\d{1,2}:\d{2}:\d{2}(?:[.,:]\d{1,9})?(?:\s?[AaPp][Mm])?`;
const DATED_CLOCK = String.raw`\d{1,2}:\d{2}(?::\d{2}(?:[.,:]\d{1,9})?)?(?:\s?[AaPp][Mm])?`;
const ZONE = String.raw`(?:\s?(?:Z|UTC|GMT|CET|CEST|EET|EEST|WET|WEST|BST|IST|EST|EDT|CST|CDT|MST|MDT|PST|PDT|JST|KST|AEST|AEDT|[+-]\d{2}:?\d{2}))?`;
const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*';
const WEEKDAY = String.raw`(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,?\s+)?`;

const TIME = new RegExp(
  String.raw`^(?:${[
    String.raw`\d{4}[-/.]\d{1,2}[-/.]\d{1,2}[T _]\s*${DATED_CLOCK}${ZONE}`,
    String.raw`\d{4}[-.]\d{2}[-.]\d{2}[-_]\d{2}[-.]\d{2}[-.]\d{2}(?::\d+)?`,
    String.raw`\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}(?:,| -)?\s+${DATED_CLOCK}${ZONE}`,
    String.raw`\d{8}[ T-]${DATED_CLOCK}${ZONE}`,
    String.raw`${WEEKDAY}\d{1,2}[-/ ]?${MONTH}[-/ ]?\d{4}[: ]${DATED_CLOCK}${ZONE}`,
    String.raw`${WEEKDAY}\d{1,2}[- ]${MONTH}[- ]+${CLOCK}${ZONE}`,
    String.raw`${WEEKDAY}${MONTH} +\d{1,2},? +\d{4},?(?: at)? +${DATED_CLOCK}${ZONE}`,
    String.raw`${WEEKDAY}${MONTH} +\d{1,2} +${CLOCK}${ZONE}(?: \d{4})?${ZONE}`,
    String.raw`\d{2}[-/]\d{2} +${CLOCK}`,
    CLOCK,
    String.raw`\d{1,2}:\d{2}\s?[AaPp][Mm]`,
    String.raw`\d{2}:\d{2}(?= \[)`,
    String.raw`1\d{9}(?=:\s)`,
  ].join('|')})(?!\w)`,
);

const BRACKETED_TIME = /^(?:\d{1,2}:\d{2}|1\d{9}(?:\.\d+)?|1\d{12}|\d+\.\d{3,}s?|\d{4}\.\d{2})(?!\w)/;
const SPLIT_STAMP = new RegExp(String.raw`^\[?(\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4})\]?\s+\[(${CLOCK})\]`);
const UPTIME = /^\s+(\d+\.\d{3,})(?=\s)/;
const CLOSING: Record<string, string> = { '[': ']', '(': ')', '<': '>' };

export interface LeadingTime {
  time: string;
  tag?: string;
  rest: string;
}

export function leadingTime(input: string): LeadingTime | null {
  const uptime = UPTIME.exec(input);
  if (uptime) {
    return { time: uptime[1], rest: input.slice(uptime[0].length) };
  }

  const text = input.trimStart();
  const split = SPLIT_STAMP.exec(text);
  if (split) {
    return { time: `${split[1]} ${split[2]}`, rest: text.slice(split[0].length) };
  }

  const closing = CLOSING[text[0]];
  if (!closing) {
    const match = TIME.exec(text);
    return match ? { time: match[0], rest: text.slice(match[0].length) } : null;
  }

  const inner = text.slice(1).trimStart();
  const match = TIME.exec(inner) ?? BRACKETED_TIME.exec(inner);
  if (!match) {
    return null;
  }

  const end = inner.indexOf(closing, match[0].length);
  if (end < 0) {
    return null;
  }

  const tag = inner
    .slice(match[0].length, end)
    .replace(/^[\s:|,-]+/, '')
    .trim();

  return { time: match[0], tag: tag || undefined, rest: inner.slice(end + 1) };
}

export type DateOrder = 'dmy' | 'mdy';

export interface ReadTime {
  ms: number;
  dayless: boolean;
  order?: DateOrder;
}

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

const fullYear = (year: number) => (year < 100 ? 2000 + year : year);

function readDate(date: string, tail: string, order?: DateOrder) {
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(date) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(date);
  if (match) {
    return { year: +match[1], month: +match[2] - 1, day: +match[3] };
  }

  match = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{2,4})$/.exec(date);
  if (match) {
    const first = +match[1];
    const second = +match[3];
    const settled: DateOrder | undefined = first > 12 ? 'dmy' : second > 12 ? 'mdy' : undefined;
    const way = settled ?? order ?? (match[2] === '/' ? 'mdy' : 'dmy');
    return {
      year: fullYear(+match[4]),
      month: (way === 'dmy' ? second : first) - 1,
      day: way === 'dmy' ? first : second,
      order: settled,
    };
  }

  const named = /(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i.exec(date);
  if (named) {
    const dayText = /(?<!\d)\d{1,2}(?!\d)/.exec(date);
    if (!dayText) {
      return null;
    }

    const yearText = /(?<!\d)\d{4}(?!\d)/.exec(date) ?? /(?<![\d+:-])\d{4}(?!\d)/.exec(tail);
    return {
      year: yearText ? +yearText[0] : new Date().getUTCFullYear(),
      month: MONTHS[named[1].toLowerCase()],
      day: +dayText[0],
    };
  }

  match = /^(\d{2})[-/]?(\d{2})$/.exec(date);
  if (match) {
    return { year: new Date().getUTCFullYear(), month: +match[1] - 1, day: +match[2] };
  }

  return null;
}

const offsetMs = (tail: string) => {
  const zone = /([+-])(\d{2}):?(\d{2})/.exec(tail);
  if (!zone) {
    return 0;
  }

  return (zone[1] === '-' ? -1 : 1) * (+zone[2] * 60 + +zone[3]) * 60000;
};

export function readTime(time: string, order?: DateOrder): ReadTime | null {
  if (/^\d+(?:\.\d+)?s?$/.test(time)) {
    const value = Number.parseFloat(time);
    if (value > 1e11) {
      return { ms: value, dayless: false };
    }

    return { ms: Math.round(value * 1000), dayless: value <= 1e9 };
  }

  const unreal = /^(\d{4})[-.](\d{2})[-.](\d{2})[-_](\d{2})[-.](\d{2})[-.](\d{2})(?::(\d+))?$/.exec(time);
  if (unreal) {
    const [, y, mo, d, h, mi, s, fraction = '0'] = unreal;
    return { ms: Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) + Number(`0.${fraction}`) * 1000, dayless: false };
  }

  const clock = /(?<!\d)(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,:](\d+))?)?(?:\s?([AaPp])[Mm])?/.exec(time);
  if (!clock) {
    const value = Date.parse(time);
    return Number.isNaN(value) ? null : { ms: value, dayless: false };
  }

  const [, hourText, minutes, seconds = '0', fraction = '0', meridiem] = clock;
  let hours = +hourText;
  if (meridiem) {
    hours = (hours % 12) + (meridiem.toLowerCase() === 'p' ? 12 : 0);
  }
  const sinceMidnight = ((hours * 60 + +minutes) * 60 + +seconds) * 1000 + Number(`0.${fraction}`) * 1000;
  const date = time.slice(0, clock.index).replace(/[\s,:T_-]+$/, '');
  if (!date) {
    return { ms: sinceMidnight, dayless: true };
  }

  const tail = time.slice(clock.index + clock[0].length);
  const day = readDate(date, tail, order);
  if (!day) {
    const value = Date.parse(time);
    return Number.isNaN(value) ? null : { ms: value, dayless: false };
  }

  return {
    ms: Date.UTC(day.year, day.month, day.day) + sinceMidnight - offsetMs(tail),
    dayless: false,
    order: day.order,
  };
}
