import type { CSSProperties } from 'react';
import type { Segment, WordRun, WordStyle } from '../api/api.ts';

export interface Look {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color?: string;
  highlight?: string;
  size: number;
  font?: string;
}

export type LookPatch = Partial<Look>;

const FLAGS = ['bold', 'italic', 'underline', 'strike'] as const;
const VALUES = ['color', 'highlight', 'font'] as const;

const dataKey = (key: keyof Look) => `look${key[0].toUpperCase()}${key.slice(1)}`;

export const FONT_FALLBACK = 'Calibri, Carlito, "Liberation Sans", Arial, sans-serif';

const ZERO_WIDTH = /\u200b/g;

export function runStyle(run: WordRun): CSSProperties {
  const style: CSSProperties = { fontSize: `${run.vert ? run.size * 0.7 : run.size}pt` };
  if (run.bold) {
    style.fontWeight = 700;
  }
  if (run.italic) {
    style.fontStyle = 'italic';
  }
  const decorations = [run.underline && 'underline', run.strike && 'line-through'].filter(Boolean);
  if (decorations.length) {
    style.textDecoration = decorations.join(' ');
  }
  if (run.color) {
    style.color = run.color;
  }
  if (run.highlight) {
    style.backgroundColor = run.highlight;
  }
  if (run.font) {
    style.fontFamily = `"${run.font}", ${FONT_FALLBACK}`;
  }
  if (run.vert) {
    style.verticalAlign = run.vert === 'super' ? 'super' : 'sub';
  }
  if (run.caps) {
    style.textTransform = 'uppercase';
  }

  return style;
}

export const lookOfRun = (run: WordRun | undefined, paragraphSize: number): Look => ({
  bold: !!run?.bold,
  italic: !!run?.italic,
  underline: !!run?.underline,
  strike: !!run?.strike,
  color: run?.color,
  highlight: run?.highlight,
  size: run?.size ?? paragraphSize,
  font: run?.font,
});

const sameText = (a: string | undefined, b: string | undefined) => (a || '').toLowerCase() === (b || '').toLowerCase();

function toHex(color: string) {
  const value = color.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(value)) {
    return value;
  }
  if (/^#[0-9a-f]{3}$/.test(value)) {
    return value.replace(/[0-9a-f]/g, '$&$&');
  }

  const match = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+%?))?\s*\)$/.exec(value);
  if (!match) {
    return null;
  }
  if (match[4] !== undefined && Number.parseFloat(match[4]) === 0) {
    return null;
  }

  return `#${match
    .slice(1, 4)
    .map((part) => Number(part).toString(16).padStart(2, '0'))
    .join('')}`;
}

const KEYWORD_SIZES: Record<string, number> = {
  'xx-small': 7,
  'x-small': 7.5,
  small: 10,
  medium: 12,
  large: 13.5,
  'x-large': 18,
  'xx-large': 24,
  'xxx-large': 36,
};

function toPoints(size: string) {
  const value = size.trim().toLowerCase();
  if (value in KEYWORD_SIZES) {
    return KEYWORD_SIZES[value];
  }

  const match = /^([\d.]+)(pt|px)$/.exec(value);
  if (!match) {
    return null;
  }

  const number = Number.parseFloat(match[1]);
  return match[2] === 'pt' ? number : Math.round(number * 0.75 * 2) / 2;
}

function readElement(element: HTMLElement, look: Look) {
  const tag = element.tagName;
  if (tag === 'B' || tag === 'STRONG') {
    look.bold = true;
  }
  if (tag === 'I' || tag === 'EM') {
    look.italic = true;
  }
  if (tag === 'U') {
    look.underline = true;
  }
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') {
    look.strike = true;
  }
  if (tag === 'FONT') {
    const color = element.getAttribute('color');
    const face = element.getAttribute('face');
    if (color) {
      look.color = toHex(color) ?? look.color;
    }
    if (face) {
      look.font = face
        .split(',')[0]
        .trim()
        .replace(/^["']|["']$/g, '');
    }
  }

  const style = element.style;
  if (style.fontWeight) {
    look.bold = style.fontWeight === 'bold' || style.fontWeight === 'bolder' || Number(style.fontWeight) >= 600;
  }
  if (style.fontStyle) {
    look.italic = style.fontStyle === 'italic' || style.fontStyle === 'oblique';
  }
  const decoration = style.textDecorationLine || style.textDecoration;
  if (decoration.includes('underline')) {
    look.underline = true;
  }
  if (decoration.includes('line-through')) {
    look.strike = true;
  }
  if (style.color) {
    look.color = toHex(style.color) ?? look.color;
  }
  if (style.backgroundColor) {
    const highlight = toHex(style.backgroundColor);
    if (highlight) {
      look.highlight = highlight;
    }
  }
  if (style.fontSize) {
    look.size = toPoints(style.fontSize) ?? look.size;
  }
  if (style.fontFamily) {
    look.font = style.fontFamily
      .split(',')[0]
      .trim()
      .replace(/^["']|["']$/g, '');
  }
}

function readOverrides(run: HTMLElement, look: Look) {
  for (const key of FLAGS) {
    const value = run.dataset[dataKey(key)];
    if (value !== undefined) {
      look[key] = value === '1';
    }
  }

  for (const key of VALUES) {
    const value = run.dataset[dataKey(key)];
    if (value !== undefined) {
      look[key] = value || undefined;
    }
  }

  const size = run.dataset[dataKey('size')];
  if (size !== undefined) {
    look.size = Number(size);
  }
}

export interface DocumentIndex {
  runs: Map<number, WordRun>;
  paragraphSize: (paragraph: HTMLElement) => number;
  previewStyle: (paragraph: HTMLElement) => WordStyle | undefined;
}

export const paragraphOf = (node: Node | null) =>
  (node instanceof HTMLElement ? node : node?.parentElement)?.closest<HTMLElement>('[data-paragraph]') ?? null;

function runOf(node: Node, paragraph: HTMLElement) {
  const run = (node instanceof HTMLElement ? node : node.parentElement)?.closest<HTMLElement>('[data-run]');
  return run && paragraph.contains(run) && run !== paragraph ? run : null;
}

function fallbackRun(node: Node, paragraph: HTMLElement, index: DocumentIndex) {
  const runs = Array.from(paragraph.querySelectorAll<HTMLElement>('[data-run]')).filter((run) => run.dataset.run);
  let found = runs[0];
  for (const run of runs) {
    if (run.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) {
      found = run;
    } else {
      break;
    }
  }

  return found ? index.runs.get(Number(found.dataset.run)) : undefined;
}

function applyPreview(look: Look, style: WordStyle | undefined) {
  if (!style) {
    return;
  }

  look.size = style.size;
  look.bold = !!style.bold;
  look.italic = !!style.italic;
  look.color = style.color;
  look.font = style.font;
}

export function lookAt(node: Node, paragraph: HTMLElement, index: DocumentIndex, withPreview: boolean) {
  const run = runOf(node, paragraph);
  const base = run?.dataset.run ? index.runs.get(Number(run.dataset.run)) : fallbackRun(node, paragraph, index);
  const model = lookOfRun(base, index.paragraphSize(paragraph));
  const look = { ...model };
  if (withPreview) {
    applyPreview(look, index.previewStyle(paragraph));
  }
  if (run) {
    readOverrides(run, look);
  }
  const chain: HTMLElement[] = [];
  for (
    let element = node instanceof HTMLElement ? node : node.parentElement;
    element && element !== run && element !== paragraph;
    element = element.parentElement
  ) {
    if (element !== node) {
      chain.push(element);
    }
  }

  for (const element of chain.reverse()) readElement(element, look);

  return { run, base, model, look };
}

export function paintRun(run: HTMLElement, paragraph: HTMLElement, index: DocumentIndex) {
  const base = run.dataset.run ? index.runs.get(Number(run.dataset.run)) : undefined;
  const look = lookOfRun(base, index.paragraphSize(paragraph));
  applyPreview(look, index.previewStyle(paragraph));
  readOverrides(run, look);
  run.removeAttribute('style');
  Object.assign(run.style, runStyle({ ...base, ...look, id: base?.id ?? 0 }));
}

function setOverrides(run: HTMLElement, look: Look, model: Look) {
  for (const key of FLAGS) {
    if (look[key] !== model[key]) {
      run.dataset[dataKey(key)] = look[key] ? '1' : '0';
    } else {
      delete run.dataset[dataKey(key)];
    }
  }

  for (const key of VALUES) {
    if (!sameText(look[key], model[key])) {
      run.dataset[dataKey(key)] = look[key] ?? '';
    } else {
      delete run.dataset[dataKey(key)];
    }
  }
  if (Math.abs(look.size - model.size) > 0.01) {
    run.dataset[dataKey('size')] = String(look.size);
  } else {
    delete run.dataset[dataKey('size')];
  }
}

const hasContent = (fragment: DocumentFragment) => !!fragment.textContent || !!fragment.querySelector('br,img');

function isolate(container: HTMLElement, node: Node) {
  const parent = container.parentNode;
  if (!parent) {
    return;
  }

  const before = document.createRange();
  before.setStart(container, 0);
  before.setEndBefore(node);
  if (!before.collapsed) {
    const fragment = before.extractContents();
    if (hasContent(fragment)) {
      const copy = container.cloneNode(false) as HTMLElement;
      copy.append(fragment);
      parent.insertBefore(copy, container);
    }
  }

  const after = document.createRange();
  after.setStartAfter(node);
  after.setEnd(container, container.childNodes.length);
  if (!after.collapsed) {
    const fragment = after.extractContents();
    if (hasContent(fragment)) {
      const copy = container.cloneNode(false) as HTMLElement;
      copy.append(fragment);
      parent.insertBefore(copy, container.nextSibling);
    }
  }
}

export function restyle(text: Text, patch: LookPatch, index: DocumentIndex) {
  const paragraph = paragraphOf(text);
  if (!paragraph) {
    return;
  }

  const { run: existing, base, model, look } = lookAt(text, paragraph, index, false);
  let run = existing;
  if (!run) {
    let top: Node = text;
    while (top.parentNode && top.parentNode !== paragraph) top = top.parentNode;
    run = document.createElement('span');
    run.dataset.editable = '1';
    run.dataset.run = base ? String(base.id) : '';
    if (top instanceof HTMLElement) {
      isolate(top, text);
    }
    paragraph.insertBefore(run, top);
    run.append(text);
    if (top !== text) {
      top.parentNode?.removeChild(top);
    }
  } else {
    isolate(run, text);
    run.replaceChildren(text);
  }

  setOverrides(run, { ...look, ...patch }, model);
  paintRun(run, paragraph, index);
}

export function splitAtEdges(range: Range) {
  let { startContainer, startOffset, endContainer, endOffset } = range;
  if (endContainer instanceof Text && endOffset > 0 && endOffset < endContainer.length) {
    endContainer.splitText(endOffset);
  }
  if (startContainer instanceof Text && startOffset > 0 && startOffset < startContainer.length) {
    const tail = startContainer.splitText(startOffset);
    if (endContainer === startContainer) {
      endContainer = tail;
      endOffset -= startOffset;
    }

    startContainer = tail;
    startOffset = 0;
  }

  range.setStart(startContainer, startOffset);
  range.setEnd(endContainer, endOffset);
}

export function styleableText(range: Range, root: HTMLElement, styleable: (paragraph: HTMLElement) => boolean) {
  const out: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!node.length || !range.intersectsNode(node)) {
      continue;
    }
    if (node === range.endContainer && range.endOffset === 0) {
      continue;
    }
    if (node === range.startContainer && range.startOffset >= node.length) {
      continue;
    }

    const paragraph = paragraphOf(node);
    if (!paragraph || !styleable(paragraph)) {
      continue;
    }

    const parent = node.parentElement;
    if (parent?.closest('.ft-word-marker, [data-editable="0"]')) {
      continue;
    }

    out.push(node);
  }

  return out;
}

export function expandToWord(range: Range) {
  const node = range.startContainer;
  if (!(node instanceof Text)) {
    return false;
  }

  const text = node.data;
  const word = /[\p{L}\p{N}_'’-]/u;
  let start = range.startOffset;
  let end = range.startOffset;
  while (start > 0 && word.test(text[start - 1])) start--;
  while (end < text.length && word.test(text[end])) end++;
  if (start === end || start === range.startOffset || end === range.startOffset) {
    return false;
  }

  range.setStart(node, start);
  range.setEnd(node, end);

  return true;
}

const plainOverrides = (segment: Segment) =>
  segment.bold === undefined &&
  segment.italic === undefined &&
  segment.underline === undefined &&
  segment.strike === undefined &&
  segment.color === undefined &&
  segment.highlight === undefined &&
  segment.size === undefined &&
  segment.font === undefined;

export function segmentsOf(paragraph: HTMLElement, index: DocumentIndex) {
  const pieces: { node: Node; text: string }[] = [];
  const walk = (parent: Node) => {
    for (const child of Array.from(parent.childNodes)) {
      if (child instanceof Text) {
        pieces.push({ node: child, text: child.data.replace(ZERO_WIDTH, '') });
      } else if (child.nodeName === 'BR') {
        pieces.push({ node: child, text: '\n' });
      } else if (child instanceof HTMLElement) {
        if (child.classList.contains('ft-word-marker') || child.tagName === 'IMG') {
          continue;
        }

        walk(child);
      }
    }
  };
  walk(paragraph);
  if (pieces.at(-1)?.node.nodeName === 'BR') {
    pieces.pop();
  }

  const segments: Segment[] = [];
  let lastKey = '';
  for (const piece of pieces) {
    if (!piece.text) {
      continue;
    }

    const { base, model, look } = lookAt(piece.node, paragraph, index, false);
    const segment: Segment = { base: base?.id, text: piece.text };
    for (const key of FLAGS) {
      if (look[key] !== model[key]) {
        segment[key] = look[key];
      }
    }

    for (const key of ['color', 'highlight'] as const) {
      if (!sameText(look[key], model[key])) {
        segment[key] = look[key] ?? '';
      }
    }
    if (look.font && !sameText(look.font, model.font)) {
      segment.font = look.font;
    }
    if (Math.abs(look.size - model.size) > 0.01) {
      segment.size = look.size;
    }
    const { text, ...rest } = segment;
    const key = JSON.stringify(rest);
    const last = segments.at(-1);
    if (last && key === lastKey) {
      last.text += text;
    } else {
      segments.push(segment);
      lastKey = key;
    }
  }

  return { segments, plain: segments.every((segment) => segment.base !== undefined && plainOverrides(segment)) };
}

export interface SavedSelection {
  start: HTMLElement;
  startOffset: number;
  end: HTMLElement;
  endOffset: number;
}

function textOffset(root: HTMLElement, node: Node, offset: number) {
  const range = document.createRange();
  range.setStart(root, 0);
  range.setEnd(node, offset);

  return range.toString().length;
}

function pointAt(root: HTMLElement, target: number): [Node, number] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = target;
  let last: Text | null = null;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (remaining <= node.length) {
      return [node, remaining];
    }

    remaining -= node.length;
    last = node;
  }

  return last ? [last, last.length] : [root, root.childNodes.length];
}

export function saveSelection(range: Range): SavedSelection | null {
  const start = paragraphOf(range.startContainer);
  const end = paragraphOf(range.endContainer);
  if (!start || !end) {
    return null;
  }

  return {
    start,
    startOffset: textOffset(start, range.startContainer, range.startOffset),
    end,
    endOffset: textOffset(end, range.endContainer, range.endOffset),
  };
}

export function restoreSelection(saved: SavedSelection) {
  const range = document.createRange();
  const [startNode, startOffset] = pointAt(saved.start, saved.startOffset);
  const [endNode, endOffset] = pointAt(saved.end, saved.endOffset);
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);

  return range;
}

export interface ParagraphSnapshot {
  paragraph: HTMLElement;
  html: string;
  attributes: [string, string][];
}

export const snapshot = (paragraph: HTMLElement): ParagraphSnapshot => ({
  paragraph,
  html: paragraph.innerHTML,
  attributes: Array.from(paragraph.attributes).map((attribute) => [attribute.name, attribute.value]),
});

export function restore(entry: ParagraphSnapshot) {
  const { paragraph } = entry;
  for (const attribute of Array.from(paragraph.attributes)) {
    if (!entry.attributes.some(([name]) => name === attribute.name)) {
      paragraph.removeAttribute(attribute.name);
    }
  }

  for (const [name, value] of entry.attributes) paragraph.setAttribute(name, value);
  paragraph.innerHTML = entry.html;
}
