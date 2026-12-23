import {
  emptyPixels,
  TILE_FLIP_D,
  TILE_FLIP_X,
  TILE_FLIP_Y,
  TILE_ID_MASK,
  type TilemapCel,
  type Tileset,
} from './model.ts';

export type Point = [number, number];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Mask = Uint8Array;

export function linePoints(x0: number, y0: number, x1: number, y1: number): Point[] {
  const points: Point[] = [];
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    points.push([x, y]);
    if (x === x1 && y === y1) {
      break;
    }

    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }

  return points;
}

export function pixelPerfect(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (last && last[0] === point[0] && last[1] === point[1]) {
      continue;
    }

    if (out.length >= 2) {
      const [ax, ay] = out[out.length - 2];
      const [bx, by] = out[out.length - 1];
      const corner =
        (ax === bx || ay === by) && (point[0] === bx || point[1] === by) && ax !== point[0] && ay !== point[1];
      if (corner) {
        out.pop();
      }
    }

    out.push(point);
  }

  return out;
}

export function strokePoints(positions: Point[]): Point[] {
  if (positions.length === 0) {
    return [];
  }

  const out: Point[] = [positions[0]];
  for (let i = 1; i < positions.length; i++) {
    const [x0, y0] = positions[i - 1];
    const [x1, y1] = positions[i];
    out.push(...linePoints(x0, y0, x1, y1).slice(1));
  }

  return out;
}

export function rectPoints(x0: number, y0: number, x1: number, y1: number, filled: boolean): Point[] {
  const left = Math.min(x0, x1);
  const right = Math.max(x0, x1);
  const top = Math.min(y0, y1);
  const bottom = Math.max(y0, y1);
  const points: Point[] = [];
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      if (filled || y === top || y === bottom || x === left || x === right) {
        points.push([x, y]);
      }
    }
  }

  return points;
}

export function ellipsePoints(x0: number, y0: number, x1: number, y1: number, filled: boolean): Point[] {
  let left = Math.min(x0, x1);
  let right = Math.max(x0, x1);
  let top = Math.min(y0, y1);
  const a = right - left;
  const b = Math.abs(y1 - y0);
  let b1 = b & 1;
  let dx = 4 * (1 - a) * b * b;
  let dy = 4 * (b1 + 1) * a * a;
  let err = dx + dy + b1 * a * a;
  top += (b + 1) >> 1;
  let bottom = top - b1;
  const aa = 8 * a * a;
  b1 = 8 * b * b;
  const outline: Point[] = [];
  do {
    outline.push([right, top], [left, top], [left, bottom], [right, bottom]);
    const e2 = 2 * err;
    if (e2 <= dy) {
      top++;
      bottom--;
      dy += aa;
      err += dy;
    }
    if (e2 >= dx || 2 * err > dy) {
      left++;
      right--;
      dx += b1;
      err += dx;
    }
  } while (left <= right);
  while (top - bottom <= b) {
    outline.push([left - 1, top], [right + 1, top], [left - 1, bottom], [right + 1, bottom]);
    top++;
    bottom--;
  }

  const rows = new Map<number, [number, number]>();
  for (const [x, y] of outline) {
    const row = rows.get(y);
    rows.set(y, row ? [Math.min(row[0], x), Math.max(row[1], x)] : [x, x]);
  }
  if (!filled) {
    const seen = new Set<string>();
    return outline.filter(([x, y]) => {
      const key = `${x},${y}`;
      if (seen.has(key)) {
        return false;
      }

      seen.add(key);

      return true;
    });
  }

  const points: Point[] = [];
  for (const [y, [from, to]] of rows) for (let x = from; x <= to; x++) points.push([x, y]);

  return points;
}

export function brushOffsets(size: number, round: boolean): Point[] {
  const offsets: Point[] = [];
  const start = -Math.floor((size - 1) / 2);
  const center = (size - 1) / 2;
  const radius = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (round && size > 2) {
        const ddx = x - center;
        const ddy = y - center;
        if (ddx * ddx + ddy * ddy > radius * radius - 0.25) {
          continue;
        }
      }

      offsets.push([start + x, start + y]);
    }
  }

  return offsets;
}

export interface Symmetry {
  horizontal: boolean;
  vertical: boolean;
}

export function mirrored([x, y]: Point, width: number, height: number, symmetry: Symmetry): Point[] {
  const points: Point[] = [[x, y]];
  if (symmetry.horizontal) {
    points.push([width - 1 - x, y]);
  }
  if (symmetry.vertical) {
    points.push([x, height - 1 - y]);
  }
  if (symmetry.horizontal && symmetry.vertical) {
    points.push([width - 1 - x, height - 1 - y]);
  }

  return points;
}

export function stamp(
  target: Uint32Array,
  width: number,
  height: number,
  points: Point[],
  offsets: Point[],
  value: number,
  mask: Mask | null,
  symmetry: Symmetry = { horizontal: false, vertical: false },
) {
  for (const point of points) {
    for (const [x, y] of mirrored(point, width, height, symmetry)) {
      for (const [ox, oy] of offsets) {
        const px = x + ox;
        const py = y + oy;
        if (px < 0 || py < 0 || px >= width || py >= height) {
          continue;
        }

        const index = py * width + px;
        if (mask && !mask[index]) {
          continue;
        }

        target[index] = value;
      }
    }
  }
}

export function fillMask(
  source: Uint32Array,
  width: number,
  height: number,
  x: number,
  y: number,
  contiguous: boolean,
  limit: Mask | null,
): Mask {
  const out = new Uint8Array(width * height);
  if (x < 0 || y < 0 || x >= width || y >= height) {
    return out;
  }

  const start = y * width + x;
  if (limit && !limit[start]) {
    return out;
  }

  const target = source[start];
  const same = (index: number) => {
    const pixel = source[index];
    return pixel === target || (pixel >>> 24 === 0 && target >>> 24 === 0);
  };
  if (!contiguous) {
    for (let i = 0; i < source.length; i++)
      if (same(i) && (!limit || limit[i])) {
        out[i] = 1;
      }
    return out;
  }

  const stack = [start];
  out[start] = 1;
  while (stack.length) {
    const index = stack.pop() as number;
    const px = index % width;
    const neighbours = [
      px > 0 ? index - 1 : -1,
      px < width - 1 ? index + 1 : -1,
      index - width,
      index + width < source.length ? index + width : -1,
    ];
    for (const next of neighbours) {
      if (next < 0 || out[next] || !same(next) || (limit && !limit[next])) {
        continue;
      }

      out[next] = 1;
      stack.push(next);
    }
  }

  return out;
}

export function fillWith(target: Uint32Array, mask: Mask, value: number) {
  for (let i = 0; i < target.length; i++)
    if (mask[i]) {
      target[i] = value;
    }
}

export type SelectionMode = 'replace' | 'add' | 'subtract';

export function combineMasks(previous: Mask | null, drawn: Mask, mode: SelectionMode): Mask {
  if (!previous || mode === 'replace') {
    return drawn;
  }
  if (mode === 'add') {
    return previous.map((value, i) => (value || drawn[i] ? 1 : 0));
  }

  return previous.map((value, i) => (value && !drawn[i] ? 1 : 0));
}

export function rectMask(width: number, height: number, rect: Rect): Mask {
  const mask = new Uint8Array(width * height);
  const left = Math.max(0, rect.x);
  const top = Math.max(0, rect.y);
  const right = Math.min(width, rect.x + rect.width);
  const bottom = Math.min(height, rect.y + rect.height);
  for (let y = top; y < bottom; y++) mask.fill(1, y * width + left, y * width + right);

  return mask;
}

export function maskBounds(mask: Mask, width: number): Rect | null {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = -1;
  let bottom = -1;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) {
      continue;
    }

    const x = i % width;
    const y = (i - x) / width;
    if (x < left) {
      left = x;
    }
    if (x > right) {
      right = x;
    }
    if (y < top) {
      top = y;
    }
    if (y > bottom) {
      bottom = y;
    }
  }

  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export function opaqueMask(pixels: Uint32Array): Mask {
  const mask = new Uint8Array(pixels.length);
  for (let i = 0; i < pixels.length; i++)
    if (pixels[i] >>> 24) {
      mask[i] = 1;
    }

  return mask;
}

export function invertMask(mask: Mask): Mask {
  return mask.map((value) => (value ? 0 : 1));
}

export function shiftMask(mask: Mask, width: number, height: number, dx: number, dy: number): Mask {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    const ty = y + dy;
    if (ty < 0 || ty >= height) {
      continue;
    }

    for (let x = 0; x < width; x++) {
      const tx = x + dx;
      if (tx < 0 || tx >= width || !mask[y * width + x]) {
        continue;
      }

      out[ty * width + tx] = 1;
    }
  }

  return out;
}

export function liftPixels(pixels: Uint32Array, mask: Mask): Uint32Array {
  const out = new Uint32Array(pixels.length);
  for (let i = 0; i < pixels.length; i++)
    if (mask[i]) {
      out[i] = pixels[i];
    }

  return out;
}

export function clearMasked(pixels: Uint32Array, mask: Mask): Uint32Array {
  const out = pixels.slice();
  for (let i = 0; i < out.length; i++)
    if (mask[i]) {
      out[i] = 0;
    }

  return out;
}

export function dropPixels(
  base: Uint32Array,
  floating: Uint32Array,
  width: number,
  height: number,
  dx: number,
  dy: number,
): Uint32Array {
  const out = base.slice();
  for (let y = 0; y < height; y++) {
    const ty = y + dy;
    if (ty < 0 || ty >= height) {
      continue;
    }

    for (let x = 0; x < width; x++) {
      const tx = x + dx;
      if (tx < 0 || tx >= width) {
        continue;
      }

      const pixel = floating[y * width + x];
      if (pixel >>> 24) {
        out[ty * width + tx] = pixel;
      }
    }
  }

  return out;
}

export function flipPixels(
  pixels: Uint32Array,
  width: number,
  height: number,
  horizontal: boolean,
  box: Rect | null = null,
): Uint32Array {
  const area = box ?? { x: 0, y: 0, width, height };
  const out = pixels.slice();
  for (let y = area.y; y < area.y + area.height; y++) {
    for (let x = area.x; x < area.x + area.width; x++) {
      const fx = horizontal ? area.x + area.width - 1 - (x - area.x) : x;
      const fy = horizontal ? y : area.y + area.height - 1 - (y - area.y);
      if (fx < 0 || fy < 0 || fx >= width || fy >= height || x < 0 || y < 0 || x >= width || y >= height) {
        continue;
      }

      out[y * width + x] = pixels[fy * width + fx];
    }
  }

  return out;
}

export function rotatePixels(pixels: Uint32Array, width: number, height: number, clockwise: boolean): Uint32Array {
  const out = new Uint32Array(pixels.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const nx = clockwise ? height - 1 - y : y;
      const ny = clockwise ? x : width - 1 - x;
      out[ny * height + nx] = pixels[y * width + x];
    }
  }

  return out;
}

export function reframePixels(
  pixels: Uint32Array,
  width: number,
  height: number,
  newWidth: number,
  newHeight: number,
  offsetX: number,
  offsetY: number,
): Uint32Array {
  const out = emptyPixels(newWidth, newHeight);
  for (let y = 0; y < height; y++) {
    const ty = y + offsetY;
    if (ty < 0 || ty >= newHeight) {
      continue;
    }

    for (let x = 0; x < width; x++) {
      const tx = x + offsetX;
      if (tx < 0 || tx >= newWidth) {
        continue;
      }

      out[ty * newWidth + tx] = pixels[y * width + x];
    }
  }

  return out;
}

export function scalePixels(pixels: Uint32Array, width: number, height: number, newWidth: number, newHeight: number) {
  const out = emptyPixels(newWidth, newHeight);
  for (let y = 0; y < newHeight; y++) {
    const sy = Math.min(height - 1, Math.floor((y * height) / newHeight));
    for (let x = 0; x < newWidth; x++) {
      const sx = Math.min(width - 1, Math.floor((x * width) / newWidth));
      out[y * newWidth + x] = pixels[sy * width + sx];
    }
  }

  return out;
}

export function cellAt(cel: TilemapCel, tileset: Tileset, x: number, y: number): Point | null {
  const col = Math.floor((x - cel.x) / tileset.tileWidth);
  const row = Math.floor((y - cel.y) / tileset.tileHeight);
  if (col < 0 || row < 0 || col >= cel.cols || row >= cel.rows) {
    return null;
  }

  return [col, row];
}

export function tileSource(tile: number, tx: number, ty: number, tileWidth: number, tileHeight: number): Point {
  let x = tx;
  let y = ty;
  if (tile & TILE_FLIP_D) {
    [x, y] = [y, x];
  }
  if (tile & TILE_FLIP_X) {
    x = tileWidth - 1 - x;
  }
  if (tile & TILE_FLIP_Y) {
    y = tileHeight - 1 - y;
  }

  return [x, y];
}

export function paintTiles(
  cel: TilemapCel,
  tileset: Tileset,
  before: Uint32Array,
  after: Uint32Array,
  width: number,
): { cel: TilemapCel; tileset: Tileset } {
  const { tileWidth: tw, tileHeight: th } = tileset;
  let tiles = cel.tiles;
  let list = tileset.tiles;
  const copied = new Set<number>();
  for (let i = 0; i < after.length; i++) {
    if (after[i] === before[i]) {
      continue;
    }

    const x = i % width;
    const y = (i - x) / width;
    const cell = cellAt(cel, tileset, x, y);
    if (!cell) {
      continue;
    }

    const at = cell[1] * cel.cols + cell[0];
    let tile = tiles[at];
    if (!(tile & TILE_ID_MASK)) {
      if (!(after[i] >>> 24)) {
        continue;
      }

      if (tiles === cel.tiles) {
        tiles = cel.tiles.slice();
      }
      if (list === tileset.tiles) {
        list = tileset.tiles.slice();
      }
      list.push(new Uint32Array(tw * th));
      copied.add(list.length - 1);
      tile = list.length - 1;
      tiles[at] = tile;
    }

    const id = tile & TILE_ID_MASK;
    if (!copied.has(id)) {
      if (list === tileset.tiles) {
        list = tileset.tiles.slice();
      }
      list[id] = list[id].slice();
      copied.add(id);
    }

    const [sx, sy] = tileSource(tile, x - cel.x - cell[0] * tw, y - cel.y - cell[1] * th, tw, th);
    list[id][sy * tw + sx] = after[i];
  }

  return {
    cel: tiles === cel.tiles ? cel : { ...cel, tiles },
    tileset: list === tileset.tiles ? tileset : { ...tileset, tiles: list },
  };
}

export function pixelsToTiles(
  pixels: Uint32Array,
  width: number,
  height: number,
  tileset: Tileset,
): { cel: TilemapCel; tileset: Tileset } {
  const { tileWidth: tw, tileHeight: th } = tileset;
  const cols = Math.ceil(width / tw);
  const rows = Math.ceil(height / th);
  const list = tileset.tiles.slice();
  const known = new Map<string, number>();
  list.forEach((tile, index) => {
    if (index) {
      known.set(tile.join(','), index);
    }
  });
  const tiles = new Uint32Array(cols * rows);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const tile = new Uint32Array(tw * th);
      let any = false;
      for (let ty = 0; ty < th; ty++) {
        const y = row * th + ty;
        if (y >= height) {
          break;
        }

        for (let tx = 0; tx < tw; tx++) {
          const x = col * tw + tx;
          if (x >= width) {
            break;
          }

          const pixel = pixels[y * width + x];
          tile[ty * tw + tx] = pixel;
          if (pixel >>> 24) {
            any = true;
          }
        }
      }
      if (!any) {
        continue;
      }

      const key = tile.join(',');
      let id = known.get(key);
      if (id === undefined) {
        list.push(tile);
        id = list.length - 1;
        known.set(key, id);
      }

      tiles[row * cols + col] = id;
    }
  }

  return {
    cel: { kind: 'tilemap', x: 0, y: 0, cols, rows, tiles, opacity: 1 },
    tileset: { ...tileset, tiles: list },
  };
}
