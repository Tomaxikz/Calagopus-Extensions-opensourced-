import type { IniField } from '../types/configEditor.ts';

export const matchesIni = (path: string) => /\.ini$/i.test(path);

// A comment marker inside a quoted value (or a URL fragment) belongs to the value.
function commentStart(line: string, from: number): number {
  let quote = '';
  for (let i = from; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\') {
      i++;
      continue;
    }

    if (quote) {
      if (ch === quote) {
        quote = '';
      }
      continue;
    }

    const previous = line[i - 1];
    const followsWhitespace = previous === ' ' || previous === '\t';
    if ((ch === '"' || ch === "'") && (i === from || followsWhitespace)) {
      quote = ch;
    } else if ((ch === ';' || ch === '#') && followsWhitespace) {
      return i;
    }
  }

  return line.length;
}

export function iniFields(content: string, stopAfter = Infinity): IniField[] {
  const fields: IniField[] = [];
  let section = '';
  let lineNumber = 0;
  for (const match of content.matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)) {
    lineNumber++;
    const line = match[0].replace(/[\r\n]+$/, '');
    const trimmed = line.trimStart();

    if (trimmed.startsWith('[')) {
      const header = /^\[([^\]]+)\]\s*(?:[;#].*)?$/.exec(trimmed);
      if (header) {
        section = header[1].trim();
      }
      continue;
    }

    if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('#')) {
      continue;
    }

    const delimiter = line.search(/[=:]/);
    if (delimiter < 0) {
      continue;
    }

    const key = line.slice(0, delimiter).trim();
    if (!key) {
      continue;
    }

    const from = delimiter + 1;
    const comment = commentStart(line, from);
    const rawValue = line.slice(from, comment);
    const trimmedStart = rawValue.trimStart();

    // Keep the separator before an inline comment, even for an empty value.
    const onlyComment = comment < line.length && trimmedStart === '';
    const leading = onlyComment ? 0 : rawValue.length - trimmedStart.length;
    const start = from + leading;
    const end = Math.max(start, from + rawValue.trimEnd().length);

    fields.push({
      id: String(lineNumber),
      path: section ? [section, key] : [key],
      label: key,
      kind: 'text',
      value: line.slice(start, end),
      line: lineNumber,
      start: match.index + start,
      end: match.index + end,
    });

    if (fields.length >= stopAfter) {
      break;
    }
  }

  return fields;
}
