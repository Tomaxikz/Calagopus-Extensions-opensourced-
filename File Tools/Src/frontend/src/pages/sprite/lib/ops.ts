import { flipPixels, pixelsToTiles, reframePixels, rotatePixels, scalePixels } from './draw.ts';
import {
  blendInto,
  type Cel,
  celPixels,
  coverCanvas,
  createLayer,
  createTileset,
  DEFAULT_DURATION,
  emptyPixels,
  type ImageCel,
  nextLayerId,
  type Sprite,
  type SpriteLayer,
  type Tag,
  type Tileset,
} from './model.ts';

export function updateLayer(sprite: Sprite, index: number, patch: Partial<SpriteLayer>): Sprite {
  const layers = sprite.layers.slice();
  layers[index] = { ...layers[index], ...patch };

  return { ...sprite, layers };
}

export function setCel(sprite: Sprite, layerIndex: number, frame: number, cel: Cel | null): Sprite {
  const layer = sprite.layers[layerIndex];
  const old = layer.cels[frame];
  const cels = layer.cels.map((item, index) => (index === frame || (old && item === old) ? cel : item));
  return updateLayer(sprite, layerIndex, { cels });
}

export function setImage(sprite: Sprite, layerIndex: number, frame: number, pixels: Uint32Array): Sprite {
  const old = sprite.layers[layerIndex].cels[frame];
  const empty = !pixels.some((pixel) => pixel >>> 24);
  if (empty && !old) {
    return sprite;
  }

  const cel: ImageCel | null = empty ? null : { kind: 'image', pixels, opacity: old?.opacity ?? 1 };
  return setCel(sprite, layerIndex, frame, cel);
}

export function setTileset(sprite: Sprite, index: number, tileset: Tileset): Sprite {
  const tilesets = sprite.tilesets.slice();
  tilesets[index] = tileset;

  return { ...sprite, tilesets };
}

function shiftTags(tags: Tag[], at: number, delta: 1 | -1): Tag[] {
  return tags
    .map((tag) =>
      delta > 0
        ? { ...tag, from: tag.from >= at ? tag.from + 1 : tag.from, to: tag.to >= at ? tag.to + 1 : tag.to }
        : { ...tag, from: tag.from > at ? tag.from - 1 : tag.from, to: tag.to >= at ? tag.to - 1 : tag.to },
    )
    .filter((tag) => tag.to >= tag.from);
}

export function insertFrame(sprite: Sprite, after: number, copy: boolean): Sprite {
  const at = after + 1;
  const duration = sprite.frames[after]?.duration ?? DEFAULT_DURATION;
  const frames = [...sprite.frames.slice(0, at), { duration }, ...sprite.frames.slice(at)];
  const layers = sprite.layers.map((layer) => {
    if (layer.kind === 'group') {
      return { ...layer, cels: [...layer.cels.slice(0, at), null, ...layer.cels.slice(at)] };
    }

    const source = layer.cels[after];
    const cel: Cel | null = copy && source ? { ...source } : null;
    return { ...layer, cels: [...layer.cels.slice(0, at), cel, ...layer.cels.slice(at)] };
  });

  return { ...sprite, frames, layers, tags: shiftTags(sprite.tags, at, 1) };
}

export function removeFrame(sprite: Sprite, frame: number): Sprite {
  if (sprite.frames.length < 2) {
    return sprite;
  }

  return {
    ...sprite,
    frames: sprite.frames.filter((_, index) => index !== frame),
    layers: sprite.layers.map((layer) => ({ ...layer, cels: layer.cels.filter((_, index) => index !== frame) })),
    tags: shiftTags(sprite.tags, frame, -1),
  };
}

export function moveFrame(sprite: Sprite, frame: number, to: number): Sprite {
  if (to < 0 || to >= sprite.frames.length || to === frame) {
    return sprite;
  }

  const move = <T>(list: T[]) => {
    const next = list.slice();
    const [item] = next.splice(frame, 1);
    next.splice(to, 0, item);

    return next;
  };

  return {
    ...sprite,
    frames: move(sprite.frames),
    layers: sprite.layers.map((layer) => ({ ...layer, cels: move(layer.cels) })),
  };
}

export function reverseFrames(sprite: Sprite, from: number, to: number): Sprite {
  const [start, end] = [Math.min(from, to), Math.max(from, to)];
  if (start === end) {
    return sprite;
  }

  const flip = <T>(list: T[]) => [
    ...list.slice(0, start),
    ...list.slice(start, end + 1).reverse(),
    ...list.slice(end + 1),
  ];

  return {
    ...sprite,
    frames: flip(sprite.frames),
    layers: sprite.layers.map((layer) => ({ ...layer, cels: flip(layer.cels) })),
  };
}

export function setDuration(sprite: Sprite, frames: number[], duration: number): Sprite {
  const value = Math.max(1, Math.min(65535, Math.round(duration)));
  const set = new Set(frames);
  return { ...sprite, frames: sprite.frames.map((frame, index) => (set.has(index) ? { duration: value } : frame)) };
}

export function unlinkCel(sprite: Sprite, layerIndex: number, frame: number): Sprite {
  const layer = sprite.layers[layerIndex];
  const cel = layer.cels[frame];
  if (!cel) {
    return sprite;
  }

  const cels = layer.cels.slice();
  cels[frame] = { ...cel };

  return updateLayer(sprite, layerIndex, { cels });
}

export function childrenOf(sprite: Sprite, index: number): number[] {
  const level = sprite.layers[index].level;
  const out: number[] = [];
  for (let i = index + 1; i < sprite.layers.length && sprite.layers[i].level > level; i++) out.push(i);

  return out;
}

export function parentsOf(sprite: Sprite, index: number): number[] {
  const out: number[] = [];
  let level = sprite.layers[index].level;
  for (let i = index - 1; i >= 0 && level > 0; i--) {
    if (sprite.layers[i].level < level) {
      out.push(i);
      level = sprite.layers[i].level;
    }
  }

  return out;
}

const soloSet = (sprite: Sprite, index: number) =>
  new Set([index, ...childrenOf(sprite, index), ...parentsOf(sprite, index)]);

export function isSolo(sprite: Sprite, index: number) {
  const keep = soloSet(sprite, index);
  return sprite.layers.every((layer, i) => layer.visible === keep.has(i));
}

export function soloLayer(sprite: Sprite, index: number): Sprite {
  const keep = soloSet(sprite, index);
  const alone = isSolo(sprite, index);
  return { ...sprite, layers: sprite.layers.map((layer, i) => ({ ...layer, visible: alone || keep.has(i) })) };
}

export function insertLayer(sprite: Sprite, layer: SpriteLayer, above: number): Sprite {
  const after = above < 0 ? -1 : Math.max(above, ...childrenOf(sprite, above));
  const level = above < 0 ? 0 : sprite.layers[above].level;
  const layers = sprite.layers.slice();
  layers.splice(after + 1, 0, { ...layer, level });

  return { ...sprite, layers };
}

export function addImageLayer(sprite: Sprite, name: string, above: number): Sprite {
  return insertLayer(sprite, createLayer(name, sprite.frames.length), above);
}

export function addTilemapLayer(
  sprite: Sprite,
  name: string,
  above: number,
  tileWidth: number,
  tileHeight: number,
): Sprite {
  const tileset = createTileset(name, tileWidth, tileHeight);
  const layer = createLayer(name, sprite.frames.length, { kind: 'tilemap', tileset: sprite.tilesets.length });
  return insertLayer({ ...sprite, tilesets: [...sprite.tilesets, tileset] }, layer, above);
}

export function convertToTilemap(sprite: Sprite, index: number, tileWidth: number, tileHeight: number): Sprite {
  const layer = sprite.layers[index];
  if (layer.kind !== 'image') {
    return sprite;
  }

  let tileset = createTileset(layer.name, tileWidth, tileHeight);
  const converted = new Map<Cel, Cel>();
  const cels = layer.cels.map((cel) => {
    const pixels = cel ? celPixels(sprite, layer, cel) : emptyPixels(sprite.width, sprite.height);
    const known = cel ? converted.get(cel) : undefined;
    if (known) {
      return known;
    }

    const result = pixelsToTiles(pixels, sprite.width, sprite.height, tileset);
    tileset = result.tileset;
    if (cel) {
      converted.set(cel, result.cel);
    }

    return result.cel;
  });
  const next = { ...sprite, tilesets: [...sprite.tilesets, tileset] };
  return updateLayer(next, index, { kind: 'tilemap', tileset: next.tilesets.length - 1, cels });
}

export function duplicateLayer(sprite: Sprite, index: number, name: string): Sprite {
  const source = sprite.layers[index];
  if (source.kind === 'group') {
    return sprite;
  }

  const copies = new Map<Cel, Cel>();
  const cels = source.cels.map((cel) => {
    if (!cel) {
      return null;
    }

    const known = copies.get(cel);
    if (known) {
      return known;
    }

    const copy = { ...cel };
    copies.set(cel, copy);

    return copy;
  });

  return insertLayer(sprite, { ...source, id: nextLayerId(), name, cels }, index);
}

export function removeLayer(sprite: Sprite, index: number): Sprite {
  const gone = new Set([index, ...childrenOf(sprite, index)]);
  const layers = sprite.layers.filter((_, i) => !gone.has(i));
  if (!layers.some((layer) => layer.kind !== 'group')) {
    return sprite;
  }

  return { ...sprite, layers };
}

export function moveLayer(sprite: Sprite, index: number, direction: 1 | -1): Sprite {
  const layer = sprite.layers[index];
  const block = [index, ...childrenOf(sprite, index)];
  let other = -1;
  if (direction > 0) {
    const next = block[block.length - 1] + 1;
    if (next < sprite.layers.length && sprite.layers[next].level === layer.level) {
      other = next;
    }
  } else {
    for (let i = index - 1; i >= 0; i--) {
      if (sprite.layers[i].level < layer.level) {
        break;
      }
      if (sprite.layers[i].level === layer.level) {
        other = i;
        break;
      }
    }
  }
  if (other < 0) {
    return sprite;
  }

  const otherBlock = [other, ...childrenOf(sprite, other)];
  const [first, second] = direction > 0 ? [block, otherBlock] : [otherBlock, block];
  const layers = sprite.layers.slice();
  const pick = (list: number[]) => list.map((i) => sprite.layers[i]);
  layers.splice(first[0], first.length + second.length, ...pick(second), ...pick(first));

  return { ...sprite, layers };
}

export function mergeDown(sprite: Sprite, index: number): Sprite {
  const upper = sprite.layers[index];
  const lowerIndex = index - 1;
  const lower = sprite.layers[lowerIndex];
  if (!lower || upper.kind === 'group' || lower.kind !== 'image' || upper.level !== lower.level) {
    return sprite;
  }

  const cels = lower.cels.map((cel, frame) => {
    const top = upper.cels[frame];
    if (!top || !upper.visible) {
      return cel;
    }

    const pixels = cel ? (cel as ImageCel).pixels.slice() : emptyPixels(sprite.width, sprite.height);
    blendInto(pixels, celPixels(sprite, upper, top), upper.opacity * top.opacity, upper.blend);

    return { kind: 'image', pixels, opacity: cel?.opacity ?? 1 } as ImageCel;
  });
  const layers = sprite.layers.slice();
  layers[lowerIndex] = { ...lower, cels };
  layers.splice(index, 1);

  return { ...sprite, layers };
}

function mapImageCels(sprite: Sprite, change: (pixels: Uint32Array) => Uint32Array): SpriteLayer[] {
  return sprite.layers.map((layer) => {
    if (layer.kind !== 'image') {
      return layer;
    }

    const done = new Map<Cel, Cel>();
    const cels = layer.cels.map((cel) => {
      if (!cel || cel.kind !== 'image') {
        return cel;
      }

      const known = done.get(cel);
      if (known) {
        return known;
      }

      const next = { ...cel, pixels: change(cel.pixels) };
      done.set(cel, next);

      return next;
    });

    return { ...layer, cels };
  });
}

function mapTilemapCels(sprite: Sprite, change: (cel: Cel, tileset: Tileset) => Cel): SpriteLayer[] {
  return sprite.layers.map((layer) => {
    if (layer.kind !== 'tilemap') {
      return layer;
    }

    const tileset = sprite.tilesets[layer.tileset];
    const done = new Map<Cel, Cel>();
    const cels = layer.cels.map((cel) => {
      if (!cel || !tileset) {
        return cel;
      }

      const known = done.get(cel);
      if (known) {
        return known;
      }

      const next = change(cel, tileset);
      done.set(cel, next);

      return next;
    });

    return { ...layer, cels };
  });
}

export function resizeCanvas(sprite: Sprite, width: number, height: number, offsetX: number, offsetY: number): Sprite {
  const resized = { ...sprite, width, height };
  resized.layers = mapImageCels(sprite, (pixels) =>
    reframePixels(pixels, sprite.width, sprite.height, width, height, offsetX, offsetY),
  );
  resized.layers = mapTilemapCels(resized, (cel, tileset) =>
    cel.kind === 'tilemap'
      ? coverCanvas({ ...cel, x: cel.x + offsetX, y: cel.y + offsetY }, width, height, tileset)
      : cel,
  );

  return resized;
}

export function scaleSprite(sprite: Sprite, width: number, height: number): Sprite {
  const fx = width / sprite.width;
  const fy = height / sprite.height;
  const tilesets = sprite.tilesets.map((tileset) => {
    const tw = Math.max(1, Math.round(tileset.tileWidth * fx));
    const th = Math.max(1, Math.round(tileset.tileHeight * fy));
    return {
      ...tileset,
      tileWidth: tw,
      tileHeight: th,
      tiles: tileset.tiles.map((tile) => scalePixels(tile, tileset.tileWidth, tileset.tileHeight, tw, th)),
    };
  });
  const scaled = { ...sprite, width, height, tilesets };
  scaled.layers = mapImageCels(sprite, (pixels) => scalePixels(pixels, sprite.width, sprite.height, width, height));
  scaled.layers = mapTilemapCels(scaled, (cel, tileset) =>
    cel.kind === 'tilemap'
      ? coverCanvas({ ...cel, x: Math.round(cel.x * fx), y: Math.round(cel.y * fy) }, width, height, tileset)
      : cel,
  );

  return scaled;
}

export const canTransformSprite = (sprite: Sprite) => !sprite.layers.some((layer) => layer.kind === 'tilemap');

export function flipSprite(sprite: Sprite, horizontal: boolean): Sprite {
  if (!canTransformSprite(sprite)) {
    return sprite;
  }

  return {
    ...sprite,
    layers: mapImageCels(sprite, (pixels) => flipPixels(pixels, sprite.width, sprite.height, horizontal)),
  };
}

export function rotateSprite(sprite: Sprite, clockwise: boolean): Sprite {
  if (!canTransformSprite(sprite)) {
    return sprite;
  }

  return {
    ...sprite,
    width: sprite.height,
    height: sprite.width,
    grid: { ...sprite.grid, width: sprite.grid.height, height: sprite.grid.width },
    layers: mapImageCels(sprite, (pixels) => rotatePixels(pixels, sprite.width, sprite.height, clockwise)),
  };
}

export function addTile(sprite: Sprite, tilesetIndex: number, pixels?: Uint32Array): Sprite {
  const tileset = sprite.tilesets[tilesetIndex];
  const tile = pixels ?? emptyPixels(tileset.tileWidth, tileset.tileHeight);
  return setTileset(sprite, tilesetIndex, { ...tileset, tiles: [...tileset.tiles, tile] });
}

export function setTags(sprite: Sprite, tags: Tag[]): Sprite {
  return { ...sprite, tags };
}

export function setPalette(sprite: Sprite, palette: number[]): Sprite {
  return { ...sprite, palette };
}
