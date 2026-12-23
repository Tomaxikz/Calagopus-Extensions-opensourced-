import type { TextFormat } from '../types/menu.ts';

export interface TextSpan {
  text: string;
  color: string | null;
  bold: boolean;
  italic: boolean;
  underlined: boolean;
  strikethrough: boolean;
  obfuscated: boolean;
}

export const LEGACY_COLORS: Record<string, { name: string; hex: string }> = {
  '0': { name: 'black', hex: '#000000' },
  '1': { name: 'dark_blue', hex: '#0000aa' },
  '2': { name: 'dark_green', hex: '#00aa00' },
  '3': { name: 'dark_aqua', hex: '#00aaaa' },
  '4': { name: 'dark_red', hex: '#aa0000' },
  '5': { name: 'dark_purple', hex: '#aa00aa' },
  '6': { name: 'gold', hex: '#ffaa00' },
  '7': { name: 'gray', hex: '#aaaaaa' },
  '8': { name: 'dark_gray', hex: '#555555' },
  '9': { name: 'blue', hex: '#5555ff' },
  a: { name: 'green', hex: '#55ff55' },
  b: { name: 'aqua', hex: '#55ffff' },
  c: { name: 'red', hex: '#ff5555' },
  d: { name: 'light_purple', hex: '#ff55ff' },
  e: { name: 'yellow', hex: '#ffff55' },
  f: { name: 'white', hex: '#ffffff' },
};

export type FormatKey = 'bold' | 'italic' | 'underlined' | 'strikethrough' | 'obfuscated';

type Style = Omit<TextSpan, 'text'>;

const FORMAT_KEYS: FormatKey[] = ['bold', 'italic', 'underlined', 'strikethrough', 'obfuscated'];

const FORMAT_LEGACY_CODE: Record<FormatKey, string> = {
  bold: 'l',
  italic: 'o',
  underlined: 'n',
  strikethrough: 'm',
  obfuscated: 'k',
};

const LEGACY_FORMAT_CODE = Object.fromEntries(FORMAT_KEYS.map((key) => [FORMAT_LEGACY_CODE[key], key]));

const MM_FORMAT_ALIAS: Record<string, FormatKey> = {
  bold: 'bold',
  b: 'bold',
  italic: 'italic',
  i: 'italic',
  em: 'italic',
  underlined: 'underlined',
  u: 'underlined',
  strikethrough: 'strikethrough',
  st: 'strikethrough',
  obfuscated: 'obfuscated',
  obf: 'obfuscated',
};

const NAME_TO_HEX: Record<string, string> = {};
const HEX_TO_NAME: Record<string, string> = {};
const HEX_TO_CODE: Record<string, string> = {};

for (const [code, c] of Object.entries(LEGACY_COLORS)) {
  NAME_TO_HEX[c.name] = c.hex;
  NAME_TO_HEX[c.name.replace('_', '')] = c.hex;
  HEX_TO_NAME[c.hex] = c.name;
  HEX_TO_CODE[c.hex] = code;
}
NAME_TO_HEX.grey = '#aaaaaa';
NAME_TO_HEX.dark_grey = '#555555';

function blank(): Style {
  return { color: null, bold: false, italic: false, underlined: false, strikethrough: false, obfuscated: false };
}

function sameStyle(a: Style, b: Style): boolean {
  return (
    a.color === b.color &&
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underlined === b.underlined &&
    a.strikethrough === b.strikethrough &&
    a.obfuscated === b.obfuscated
  );
}

function pushSpan(spans: TextSpan[], text: string, style: Style): void {
  if (text === '') {
    return;
  }

  const last = spans[spans.length - 1];
  if (last && sameStyle(last, style)) {
    last.text += text;
  } else {
    spans.push({ text, ...style });
  }
}

function isHexDigit(c: string | undefined): boolean {
  return c !== undefined && /^[0-9a-fA-F]$/.test(c);
}

function isMarker(c: string | undefined): boolean {
  return c === '&' || c === '§';
}

export function parseLegacy(input: string): TextSpan[] {
  const spans: TextSpan[] = [];
  let style = blank();
  let buf = '';
  const flush = () => {
    pushSpan(spans, buf, style);
    buf = '';
  };
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (!isMarker(ch) || i + 1 >= input.length) {
      buf += ch;
      i++;
      continue;
    }

    const next = input[i + 1];
    if (next === '#' && /^[0-9a-fA-F]{6}$/.test(input.slice(i + 2, i + 8))) {
      flush();
      style = { ...blank(), color: `#${input.slice(i + 2, i + 8).toLowerCase()}` };
      i += 8;
      continue;
    }

    if (next === 'x' || next === 'X') {
      let hex = '';
      let j = i + 2;
      for (let n = 0; n < 6; n++) {
        if (isMarker(input[j]) && isHexDigit(input[j + 1])) {
          hex += input[j + 1];
          j += 2;
        } else {
          break;
        }
      }

      if (hex.length === 6) {
        flush();
        style = { ...blank(), color: `#${hex.toLowerCase()}` };
        i = j;
        continue;
      }
    }

    const lower = next.toLowerCase();
    if (LEGACY_COLORS[lower]) {
      flush();
      style = { ...blank(), color: LEGACY_COLORS[lower].hex };
      i += 2;
      continue;
    }
    if (LEGACY_FORMAT_CODE[lower]) {
      flush();
      style = { ...style, [LEGACY_FORMAT_CODE[lower]]: true };
      i += 2;
      continue;
    }
    if (lower === 'r') {
      flush();
      style = blank();
      i += 2;
      continue;
    }

    buf += ch;
    i++;
  }

  flush();

  return spans;
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [Number.parseInt(h.slice(0, 2), 16), Number.parseInt(h.slice(2, 4), 16), Number.parseInt(h.slice(4, 6), 16)];
}

function rgbToHex(r: number, g: number, b: number): string {
  const part = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

function normalizeHex(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) {
    return v;
  }
  if (/^#[0-9a-f]{3}$/.test(v)) {
    return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
  }
  if (NAME_TO_HEX[v]) {
    return NAME_TO_HEX[v];
  }

  return null;
}

function gradientColor(stops: string[], t: number): string {
  if (stops.length === 0) {
    return '#ffffff';
  }
  if (stops.length === 1) {
    return stops[0];
  }

  const scaled = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const local = scaled - idx;
  const a = hexToRgb(stops[idx]);
  const b = hexToRgb(stops[idx + 1]);

  return rgbToHex(a[0] + (b[0] - a[0]) * local, a[1] + (b[1] - a[1]) * local, a[2] + (b[2] - a[2]) * local);
}

function hsvToHex(h: number, s: number, v: number): string {
  const hue = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) {
    [r, g, b] = [c, x, 0];
  } else if (hue < 120) {
    [r, g, b] = [x, c, 0];
  } else if (hue < 180) {
    [r, g, b] = [0, c, x];
  } else if (hue < 240) {
    [r, g, b] = [0, x, c];
  } else if (hue < 300) {
    [r, g, b] = [x, 0, c];
  } else {
    [r, g, b] = [c, 0, x];
  }

  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

interface Frame {
  kind: 'gradient' | 'rainbow';
  stops: string[];
  phase: number;
  reverse: boolean;
  total: number;
  seen: number;
}

interface Entry {
  key: string;
  color?: string;
  format?: FormatKey;
  negate?: boolean;
  frame?: Frame;
}

interface Segment {
  text: string;
  style: Style;
  frame: Frame | null;
}

const TAG_RE = /^<(\/?)(!?)([a-zA-Z_#][a-zA-Z0-9_#-]*?)(?::([^<>]*))?>/;

function colorKeyFor(name: string): string | null {
  const n = name.toLowerCase();
  if (n === 'color' || n === 'c' || n === 'colour') {
    return 'color';
  }
  if (n.startsWith('#') || NAME_TO_HEX[n]) {
    return 'color';
  }

  return null;
}

function closingTagKey(name: string): string | null {
  const colorKey = colorKeyFor(name);
  if (colorKey) {
    return colorKey;
  }

  const format = MM_FORMAT_ALIAS[name];
  if (format) {
    return `fmt:${format}`;
  }

  return name === 'gradient' || name === 'rainbow' ? name : null;
}

function foldStyle(stack: Entry[]): { style: Style; frame: Frame | null } {
  const style = blank();
  let frame: Frame | null = null;
  for (const entry of stack) {
    if (entry.color !== undefined) {
      style.color = entry.color;
      frame = null;
    } else if (entry.frame) {
      frame = entry.frame;
      style.color = null;
    } else if (entry.format) {
      style[entry.format] = !entry.negate;
    }
  }

  return { style, frame };
}

function colorFrame(kind: Frame['kind'], argument: string | undefined): Frame {
  const stops: string[] = [];
  let phase = 0;
  let reverse = false;

  for (const part of (argument ?? '').split(':')) {
    if (part === '') {
      continue;
    }

    const color = kind === 'gradient' ? normalizeHex(part) : null;
    if (color) {
      stops.push(color);
    } else if (kind === 'rainbow' && part === '!') {
      reverse = true;
    } else if (Number.isFinite(Number(part))) {
      phase = Number(part);
    }
  }

  if (kind === 'gradient' && stops.length === 0) {
    stops.push('#ffffff', '#000000');
  }

  return { kind, stops, phase, reverse, total: 0, seen: 0 };
}

function openingTag(name: string, argument: string | undefined, negate: boolean): Entry | null {
  if (name === 'gradient' || name === 'rainbow') {
    return { key: name, frame: colorFrame(name, argument) };
  }

  const format = MM_FORMAT_ALIAS[name];
  if (format && (argument === undefined || argument === 'true' || argument === 'false')) {
    return { key: `fmt:${format}`, format, negate: negate || argument === 'false' };
  }

  let color: string | null = null;
  if (name === 'color' || name === 'c' || name === 'colour') {
    color = argument ? normalizeHex(argument) : null;
  } else if (!negate && argument === undefined && colorKeyFor(name)) {
    color = normalizeHex(name);
  }

  return color ? { key: 'color', color } : null;
}

function renderSegments(segments: Segment[]): TextSpan[] {
  // A gradient can span multiple formatting tags. Count all its characters before assigning colors.
  for (const { frame, text } of segments) {
    if (frame) {
      frame.total += Array.from(text).length;
    }
  }

  const spans: TextSpan[] = [];
  for (const { text, style, frame } of segments) {
    if (!frame) {
      pushSpan(spans, text, style);
      continue;
    }

    for (const character of text) {
      const index = frame.seen++;
      let color: string;
      if (frame.kind === 'gradient') {
        const position = frame.total <= 1 ? 0 : index / (frame.total - 1);
        const offset = frame.phase === 0 ? position : (((position + frame.phase) % 1) + 1) % 1;
        color = gradientColor(frame.stops, offset);
      } else {
        const position = index / frame.total;
        const hue = (frame.reverse ? 1 - position : position) * 360 + frame.phase * 360;
        color = hsvToHex(hue, 1, 1);
      }

      pushSpan(spans, character, { ...style, color });
    }
  }

  return spans;
}

export function parseMiniMessage(input: string): TextSpan[] {
  const segments: Segment[] = [];
  const stack: Entry[] = [];
  let text = '';

  const flush = () => {
    if (text !== '') {
      segments.push({ text, ...foldStyle(stack) });
      text = '';
    }
  };

  let index = 0;
  while (index < input.length) {
    const character = input[index];
    if (character === '\\' && input[index + 1] === '<') {
      text += '<';
      index += 2;
      continue;
    }

    const tag = character === '<' ? TAG_RE.exec(input.slice(index)) : null;
    if (!tag) {
      text += character;
      index++;
      continue;
    }

    const [token, closing, negate, rawName, argument] = tag;
    const name = rawName.toLowerCase();
    if (closing) {
      const key = closingTagKey(name);
      if (key === null) {
        text += character;
        index++;
        continue;
      }

      flush();
      const position = stack.findLastIndex((entry) => entry.key === key);
      if (position >= 0) {
        stack.splice(position, 1);
      }
    } else if (name === 'reset') {
      flush();
      stack.length = 0;
    } else {
      const entry = openingTag(name, argument, negate === '!');
      if (!entry) {
        text += character;
        index++;
        continue;
      }

      flush();
      stack.push(entry);
    }

    index += token.length;
  }

  flush();
  return renderSegments(segments);
}

export function parseText(input: string, format: TextFormat): TextSpan[] {
  return format === 'minimessage' ? parseMiniMessage(input) : parseLegacy(input);
}

export function serializeText(spans: TextSpan[], format: TextFormat): string {
  const legacy = format === 'legacy';
  let output = '';
  let current = blank();

  for (const span of spans) {
    if (span.text === '') {
      continue;
    }

    const removeColor = current.color !== null && span.color === null;
    const removeFormat = FORMAT_KEYS.some((key) => current[key] && !span[key]);
    if (removeColor || removeFormat) {
      output += legacy ? '&r' : '<reset>';
      current = blank();
    }

    if (span.color !== null && span.color !== current.color) {
      if (legacy) {
        // Legacy color codes also clear the formatting flags.
        output += `&${HEX_TO_CODE[span.color] ?? span.color}`;
        current = blank();
      } else {
        output += `<${HEX_TO_NAME[span.color] ?? span.color}>`;
      }

      current.color = span.color;
    }

    for (const key of FORMAT_KEYS) {
      if (span[key] && !current[key]) {
        output += legacy ? `&${FORMAT_LEGACY_CODE[key]}` : `<${key}>`;
        current[key] = true;
      }
    }

    output += span.text;
  }

  return output;
}

export function toLegacy(spans: TextSpan[]): string {
  return serializeText(spans, 'legacy');
}

export function toMiniMessage(spans: TextSpan[]): string {
  return serializeText(spans, 'minimessage');
}

export function stripFormatting(input: string, format: TextFormat): string {
  return parseText(input, format)
    .map((s) => s.text)
    .join('');
}

function styleOf(partial?: Partial<TextSpan>): Style {
  return {
    color: null,
    bold: partial?.bold ?? false,
    italic: partial?.italic ?? false,
    underlined: partial?.underlined ?? false,
    strikethrough: partial?.strikethrough ?? false,
    obfuscated: partial?.obfuscated ?? false,
  };
}

function styleTags(style: Style): string {
  return FORMAT_KEYS.filter((key) => style[key])
    .map((key) => `<${key}>`)
    .join('');
}

function colorSpans(chars: string[], colors: string[], style: Style): TextSpan[] {
  const spans: TextSpan[] = [];
  let previous: string | null = null;
  chars.forEach((c, i) => {
    const color = /\s/.test(c) && previous !== null ? previous : colors[i];
    previous = color;
    pushSpan(spans, c, { ...style, color });
  });

  return spans;
}

export function gradient(text: string, stops: string[], format: TextFormat, style?: Partial<TextSpan>): string {
  const norm = stops.map((s) => normalizeHex(s)).filter((s): s is string => s !== null);
  const base = styleOf(style);
  const chars = Array.from(text);
  if (chars.length === 0) {
    return '';
  }

  if (norm.length === 0) {
    norm.push('#ffffff');
  }
  if (format === 'minimessage') {
    const open = styleTags(base);
    return `${open}<gradient:${norm.join(':')}>${text}</gradient>`;
  }

  const colors = chars.map((_, i) => gradientColor(norm, chars.length <= 1 ? 0 : i / (chars.length - 1)));

  return toLegacy(colorSpans(chars, colors, base));
}

export function rainbow(text: string, format: TextFormat, style?: Partial<TextSpan>): string {
  const base = styleOf(style);
  const chars = Array.from(text);
  if (chars.length === 0) {
    return '';
  }
  if (format === 'minimessage') {
    const open = styleTags(base);
    return `${open}<rainbow>${text}</rainbow>`;
  }

  const colors = chars.map((_, i) => hsvToHex((i / chars.length) * 360, 1, 1));

  return toLegacy(colorSpans(chars, colors, base));
}

export const DEFAULT_NAME_COLOR = '#ffffff';
export const DEFAULT_LORE_COLOR = '#aaaaaa';
