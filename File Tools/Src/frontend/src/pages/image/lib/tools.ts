export type ToolId =
  | 'select'
  | 'hand'
  | 'crop'
  | 'straighten'
  | 'brush'
  | 'eraser'
  | 'text'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'redact'
  | 'eyedropper';

export interface ToolOptions {
  color: string;
  brushSize: number;
  eraserSize: number;
  strokeWidth: number;
  opacity: number;
  fill: boolean;
  fontSize: number;
  bold: boolean;
  eraseTarget: 'pixels' | 'strokes';
  cornerRadius: number;
  dashed: boolean;
  redactMode: 'blur' | 'pixelate';
  redactAmount: number;
}

export const DEFAULT_OPTIONS: ToolOptions = {
  color: '#ff3b30',
  brushSize: 12,
  eraserSize: 24,
  strokeWidth: 4,
  opacity: 100,
  fill: false,
  fontSize: 36,
  bold: false,
  eraseTarget: 'pixels',
  cornerRadius: 0,
  dashed: false,
  redactMode: 'pixelate',
  redactAmount: 12,
};

export const TOOL_GROUPS: ToolId[][] = [
  ['select', 'hand'],
  ['crop', 'straighten'],
  ['brush', 'eraser', 'text'],
  ['rect', 'ellipse', 'line', 'arrow'],
  ['redact', 'eyedropper'],
];

export const TOOL_ORDER: ToolId[] = TOOL_GROUPS.flat();

export const SHAPE_TOOLS: ToolId[] = ['rect', 'ellipse', 'line', 'arrow'];

export function isShapeTool(tool: ToolId) {
  return SHAPE_TOOLS.includes(tool);
}

export const TOOL_SHORTCUTS: Record<ToolId, string> = {
  select: 'V',
  hand: 'H',
  crop: 'C',
  straighten: 'R',
  brush: 'B',
  eraser: 'E',
  text: 'T',
  rect: 'U',
  ellipse: 'O',
  line: 'L',
  arrow: 'A',
  redact: 'X',
  eyedropper: 'I',
};

export const SHORTCUT_TO_TOOL: Record<string, ToolId> = Object.fromEntries(
  Object.entries(TOOL_SHORTCUTS).map(([tool, key]) => [key.toLowerCase(), tool as ToolId]),
);

export interface CropAspect {
  value: string;
  ratio: number | 'original' | null;
}

export const CROP_ASPECTS: CropAspect[] = [
  { value: 'free', ratio: null },
  { value: 'original', ratio: 'original' },
  { value: '1:1', ratio: 1 },
  { value: '4:3', ratio: 4 / 3 },
  { value: '3:2', ratio: 3 / 2 },
  { value: '16:9', ratio: 16 / 9 },
  { value: '9:16', ratio: 9 / 16 },
];

export const CURSORS: Record<ToolId, string> = {
  select: 'default',
  hand: 'grab',
  crop: 'default',
  straighten: 'default',
  brush: 'crosshair',
  eraser: 'crosshair',
  text: 'text',
  rect: 'crosshair',
  ellipse: 'crosshair',
  line: 'crosshair',
  arrow: 'crosshair',
  redact: 'crosshair',
  eyedropper: 'crosshair',
};

export function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`;
}

export function appendStrokePoint(
  points: number[],
  x: number,
  y: number,
  viewScale: number,
  minScreenDistance = 1.5,
): boolean {
  const length = points.length;
  if (length >= 2) {
    const dx = x - points[length - 2];
    const dy = y - points[length - 1];
    if (Math.hypot(dx, dy) * viewScale < minScreenDistance) {
      return false;
    }
  }

  points.push(x, y);

  return true;
}

export function simplifyStroke(points: number[], tolerance: number): number[] {
  const count = points.length / 2;
  if (count <= 2 || tolerance <= 0) {
    return points.slice();
  }

  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;
  const stack: Array<[number, number]> = [[0, count - 1]];
  while (stack.length) {
    const [first, last] = stack.pop() as [number, number];
    const ax = points[first * 2];
    const ay = points[first * 2 + 1];
    const dx = points[last * 2] - ax;
    const dy = points[last * 2 + 1] - ay;
    const lengthSquared = dx * dx + dy * dy;
    let farthest = 0;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const px = points[i * 2];
      const py = points[i * 2 + 1];
      let distance: number;
      if (lengthSquared === 0) {
        distance = Math.hypot(px - ax, py - ay);
      } else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
        distance = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      }
      if (distance > farthest) {
        farthest = distance;
        index = i;
      }
    }
    if (index >= 0 && farthest > tolerance) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }

  const result: number[] = [];
  for (let i = 0; i < count; i++)
    if (keep[i]) {
      result.push(points[i * 2], points[i * 2 + 1]);
    }

  return result;
}
