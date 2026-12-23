import type { NbtTag } from './nbt.ts';

export const formatFloat = (value: number) => {
  if (!Number.isFinite(value)) {
    return String(value);
  }

  for (let digits = 1; digits <= 9; digits++) {
    const rounded = Number(value.toPrecision(digits));
    if (Math.fround(rounded) === value) {
      return String(rounded);
    }
  }

  return String(value);
};

export const formatValue = (tag: NbtTag): string => {
  switch (tag.type) {
    case 'float':
      return formatFloat(tag.value);
    case 'long':
      return tag.value.toString();
    case 'byte':
    case 'short':
    case 'int':
    case 'double':
      return String(tag.value);
    case 'string':
      return tag.value;
    default:
      return '';
  }
};

const BARE_KEY = /^[A-Za-z0-9._+-]+$/;

export const quoteString = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

export const snbtKey = (name: string) => (BARE_KEY.test(name) ? name : quoteString(name));

const SUFFIX: Partial<Record<NbtTag['type'], string>> = { byte: 'b', short: 's', long: 'L', float: 'f', double: 'd' };

export const toSnbt = (tag: NbtTag, step = '', indent = ''): string => {
  const inner = indent + step;
  const open = step ? `\n${inner}` : '';
  const close = step ? `\n${indent}` : '';
  const comma = step ? `,\n${inner}` : ',';
  switch (tag.type) {
    case 'string':
      return quoteString(tag.value);
    case 'byteArray':
      return `[B;${Array.from(tag.value, (value) => `${value}b`).join(',')}]`;
    case 'intArray':
      return `[I;${Array.from(tag.value).join(',')}]`;
    case 'longArray':
      return `[L;${Array.from(tag.value, (value) => `${value}L`).join(',')}]`;
    case 'list':
      if (!tag.value.length) {
        return '[]';
      }

      return `[${open}${tag.value.map((item) => toSnbt(item, step, inner)).join(comma)}${close}]`;
    case 'compound':
      if (!tag.value.length) {
        return '{}';
      }

      return `{${open}${tag.value
        .map((entry) => `${snbtKey(entry.name)}:${step ? ' ' : ''}${toSnbt(entry.tag, step, inner)}`)
        .join(comma)}${close}}`;
    default:
      return `${formatValue(tag)}${SUFFIX[tag.type] ?? ''}`;
  }
};
