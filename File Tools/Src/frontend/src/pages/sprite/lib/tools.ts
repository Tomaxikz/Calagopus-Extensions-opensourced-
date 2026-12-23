import {
  brushOffsets,
  ellipsePoints,
  fillMask,
  fillWith,
  linePoints,
  type Mask,
  type Point,
  pixelPerfect,
  rectPoints,
  type Symmetry,
  stamp,
  strokePoints,
} from './draw.ts';

export type SpriteTool =
  | 'pencil'
  | 'eraser'
  | 'fill'
  | 'line'
  | 'rect'
  | 'ellipse'
  | 'picker'
  | 'select'
  | 'wand'
  | 'move'
  | 'hand';

export const SPRITE_TOOL_GROUPS: SpriteTool[][] = [
  ['move', 'select', 'wand', 'hand'],
  ['pencil', 'eraser', 'fill', 'picker'],
  ['line', 'rect', 'ellipse'],
];

export const SPRITE_TOOL_KEYS: Record<SpriteTool, string> = {
  pencil: 'B',
  eraser: 'E',
  fill: 'G',
  line: 'L',
  rect: 'U',
  ellipse: 'O',
  picker: 'I',
  select: 'M',
  wand: 'W',
  move: 'V',
  hand: 'H',
};

export const KEY_TO_SPRITE_TOOL: Record<string, SpriteTool> = Object.fromEntries(
  Object.entries(SPRITE_TOOL_KEYS).map(([tool, key]) => [key.toLowerCase(), tool as SpriteTool]),
);

export const PAINT_TOOLS = new Set<SpriteTool>(['pencil', 'eraser', 'fill', 'line', 'rect', 'ellipse']);

export interface SpriteOptions {
  brushSize: number;
  roundBrush: boolean;
  pixelPerfect: boolean;
  filled: boolean;
  contiguous: boolean;
  symmetry: Symmetry;
}

export const DEFAULT_SPRITE_OPTIONS: SpriteOptions = {
  brushSize: 1,
  roundBrush: false,
  pixelPerfect: true,
  filled: false,
  contiguous: true,
  symmetry: { horizontal: false, vertical: false },
};

export function constrain(tool: SpriteTool, [x0, y0]: Point, [x1, y1]: Point): Point {
  const dx = x1 - x0;
  const dy = y1 - y0;
  if (tool === 'rect' || tool === 'ellipse') {
    const size = Math.max(Math.abs(dx), Math.abs(dy));
    return [x0 + Math.sign(dx || 1) * size, y0 + Math.sign(dy || 1) * size];
  }

  const angle = Math.atan2(dy, dx);
  const step = Math.PI / 4;
  const snapped = Math.round(angle / step) * step;
  const length = Math.max(Math.abs(dx), Math.abs(dy));
  return [x0 + Math.round(Math.cos(snapped)) * length, y0 + Math.round(Math.sin(snapped)) * length];
}

export interface StrokeInput {
  tool: SpriteTool;
  base: Uint32Array;
  width: number;
  height: number;
  positions: Point[];
  value: number;
  options: SpriteOptions;
  brushSize: number;
  mask: Mask | null;
  constrained: boolean;
}

export function applyStroke(input: StrokeInput): Uint32Array {
  const { tool, base, width, height, positions, options, mask } = input;
  const out = base.slice();
  if (!positions.length) {
    return out;
  }

  const value = tool === 'eraser' ? 0 : input.value;
  const first = positions[0];
  let last = positions[positions.length - 1];
  const offsets = brushOffsets(input.brushSize, options.roundBrush);

  switch (tool) {
    case 'pencil':
    case 'eraser': {
      let points = strokePoints(positions);
      if (options.pixelPerfect && input.brushSize === 1) {
        points = pixelPerfect(points);
      }
      stamp(out, width, height, points, offsets, value, mask, options.symmetry);
      break;
    }
    case 'line':
      if (input.constrained) {
        last = constrain(tool, first, last);
      }
      stamp(
        out,
        width,
        height,
        linePoints(first[0], first[1], last[0], last[1]),
        offsets,
        value,
        mask,
        options.symmetry,
      );
      break;
    case 'rect':
    case 'ellipse': {
      if (input.constrained) {
        last = constrain(tool, first, last);
      }
      const make = tool === 'rect' ? rectPoints : ellipsePoints;
      const points = make(first[0], first[1], last[0], last[1], options.filled);
      stamp(out, width, height, points, options.filled ? [[0, 0]] : offsets, value, mask, options.symmetry);
      break;
    }
    case 'fill': {
      const [x, y] = first;
      fillWith(out, fillMask(base, width, height, x, y, options.contiguous, mask), value);
      break;
    }
    default:
      break;
  }

  return out;
}
