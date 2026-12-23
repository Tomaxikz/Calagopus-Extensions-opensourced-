import type { BorderPatch, CellStyle, StylePatch } from '../api/api.ts';

export const NUMBER_FORMATS = [
  { key: 'general', code: 'General' },
  { key: 'number', code: '#,##0.00' },
  { key: 'integer', code: '#,##0' },
  { key: 'dollar', code: '"$"#,##0.00' },
  { key: 'euro', code: '#,##0.00 "€"' },
  { key: 'percent', code: '0.00%' },
  { key: 'date', code: 'yyyy-mm-dd' },
  { key: 'dateDayFirst', code: 'dd.mm.yyyy' },
  { key: 'dateTime', code: 'yyyy-mm-dd hh:mm' },
  { key: 'time', code: 'hh:mm:ss' },
  { key: 'text', code: '@' },
] as const;

export type BorderKind = 'all' | 'outside' | 'inside' | 'top' | 'bottom' | 'left' | 'right' | 'none';

export const BORDER_LINES = ['thin', 'medium', 'thick', 'dashed', 'dotted', 'double'] as const;

const DAY_MS = 86400000;
const EPOCH = Date.UTC(1899, 11, 30);
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function sections(code: string) {
  const out: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < code.length; i++) {
    const char = code[i];
    if (char === '"') {
      quoted = !quoted;
    }
    if (char === '\\' && !quoted && i + 1 < code.length) {
      current += char + code[++i];
      continue;
    }

    if (char === ';' && !quoted) {
      out.push(current);
      current = '';
    } else {
      current += char;
    }
  }

  out.push(current);

  return out;
}

const bare = (code: string) =>
  code
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[[^\]]*\]/g, '');

export function isDateCode(code: string) {
  if (!code || /^general$/i.test(code.trim())) {
    return false;
  }

  return /[ymdhs]/i.test(bare(sections(code)[0]).replace(/general/gi, ''));
}

export function general(value: number) {
  if (Number.isInteger(value) && Math.abs(value) < 1e11) {
    return String(value);
  }

  const abs = Math.abs(value);
  if (abs !== 0 && (abs < 1e-9 || abs >= 1e11)) {
    return value
      .toExponential(5)
      .replace(/\.?0+e/, 'e')
      .toUpperCase();
  }

  return String(Number.parseFloat(value.toPrecision(10)));
}

export const serialFromDate = (date: Date) => (date.getTime() - EPOCH) / DAY_MS;

export function serialFromIso(text: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?$/.exec(text.trim());
  if (!match) {
    return null;
  }

  const [, y, mo, d, h = '0', mi = '0', s = '0'] = match;
  return (Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) - EPOCH) / DAY_MS;
}

type DateToken = { kind: 'text'; text: string } | { kind: 'y' | 'm' | 'd' | 'h' | 's' | 'ampm'; size: number };

function formatDate(code: string, serial: number) {
  const date = new Date(EPOCH + Math.round(serial * DAY_MS));
  const tokens: DateToken[] = [];
  const lower = code.toLowerCase();
  let twelveHour = false;
  for (let i = 0; i < code.length;) {
    const char = lower[i];
    if (code[i] === '"') {
      const end = code.indexOf('"', i + 1);
      tokens.push({ kind: 'text', text: code.slice(i + 1, end < 0 ? undefined : end) });
      i = end < 0 ? code.length : end + 1;
    } else if (code[i] === '\\') {
      tokens.push({ kind: 'text', text: code[i + 1] ?? '' });
      i += 2;
    } else if (code[i] === '[') {
      const end = code.indexOf(']', i);
      const inner = lower.slice(i + 1, end < 0 ? undefined : end);
      if (/^h+$/.test(inner)) {
        tokens.push({ kind: 'h', size: inner.length });
      }
      i = end < 0 ? code.length : end + 1;
    } else if (lower.startsWith('am/pm', i)) {
      tokens.push({ kind: 'ampm', size: 2 });
      twelveHour = true;
      i += 5;
    } else if (lower.startsWith('a/p', i)) {
      tokens.push({ kind: 'ampm', size: 1 });
      twelveHour = true;
      i += 3;
    } else if ('ymdhs'.includes(char)) {
      let size = 1;
      while (lower[i + size] === char) size++;
      tokens.push({ kind: char as 'y' | 'm' | 'd' | 'h' | 's', size });
      i += size;
    } else if (char === '_' || char === '*') {
      tokens.push({ kind: 'text', text: char === '_' ? ' ' : '' });
      i += 2;
    } else if (char === '.' && lower[i + 1] === '0') {
      let size = 0;
      while (lower[i + 1 + size] === '0') size++;
      const fraction = (date.getUTCMilliseconds() / 1000).toFixed(size).slice(1);
      tokens.push({ kind: 'text', text: fraction });
      i += 1 + size;
    } else {
      tokens.push({ kind: 'text', text: code[i] });
      i++;
    }
  }

  const pad = (value: number, size: number) => String(value).padStart(size, '0');
  let out = '';
  tokens.forEach((token, index) => {
    if (token.kind === 'text') {
      out += token.text;
      return;
    }

    const before = tokens.slice(0, index).findLast((item) => item.kind !== 'text');
    const after = tokens.slice(index + 1).find((item) => item.kind !== 'text');
    switch (token.kind) {
      case 'y':
        out += token.size <= 2 ? pad(date.getUTCFullYear() % 100, 2) : String(date.getUTCFullYear());
        break;
      case 'm': {
        const minutes = token.size <= 2 && (before?.kind === 'h' || after?.kind === 's');
        if (minutes) {
          out += pad(date.getUTCMinutes(), token.size);
        } else if (token.size >= 4) {
          out += MONTHS[date.getUTCMonth()];
        } else if (token.size === 3) {
          out += MONTHS[date.getUTCMonth()].slice(0, 3);
        } else {
          out += pad(date.getUTCMonth() + 1, token.size);
        }
        break;
      }
      case 'd':
        if (token.size >= 4) {
          out += WEEKDAYS[date.getUTCDay()];
        } else if (token.size === 3) {
          out += WEEKDAYS[date.getUTCDay()].slice(0, 3);
        } else {
          out += pad(date.getUTCDate(), token.size);
        }
        break;
      case 'h': {
        let hours = date.getUTCHours();
        if (twelveHour) {
          hours = hours % 12 || 12;
        }
        out += pad(hours, Math.min(token.size, 2));
        break;
      }
      case 's':
        out += pad(date.getUTCSeconds(), token.size);
        break;
      case 'ampm': {
        const pm = date.getUTCHours() >= 12;
        out += token.size === 2 ? (pm ? 'PM' : 'AM') : pm ? 'P' : 'A';
        break;
      }
    }
  });

  return out;
}

function formatPlain(code: string, value: number, signed: boolean) {
  let prefix = '';
  let suffix = '';
  let pattern = '';
  let percent = 0;
  for (let i = 0; i < code.length; i++) {
    const char = code[i];
    const target = pattern ? 'suffix' : 'prefix';
    const add = (text: string) => {
      if (target === 'prefix') {
        prefix += text;
      } else {
        suffix += text;
      }
    };
    if (char === '"') {
      const end = code.indexOf('"', i + 1);
      add(code.slice(i + 1, end < 0 ? undefined : end));
      i = end < 0 ? code.length : end;
    } else if (char === '\\') {
      add(code[++i] ?? '');
    } else if (char === '[') {
      const end = code.indexOf(']', i);
      const inner = code.slice(i + 1, end < 0 ? undefined : end);
      if (inner.startsWith('$')) {
        add(inner.slice(1).split('-')[0]);
      }
      i = end < 0 ? code.length : end;
    } else if (char === '_') {
      add(' ');
      i++;
    } else if (char === '*') {
      i++;
    } else if ('0#?,.'.includes(char) && (pattern || char !== ',' || /[0#?]/.test(code[i + 1] ?? ''))) {
      if (suffix && pattern) {
        suffix += char;
      } else {
        pattern += char;
      }
    } else if (char === '%') {
      percent++;
      add('%');
    } else {
      add(char);
    }
  }

  const number = Math.abs(value) * 100 ** percent;
  const [integerPattern, fractionPattern = ''] = pattern.split('.');
  const decimals = (fractionPattern.match(/[0#?]/g) ?? []).length;
  const thousands = integerPattern.includes(',');
  const minimum = (integerPattern.match(/0/g) ?? []).length;
  let [integer, fraction = ''] = number.toFixed(decimals).split('.');
  const required = (fractionPattern.match(/0/g) ?? []).length;
  while (fraction.length > required && fraction.endsWith('0')) fraction = fraction.slice(0, -1);
  if (integer === '0' && minimum === 0) {
    integer = '';
  }
  integer = integer.padStart(minimum, '0');
  if (thousands) {
    integer = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  const digits = pattern
    ? integer + (fraction || (decimals && fractionPattern.includes('0')) ? `.${fraction}` : '')
    : '';
  const sign = signed && value < 0 && Number(number.toFixed(decimals)) !== 0 ? '-' : '';
  return sign + prefix + digits + suffix;
}

export function formatNumber(code: string, value: number) {
  const parts = sections(code);
  let section = parts[0];
  let signed = true;
  if (value < 0 && parts.length > 1 && parts[1] !== '') {
    section = parts[1];
    signed = false;
  } else if (value === 0 && parts.length > 2 && parts[2] !== '') {
    section = parts[2];
  }

  const trimmed = section.trim();
  if (!trimmed || /^general$/i.test(trimmed) || trimmed === '@') {
    return general(value);
  }
  if (isDateCode(section)) {
    return formatDate(section, value);
  }

  return formatPlain(section, value, signed);
}

export function shiftDecimals(code: string | undefined, delta: number, sample?: number) {
  if (!code || /^general$/i.test(code.trim())) {
    const shown = sample === undefined ? 0 : (general(sample).split('.')[1]?.length ?? 0);
    const next = Math.max(0, shown + delta);
    return next ? `0.${'0'.repeat(next)}` : '0';
  }
  if (code.trim() === '@' || isDateCode(code)) {
    return code;
  }

  return sections(code)
    .map((section) => {
      let quoted = false;
      for (let i = 0; i < section.length; i++) {
        const char = section[i];
        if (char === '"') {
          quoted = !quoted;
        }
        if (quoted) {
          continue;
        }
        if (char === '\\') {
          i++;
          continue;
        }
        if (char !== '0' && char !== '#' && char !== '?') {
          continue;
        }

        let end = i;
        while (end < section.length && /[0#?,]/.test(section[end])) end++;
        let stop = end;
        let decimals = 0;
        if (section[end] === '.') {
          stop = end + 1;
          while (/[0#?]/.test(section[stop] ?? '')) {
            stop++;
            decimals++;
          }
        }

        const next = Math.max(0, Math.min(15, decimals + delta));
        return section.slice(0, end) + (next ? `.${'0'.repeat(next)}` : '') + section.slice(stop);
      }

      return section;
    })
    .join(';');
}

export function parseTyped(text: string) {
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith('=')) {
    return null;
  }

  const iso = serialFromIso(trimmed);
  if (iso !== null) {
    return { value: iso, date: true };
  }

  const percent = trimmed.endsWith('%');
  const body = (percent ? trimmed.slice(0, -1) : trimmed).trim();
  if (!/^[+-]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?([eE][+-]?\d+)?$|^[+-]?\.\d+$/.test(body)) {
    return null;
  }

  const value = Number(body.replace(/,/g, ''));
  if (!Number.isFinite(value)) {
    return null;
  }

  return { value: percent ? value / 100 : value, date: false };
}

const sameColor = (a: string | undefined, b: string | undefined) => (a || '').toLowerCase() === (b || '').toLowerCase();

function sameBorder(patch: BorderPatch, original: CellStyle['border_top']): boolean {
  if (patch.style === 'none') {
    return !original;
  }
  if (!original) {
    return false;
  }

  return original.style === patch.style && sameColor(patch.color, original.color);
}

export function mergePatch(before: StylePatch | undefined, patch: StylePatch): StylePatch {
  if (patch.clear) {
    return { ...patch };
  }

  return { ...before, ...patch };
}

export function prunePatch(patch: StylePatch, original: CellStyle | undefined): StylePatch | undefined {
  if (patch.clear) {
    return patch;
  }

  const out: StylePatch = {};
  for (const key of ['bold', 'italic', 'underline', 'strike', 'wrap'] as const) {
    if (patch[key] !== undefined && patch[key] !== (original?.[key] ?? false)) {
      out[key] = patch[key];
    }
  }

  for (const key of ['color', 'fill'] as const) {
    if (patch[key] !== undefined && !sameColor(patch[key], original?.[key])) {
      out[key] = patch[key];
    }
  }

  for (const key of ['align', 'valign'] as const) {
    if (patch[key] !== undefined && (patch[key] || undefined) !== (original?.[key] || undefined)) {
      out[key] = patch[key];
    }
  }
  if (patch.size !== undefined && patch.size !== original?.size) {
    out.size = patch.size;
  }
  if (patch.font !== undefined && patch.font !== original?.font) {
    out.font = patch.font;
  }
  if (patch.num_format !== undefined) {
    const next = /^general$/i.test(patch.num_format) ? undefined : patch.num_format;
    if (next !== original?.num_format) {
      out.num_format = patch.num_format;
    }
  }

  for (const key of ['border_top', 'border_right', 'border_bottom', 'border_left'] as const) {
    const side = patch[key];
    if (side && !sameBorder(side, original?.[key])) {
      out[key] = side;
    }
  }

  return Object.keys(out).length ? out : undefined;
}

export function withPatch(base: CellStyle | undefined, patch: StylePatch): CellStyle {
  const next: CellStyle = { ...base };
  for (const key of ['bold', 'italic', 'underline', 'strike', 'wrap'] as const) {
    if (patch[key] !== undefined) {
      next[key] = patch[key];
    }
  }

  for (const key of ['color', 'fill', 'align', 'valign'] as const) {
    if (patch[key] !== undefined) {
      next[key] = patch[key] || undefined;
    }
  }
  if (patch.size !== undefined) {
    next.size = patch.size;
  }
  if (patch.font !== undefined) {
    next.font = patch.font;
  }
  if (patch.num_format !== undefined) {
    next.num_format = /^general$/i.test(patch.num_format) ? undefined : patch.num_format;
  }

  for (const key of ['border_top', 'border_right', 'border_bottom', 'border_left'] as const) {
    const side = patch[key];
    if (side) {
      next[key] = side.style === 'none' ? undefined : { style: side.style, color: side.color };
    }
  }

  return next;
}

export function borderPatch(
  kind: BorderKind,
  range: { r1: number; c1: number; r2: number; c2: number },
  r: number,
  c: number,
  line: BorderPatch,
): StylePatch | null {
  const none: BorderPatch = { style: 'none' };
  const patch: StylePatch = {};
  switch (kind) {
    case 'all':
      return { border_top: line, border_right: line, border_bottom: line, border_left: line };
    case 'none':
      return { border_top: none, border_right: none, border_bottom: none, border_left: none };
    case 'outside':
      if (r === range.r1) {
        patch.border_top = line;
      }
      if (r === range.r2) {
        patch.border_bottom = line;
      }
      if (c === range.c1) {
        patch.border_left = line;
      }
      if (c === range.c2) {
        patch.border_right = line;
      }
      break;
    case 'inside':
      if (r > range.r1) {
        patch.border_top = line;
      }
      if (r < range.r2) {
        patch.border_bottom = line;
      }
      if (c > range.c1) {
        patch.border_left = line;
      }
      if (c < range.c2) {
        patch.border_right = line;
      }
      break;
    case 'top':
      if (r === range.r1) {
        patch.border_top = line;
      }
      break;
    case 'bottom':
      if (r === range.r2) {
        patch.border_bottom = line;
      }
      break;
    case 'left':
      if (c === range.c1) {
        patch.border_left = line;
      }
      break;
    case 'right':
      if (c === range.c2) {
        patch.border_right = line;
      }
      break;
  }

  return Object.keys(patch).length ? patch : null;
}
