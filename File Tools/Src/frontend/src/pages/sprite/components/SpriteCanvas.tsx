import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import type { Mask, Point, Rect } from '../lib/draw.ts';
import { compositeFrame, type Sprite } from '../lib/model.ts';

export const ZOOMS = [0.25, 0.5, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64];

export interface SceneCursor {
  x: number;
  y: number;
  offsets: Point[] | null;
  cell: Rect | null;
}

export interface Scene {
  sprite: Sprite;
  frame: number;
  override: { layer: number; pixels: Uint32Array } | null;
  selection: Mask | null;
  onion: { before: number; after: number } | null;
  tiled: boolean;
  pixelGrid: boolean;
  grid: Rect | null;
  cursor: SceneCursor | null;
}

export interface ViewState {
  zoom: number;
  x: number;
  y: number;
}

export interface SpriteCanvasHandle {
  redraw: () => void;
  fit: () => void;
  zoomBy: (steps: number) => void;
  setZoom: (zoom: number) => void;
}

interface SpriteCanvasProps {
  getScene: () => Scene;
  panning: () => boolean;
  cursor: string;
  onDown: (x: number, y: number, event: PointerEvent) => void;
  onMove: (x: number, y: number, event: PointerEvent) => void;
  onUp: (event: PointerEvent) => void;
  onHover: (point: Point | null) => void;
  onZoom: (zoom: number) => void;
  onContextMenu?: () => void;
}

const ONION_BEFORE = [255, 70, 70];
const ONION_AFTER = [70, 140, 255];

function tint(pixels: Uint32Array, color: number[], amount: number) {
  const out = new Uint32Array(pixels.length);
  for (let i = 0; i < pixels.length; i++) {
    const pixel = pixels[i];
    const a = pixel >>> 24;
    if (!a) {
      continue;
    }

    const r = Math.round(((pixel & 255) + color[0]) / 2);
    const g = Math.round((((pixel >>> 8) & 255) + color[1]) / 2);
    const b = Math.round((((pixel >>> 16) & 255) + color[2]) / 2);
    out[i] = ((Math.round(a * amount) << 24) | (b << 16) | (g << 8) | r) >>> 0;
  }

  return out;
}

const SpriteCanvas = forwardRef<SpriteCanvasHandle, SpriteCanvasProps>(function SpriteCanvas(props, ref) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const view = useRef<ViewState>({ zoom: 1, x: 0, y: 0 });
  const buffer = useRef<HTMLCanvasElement | null>(null);
  const cache = useRef<{ sprite: Sprite | null; frames: Map<number, Uint32Array> }>({
    sprite: null,
    frames: new Map(),
  });
  const fitted = useRef<string>('');
  const pan = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const drawing = useRef(false);
  const latest = useRef(props);
  latest.current = props;

  const frameImage = useCallback((sprite: Sprite, frame: number) => {
    if (cache.current.sprite !== sprite) {
      cache.current = { sprite, frames: new Map() };
    }
    let image = cache.current.frames.get(frame);
    if (!image) {
      image = compositeFrame(sprite, frame);
      cache.current.frames.set(frame, image);
    }

    return image;
  }, []);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const host = hostRef.current;
    if (!canvas || !host) {
      return;
    }

    const scene = latest.current.getScene();
    const { sprite } = scene;
    const dpr = window.devicePixelRatio || 1;
    const cssWidth = host.clientWidth;
    const cssHeight = host.clientHeight;
    if (canvas.width !== Math.round(cssWidth * dpr) || canvas.height !== Math.round(cssHeight * dpr)) {
      canvas.width = Math.round(cssWidth * dpr);
      canvas.height = Math.round(cssHeight * dpr);
      canvas.style.width = `${cssWidth}px`;
      canvas.style.height = `${cssHeight}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const { zoom, x: ox, y: oy } = view.current;
    const w = sprite.width;
    const h = sprite.height;
    const sw = w * zoom;
    const sh = h * zoom;

    const image = scene.override
      ? compositeFrame(sprite, scene.frame, { override: scene.override })
      : frameImage(sprite, scene.frame);

    let pixels = image;
    if (scene.onion) {
      pixels = new Uint32Array(w * h);
      const layers: Uint32Array[] = [];
      for (let step = scene.onion.before; step >= 1; step--) {
        const frame = scene.frame - step;
        if (frame >= 0) {
          layers.push(tint(frameImage(sprite, frame), ONION_BEFORE, 0.45 / step));
        }
      }

      for (let step = scene.onion.after; step >= 1; step--) {
        const frame = scene.frame + step;
        if (frame < sprite.frames.length) {
          layers.push(tint(frameImage(sprite, frame), ONION_AFTER, 0.45 / step));
        }
      }

      for (const layer of layers) {
        for (let i = 0; i < pixels.length; i++)
          if (layer[i] >>> 24 && !(pixels[i] >>> 24)) {
            pixels[i] = layer[i];
          }
      }

      for (let i = 0; i < pixels.length; i++)
        if (image[i] >>> 24) {
          pixels[i] = image[i];
        }
    }

    if (!buffer.current) {
      buffer.current = document.createElement('canvas');
    }
    const offscreen = buffer.current;
    if (offscreen.width !== w || offscreen.height !== h) {
      offscreen.width = w;
      offscreen.height = h;
    }

    const octx = offscreen.getContext('2d');
    if (!octx) {
      return;
    }

    const data = new ImageData(
      new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, w * h * 4) as Uint8ClampedArray<ArrayBuffer>,
      w,
      h,
    );
    octx.putImageData(data, 0, 0);

    const copies: [number, number][] = scene.tiled
      ? [-1, 0, 1].flatMap((ty) => [-1, 0, 1].map((tx) => [tx, ty] as [number, number]))
      : [[0, 0]];
    const style = getComputedStyle(host);
    const light = style.getPropertyValue('--ft-sprite-checker-light').trim() || '#d6d6d6';
    const dark = style.getPropertyValue('--ft-sprite-checker-dark').trim() || '#b4b4b4';
    const line = style.getPropertyValue('--ft-sprite-grid').trim() || 'rgba(128, 128, 128, 0.35)';
    const strong = style.getPropertyValue('--ft-sprite-grid-strong').trim() || 'rgba(128, 128, 128, 0.8)';

    ctx.imageSmoothingEnabled = false;
    for (const [tx, ty] of copies) {
      const x = ox + tx * sw;
      const y = oy + ty * sh;
      if (x > cssWidth || y > cssHeight || x + sw < 0 || y + sh < 0) {
        continue;
      }

      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, sw, sh);
      ctx.clip();
      const cell = 8;
      ctx.fillStyle = light;
      ctx.fillRect(x, y, sw, sh);
      ctx.fillStyle = dark;
      const startX = Math.max(0, Math.floor(-x / cell));
      const startY = Math.max(0, Math.floor(-y / cell));
      const endX = Math.min(Math.ceil(sw / cell), Math.ceil((cssWidth - x) / cell));
      const endY = Math.min(Math.ceil(sh / cell), Math.ceil((cssHeight - y) / cell));
      for (let cy = startY; cy < endY; cy++) {
        for (let cx = startX + ((startX + cy) % 2 === 0 ? 1 : 0); cx < endX; cx += 2) {
          ctx.fillRect(x + cx * cell, y + cy * cell, cell, cell);
        }
      }

      ctx.drawImage(offscreen, x, y, sw, sh);
      ctx.restore();
    }

    const visible = {
      left: Math.max(0, Math.floor(-ox / zoom)),
      top: Math.max(0, Math.floor(-oy / zoom)),
      right: Math.min(w, Math.ceil((cssWidth - ox) / zoom)),
      bottom: Math.min(h, Math.ceil((cssHeight - oy) / zoom)),
    };
    const crisp = (value: number) => Math.round(value) + 0.5;

    if (scene.pixelGrid && zoom >= 6) {
      ctx.strokeStyle = line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = visible.left; x <= visible.right; x++) {
        ctx.moveTo(crisp(ox + x * zoom), oy + visible.top * zoom);
        ctx.lineTo(crisp(ox + x * zoom), oy + visible.bottom * zoom);
      }

      for (let y = visible.top; y <= visible.bottom; y++) {
        ctx.moveTo(ox + visible.left * zoom, crisp(oy + y * zoom));
        ctx.lineTo(ox + visible.right * zoom, crisp(oy + y * zoom));
      }

      ctx.stroke();
    }

    if (scene.grid && scene.grid.width * zoom >= 4 && scene.grid.height * zoom >= 4) {
      const grid = scene.grid;
      ctx.strokeStyle = strong;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const firstX = grid.x + Math.ceil((0 - grid.x) / grid.width) * grid.width;
      const firstY = grid.y + Math.ceil((0 - grid.y) / grid.height) * grid.height;
      for (let x = firstX; x <= w; x += grid.width) {
        ctx.moveTo(crisp(ox + x * zoom), oy);
        ctx.lineTo(crisp(ox + x * zoom), oy + sh);
      }

      for (let y = firstY; y <= h; y += grid.height) {
        ctx.moveTo(ox, crisp(oy + y * zoom));
        ctx.lineTo(ox + sw, crisp(oy + y * zoom));
      }

      ctx.stroke();
    }

    ctx.strokeStyle = strong;
    ctx.lineWidth = 1;
    ctx.strokeRect(crisp(ox - 1), crisp(oy - 1), Math.round(sw) + 1, Math.round(sh) + 1);

    if (scene.selection) {
      const mask = scene.selection;
      const edges = new Path2D();
      for (let y = visible.top; y < visible.bottom; y++) {
        for (let x = visible.left; x < visible.right; x++) {
          if (!mask[y * w + x]) {
            continue;
          }

          const left = ox + x * zoom;
          const top = oy + y * zoom;
          if (x === 0 || !mask[y * w + x - 1]) {
            edges.moveTo(crisp(left), top);
            edges.lineTo(crisp(left), top + zoom);
          }
          if (x === w - 1 || !mask[y * w + x + 1]) {
            edges.moveTo(crisp(left + zoom), top);
            edges.lineTo(crisp(left + zoom), top + zoom);
          }
          if (y === 0 || !mask[(y - 1) * w + x]) {
            edges.moveTo(left, crisp(top));
            edges.lineTo(left + zoom, crisp(top));
          }
          if (y === h - 1 || !mask[(y + 1) * w + x]) {
            edges.moveTo(left, crisp(top + zoom));
            edges.lineTo(left + zoom, crisp(top + zoom));
          }
        }
      }

      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      ctx.strokeStyle = '#ffffff';
      ctx.stroke(edges);
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = '#000000';
      ctx.stroke(edges);
      ctx.setLineDash([]);
    }

    const cursor = scene.cursor;
    if (cursor) {
      ctx.lineWidth = 1;
      if (cursor.cell) {
        const cell = cursor.cell;
        ctx.strokeStyle = '#ffffff';
        ctx.strokeRect(
          crisp(ox + cell.x * zoom),
          crisp(oy + cell.y * zoom),
          cell.width * zoom - 1,
          cell.height * zoom - 1,
        );
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = '#000000';
        ctx.strokeRect(
          crisp(ox + cell.x * zoom),
          crisp(oy + cell.y * zoom),
          cell.width * zoom - 1,
          cell.height * zoom - 1,
        );
        ctx.setLineDash([]);
      } else {
        const offsets = cursor.offsets ?? [[0, 0]];
        let left = Number.POSITIVE_INFINITY;
        let top = Number.POSITIVE_INFINITY;
        let right = Number.NEGATIVE_INFINITY;
        let bottom = Number.NEGATIVE_INFINITY;
        for (const [dx, dy] of offsets) {
          left = Math.min(left, dx);
          top = Math.min(top, dy);
          right = Math.max(right, dx);
          bottom = Math.max(bottom, dy);
        }

        const x = ox + (cursor.x + left) * zoom;
        const y = oy + (cursor.y + top) * zoom;
        const width = (right - left + 1) * zoom;
        const height = (bottom - top + 1) * zoom;
        ctx.strokeStyle = '#000000';
        ctx.strokeRect(crisp(x - 1), crisp(y - 1), Math.round(width) + 1, Math.round(height) + 1);
        ctx.strokeStyle = '#ffffff';
        ctx.strokeRect(crisp(x), crisp(y), Math.max(1, Math.round(width) - 1), Math.max(1, Math.round(height) - 1));
      }
    }
  }, [frameImage]);

  const fit = useCallback(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }

    const { sprite, tiled } = latest.current.getScene();
    const room = 0.86;
    const across = tiled ? 3 : 1;
    const best = Math.min(
      (host.clientWidth * room) / (sprite.width * across),
      (host.clientHeight * room) / (sprite.height * across),
    );
    const zoom = [...ZOOMS].reverse().find((level) => level <= best) ?? ZOOMS[0];
    view.current = {
      zoom,
      x: Math.round((host.clientWidth - sprite.width * zoom) / 2),
      y: Math.round((host.clientHeight - sprite.height * zoom) / 2),
    };
    latest.current.onZoom(zoom);
    redraw();
  }, [redraw]);

  const zoomAt = useCallback(
    (zoom: number, cx: number, cy: number) => {
      const current = view.current;
      const next = Math.min(ZOOMS[ZOOMS.length - 1], Math.max(ZOOMS[0], zoom));
      const px = (cx - current.x) / current.zoom;
      const py = (cy - current.y) / current.zoom;
      view.current = { zoom: next, x: Math.round(cx - px * next), y: Math.round(cy - py * next) };
      latest.current.onZoom(next);
      redraw();
    },
    [redraw],
  );

  const stepZoom = useCallback((zoom: number, steps: number) => {
    let index = ZOOMS.findIndex((level) => level >= zoom - 1e-6);
    if (index < 0) {
      index = ZOOMS.length - 1;
    }
    if (steps < 0 && ZOOMS[index] > zoom + 1e-6) {
      index -= 1;
    }

    return ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, index + steps))];
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      redraw,
      fit,
      zoomBy: (steps) => {
        const host = hostRef.current;
        if (!host) {
          return;
        }

        zoomAt(stepZoom(view.current.zoom, steps), host.clientWidth / 2, host.clientHeight / 2);
      },

      setZoom: (zoom) => {
        const host = hostRef.current;
        if (!host) {
          return;
        }

        zoomAt(zoom, host.clientWidth / 2, host.clientHeight / 2);
      },
    }),
    [redraw, fit, zoomAt, stepZoom],
  );

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }

    const observer = new ResizeObserver(() => {
      const { sprite } = latest.current.getScene();
      const key = `${sprite.width}x${sprite.height}`;
      if (fitted.current !== key && host.clientWidth > 0) {
        fitted.current = key;
        fit();
      } else {
        redraw();
      }
    });
    observer.observe(host);

    return () => observer.disconnect();
  }, [fit, redraw]);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) {
      return;
    }

    const toPixel = (event: PointerEvent | WheelEvent) => {
      const box = canvas.getBoundingClientRect();
      const { zoom, x, y } = view.current;
      return {
        cx: event.clientX - box.left,
        cy: event.clientY - box.top,
        px: Math.floor((event.clientX - box.left - x) / zoom),
        py: Math.floor((event.clientY - box.top - y) / zoom),
      };
    };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const { cx, cy } = toPixel(event);
      if (event.ctrlKey || event.metaKey || Math.abs(event.deltaY) >= Math.abs(event.deltaX)) {
        const steps = event.deltaY < 0 ? 1 : -1;
        zoomAt(stepZoom(view.current.zoom, steps), cx, cy);
      } else {
        view.current = { ...view.current, x: view.current.x - event.deltaX };
        redraw();
      }
    };

    const onDown = (event: PointerEvent) => {
      if (event.button === 1 || (event.button === 0 && latest.current.panning())) {
        event.preventDefault();
        pan.current = { x: event.clientX, y: event.clientY, vx: view.current.x, vy: view.current.y };
        canvas.setPointerCapture(event.pointerId);
        return;
      }
      if (event.button !== 0 && event.button !== 2) {
        return;
      }

      event.preventDefault();
      drawing.current = true;
      canvas.setPointerCapture(event.pointerId);
      const { px, py } = toPixel(event);
      latest.current.onDown(px, py, event);
    };

    const onMove = (event: PointerEvent) => {
      if (pan.current) {
        view.current = {
          ...view.current,
          x: pan.current.vx + event.clientX - pan.current.x,
          y: pan.current.vy + event.clientY - pan.current.y,
        };
        redraw();
        return;
      }

      const { px, py } = toPixel(event);
      if (drawing.current) {
        const events = event.getCoalescedEvents?.() ?? [event];
        for (const item of events.length ? events : [event]) {
          const point = toPixel(item);
          latest.current.onMove(point.px, point.py, item);
        }
      }

      latest.current.onHover([px, py]);
    };

    const onUp = (event: PointerEvent) => {
      if (pan.current) {
        pan.current = null;
        return;
      }
      if (!drawing.current) {
        return;
      }

      drawing.current = false;
      latest.current.onUp(event);
    };

    const onLeave = () => {
      if (!drawing.current) {
        latest.current.onHover(null);
      }
    };
    const onContext = (event: MouseEvent) => event.preventDefault();

    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('contextmenu', onContext);

    return () => {
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('contextmenu', onContext);
    };
  }, [redraw, zoomAt, stepZoom]);

  return (
    <div ref={hostRef} className='ft-sprite-canvas' style={{ cursor: props.cursor }}>
      <canvas ref={canvasRef} />
    </div>
  );
});

export default SpriteCanvas;
