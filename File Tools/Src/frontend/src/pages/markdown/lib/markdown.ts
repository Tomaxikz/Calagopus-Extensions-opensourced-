export const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdown', 'mkd', 'mkdn']);

const TEXT_EXTENSIONS = new Set([
  'txt',
  'log',
  'yml',
  'yaml',
  'json',
  'json5',
  'toml',
  'properties',
  'cfg',
  'conf',
  'ini',
  'env',
  'sh',
  'bat',
  'js',
  'ts',
  'py',
  'java',
  'kt',
  'lua',
  'xml',
  'html',
  'css',
  'csv',
  'mcfunction',
  'lang',
]);

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif']);

export const extensionOf = (name: string) => {
  const index = name.lastIndexOf('.');
  return index > 0 ? name.slice(index + 1).toLowerCase() : '';
};

const LINK_ACTIONS: [Set<string>, string][] = [
  [MARKDOWN_EXTENSIONS, 'ft-md'],
  [new Set(['docx']), 'ft-word'],
  [new Set(['xlsx', 'xlsm', 'csv', 'tsv']), 'ft-sheet'],
  [new Set(['pdf']), 'ft-pdf'],
  [new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']), 'ft-image'],
  [new Set(['svg', 'ico', 'avif']), 'image'],
  [new Set(['mp3', 'wav', 'ogg', 'opus', 'flac', 'm4a', 'aac']), 'ft-audio'],
  [new Set(['mp4', 'webm', 'mkv', 'mov']), 'ft-video'],
];

export function linkAction(name: string) {
  if (!name) {
    return null;
  }

  const extension = extensionOf(name);
  for (const [extensions, action] of LINK_ACTIONS) {
    if (extensions.has(extension)) {
      return action;
    }
  }

  return TEXT_EXTENSIONS.has(extension) || !extension ? 'edit' : null;
}

export const imageMime = (name: string) => {
  const extension = extensionOf(name);
  if (extension === 'svg') {
    return 'image/svg+xml';
  }
  if (extension === 'jpg') {
    return 'image/jpeg';
  }
  if (extension === 'ico') {
    return 'image/x-icon';
  }

  return IMAGE_EXTENSIONS.has(extension) ? `image/${extension}` : '';
};

export function splitFrontMatter(source: string) {
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(source);
  if (!match) {
    return { frontMatter: null, body: source, offset: 0 };
  }

  return {
    frontMatter: match[1],
    body: source.slice(match[0].length),
    offset: match[0].split('\n').length - (match[0].endsWith('\n') ? 1 : 0),
  };
}

export function frontMatterPairs(text: string): [string, string][] | null {
  const pairs: [string, string][] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) {
      continue;
    }

    const match = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
    if (!match || !match[2].trim()) {
      return null;
    }

    pairs.push([match[1], match[2].trim().replace(/^(["'])(.*)\1$/, '$2')]);
  }

  return pairs.length ? pairs : null;
}

export function createSlugger() {
  const seen = new Map<string, number>();
  return (text: string) => {
    const base =
      text
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .replace(/\s/g, '-') || 'section';
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);

    return count ? `${base}-${count}` : base;
  };
}

export function splitHash(href: string) {
  const index = href.search(/[?#]/);
  if (index < 0) {
    return { path: href, hash: '' };
  }

  const hashIndex = href.indexOf('#');
  return { path: href.slice(0, index), hash: hashIndex >= 0 ? href.slice(hashIndex + 1) : '' };
}

export const hasScheme = (href: string) => /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//');

export function decodeLink(target: string) {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

export function resolvePath(directory: string, target: string) {
  const decoded = decodeLink(target);
  const parts = decoded.startsWith('/') ? [] : directory.split('/').filter(Boolean);
  for (const part of decoded.split('/')) {
    if (!part || part === '.') {
      continue;
    }

    if (part === '..') {
      parts.pop();
    } else {
      parts.push(part);
    }
  }

  const path = `/${parts.join('/')}`;
  return decoded.endsWith('/') && path !== '/' ? `${path}/` : path;
}

export function dirname(path: string) {
  const trimmed = path.endsWith('/') ? path.slice(0, -1) : path;
  const index = trimmed.lastIndexOf('/');
  return index <= 0 ? '/' : trimmed.slice(0, index);
}

export const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1);

export function textStats(source: string) {
  const prose = source
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]/gm, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
  const words = prose.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu)?.length ?? 0;
  return { words, minutes: Math.max(1, Math.round(words / 220)) };
}

export function toggleTask(source: string, line: number) {
  const lines = source.split('\n');
  const index = line - 1;
  if (index < 0 || index >= lines.length) {
    return source;
  }

  const next = lines[index].replace(
    /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/,
    (_, before, mark, after) => `${before}${mark === ' ' ? 'x' : ' '}${after}`,
  );
  if (next === lines[index]) {
    return source;
  }

  lines[index] = next;

  return lines.join('\n');
}

export interface TextChange {
  from: number;
  to: number;
  insert: string;
  selectStart: number;
  selectEnd: number;
}

export function wrapSelection(
  text: string,
  start: number,
  end: number,
  marker: string,
  placeholder: string,
): TextChange {
  const selected = text.slice(start, end);
  const size = marker.length;
  if (selected.length >= size * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
    const inner = selected.slice(size, -size);
    return { from: start, to: end, insert: inner, selectStart: start, selectEnd: start + inner.length };
  }
  if (text.slice(start - size, start) === marker && text.slice(end, end + size) === marker) {
    return { from: start - size, to: end + size, insert: selected, selectStart: start - size, selectEnd: end - size };
  }

  const inner = selected || placeholder;
  return {
    from: start,
    to: end,
    insert: `${marker}${inner}${marker}`,
    selectStart: start + size,
    selectEnd: start + size + inner.length,
  };
}

function lineSpan(text: string, start: number, end: number) {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  let stop = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const next = text.indexOf('\n', stop);
  stop = next < 0 ? text.length : next;

  return { from, to: Math.max(from, stop) };
}

const LIST_PREFIX = /^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+|>\s?)/;

export function prefixLines(
  text: string,
  start: number,
  end: number,
  prefix: (index: number) => string,
  matches: RegExp,
): TextChange {
  const { from, to } = lineSpan(text, start, end);
  const lines = text.slice(from, to).split('\n');
  const filled = lines.filter((line) => line.trim());
  const remove = filled.length > 0 && filled.every((line) => matches.test(line));
  let counter = 0;
  const changed = lines.map((line) => {
    if (remove) {
      return line.replace(matches, '$1');
    }
    if (!line.trim() && lines.length > 1) {
      return line;
    }

    const indent = /^\s*/.exec(line)?.[0] ?? '';
    return `${indent}${prefix(counter++)}${line.replace(LIST_PREFIX, '').trimStart()}`;
  });
  const insert = changed.join('\n');
  return { from, to, insert, selectStart: from + insert.length, selectEnd: from + insert.length };
}

const HEADING = /^(\s*)#{1,6}\s+/;

export function setHeading(text: string, start: number, end: number, level: number): TextChange {
  const { from, to } = lineSpan(text, start, end);
  const insert = text
    .slice(from, to)
    .split('\n')
    .map((line) => {
      const plain = line.replace(HEADING, '$1');
      return level && plain.trim() ? `${'#'.repeat(level)} ${plain.trimStart()}` : plain;
    })
    .join('\n');

  return { from, to, insert, selectStart: from + insert.length, selectEnd: from + insert.length };
}

export function insertBlock(text: string, start: number, end: number, block: string, selectInBlock?: [number, number]) {
  const { to } = lineSpan(text, start, end);
  const before = to > 0 && text.slice(0, to).trim() ? '\n\n' : '';
  const after = text.slice(to).startsWith('\n\n') ? '' : '\n';
  const insert = `${before}${block}${after}`;
  const blockStart = to + before.length;
  const [selectStart, selectEnd] = selectInBlock ?? [block.length, block.length];
  return { from: to, to, insert, selectStart: blockStart + selectStart, selectEnd: blockStart + selectEnd };
}

export function insertLink(text: string, start: number, end: number, placeholder: string): TextChange {
  const label = text.slice(start, end) || placeholder;
  const looksLikeUrl = /^https?:\/\/\S+$/.test(label);
  const insert = looksLikeUrl ? `[${placeholder}](${label})` : `[${label}](https://)`;
  const urlStart = start + insert.indexOf('](') + 2;
  return looksLikeUrl
    ? { from: start, to: end, insert, selectStart: start + 1, selectEnd: start + 1 + placeholder.length }
    : { from: start, to: end, insert, selectStart: urlStart, selectEnd: start + insert.length - 1 };
}

export function codeFence(text: string, start: number, end: number): TextChange {
  const selected = text.slice(start, end);
  if (!selected.includes('\n')) {
    return wrapSelection(text, start, end, '`', 'code');
  }

  const { from, to } = lineSpan(text, start, end);
  const body = text.slice(from, to);
  const fenced = /^```[^\n]*\n([\s\S]*)\n```$/.exec(body);
  const insert = fenced ? fenced[1] : `\`\`\`\n${body}\n\`\`\``;
  return { from, to, insert, selectStart: from, selectEnd: from + insert.length };
}
