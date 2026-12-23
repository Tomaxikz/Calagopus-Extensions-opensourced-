import type { MotionFeatures } from './motion.ts';

export const MOTION_MODES = ['bars', 'radial', 'wave', 'particles', 'rings'] as const;
export type MotionMode = (typeof MOTION_MODES)[number];

export interface MotionOptions {
  mode: MotionMode;
  intensity: number;
  dropEffects: boolean;
  beatZoom: boolean;
  beatNotes: boolean;
}

export const DEFAULT_MOTION_OPTIONS: MotionOptions = {
  mode: 'bars',
  intensity: 1,
  dropEffects: false,
  beatZoom: true,
  beatNotes: false,
};

const MAX_PARTICLES = 420;
const PARTICLE_STRIDE = 7;
const MAX_RINGS = 24;
const RING_STRIDE = 4;
const FRAME_MS = 1000 / 60;

const WAVE_LAYERS = [
  [0, 32, 0.28, -25],
  [32, 64, 0.42, 0],
  [64, 96, 0.7, 30],
] as const;

const PARTICLE_BUCKETS = [
  [0.66, 0.9],
  [0.33, 0.55],
  [0, 0.25],
] as const;

const FIELD_MAX = 600;
const FIELD_STRIDE = 6;
const FIELD_ANGLE = 0;
const FIELD_PROGRESS = 1;
const FIELD_SPEED = 2;
const FIELD_SIZE = 3;
const FIELD_SPIN = 4;
const FIELD_DEPTH = 5;
const FIELD_PERSPECTIVE = 0.25;
const FIELD_SURGE = 2.4;
const FIELD_SURGE_SECONDS = 0.3;
const FIELD_EASE = 18;
const FIELD_WAVE = 0.18;
const FIELD_GLOW_SECONDS = 0.25;

const FIELD_BUCKETS = [
  [0, 0.34, 0.4],
  [0.34, 0.67, 0.62],
  [0.67, 1.01, 0.85],
] as const;

export interface RenderState {
  particles: Float32Array;
  particleCursor: number;
  rings: Float32Array;
  ringCursor: number;
  rotation: number;
  phase: number;
  seed: number;
  buildCarry: number;
  baseColor: string;
  baseHsl: [number, number, number];
  field: Float32Array;
  fieldCount: number;
  glow: number;
  drive: number;
  surge: number;
  surgeVelocity: number;
  fieldTravel: number;
}

export interface MotionCenter {
  x: number;
  y: number;
  radius: number;
}

export interface MotionFrame {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  bars: Float32Array;
  features: MotionFeatures;
  beat: number | null;
  options: MotionOptions;
  center: MotionCenter;
  color: string;
  palette?: string[];
  dtMs: number;
}

export const createRenderState = (): RenderState => ({
  particles: new Float32Array(MAX_PARTICLES * PARTICLE_STRIDE),
  particleCursor: 0,
  rings: new Float32Array(MAX_RINGS * RING_STRIDE),
  ringCursor: 0,
  rotation: 0,
  phase: 0,
  seed: 1,
  buildCarry: 0,
  baseColor: '',
  baseHsl: [210, 70, 55],
  field: new Float32Array(FIELD_MAX * FIELD_STRIDE),
  fieldCount: 0,
  glow: 0,
  drive: 0,
  surge: 0,
  surgeVelocity: 0,
  fieldTravel: 0,
});

const random = (state: RenderState) => {
  state.seed = (state.seed * 16807) % 2147483647;
  return state.seed / 2147483647;
};

export const parseColor = (color: string): [number, number, number] => {
  const rgb = color.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
  let r = 77;
  let g = 171;
  let b = 247;
  if (rgb) {
    r = Number(rgb[1]);
    g = Number(rgb[2]);
    b = Number(rgb[3]);
  } else {
    const hex = color.match(/^#([0-9a-f]{6})$/i);
    if (hex) {
      const value = Number.parseInt(hex[1], 16);
      r = (value >> 16) & 255;
      g = (value >> 8) & 255;
      b = value & 255;
    }
  }

  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const lightness = (max + min) / 2;
  if (max === min) {
    return [0, 0, lightness * 100];
  }

  const delta = max - min;
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  const hue =
    max === rn
      ? ((gn - bn) / delta + (gn < bn ? 6 : 0)) * 60
      : max === gn
        ? ((bn - rn) / delta + 2) * 60
        : ((rn - gn) / delta + 4) * 60;

  return [hue, saturation * 100, lightness * 100];
};

const withAlpha = (color: string, alpha: number) =>
  color.startsWith('rgb(') ? `rgba(${color.slice(4, -1)}, ${alpha.toFixed(3)})` : color;

const liftOf = (frame: MotionFrame) => (frame.options.dropEffects ? frame.features.lift : 0);

const hsl = (state: RenderState, hueShift: number, alpha: number, lightShift = 0) => {
  const [h, s, l] = state.baseHsl;
  return `hsla(${(((h + hueShift) % 360) + 360) % 360}, ${s.toFixed(1)}%, ${Math.min(90, Math.max(20, l + lightShift)).toFixed(1)}%, ${alpha.toFixed(3)})`;
};

const spawnParticle = (
  state: RenderState,
  x: number,
  y: number,
  vx: number,
  vy: number,
  life: number,
  size: number,
  hue: number,
) => {
  const offset = state.particleCursor * PARTICLE_STRIDE;
  state.particleCursor = (state.particleCursor + 1) % MAX_PARTICLES;
  const p = state.particles;
  p[offset] = x;
  p[offset + 1] = y;
  p[offset + 2] = vx;
  p[offset + 3] = vy;
  p[offset + 4] = life;
  p[offset + 5] = size;
  p[offset + 6] = hue;
};

const spawnRing = (state: RenderState, radius: number, speed: number, alpha: number, width: number) => {
  const offset = state.ringCursor * RING_STRIDE;
  state.ringCursor = (state.ringCursor + 1) % MAX_RINGS;
  state.rings[offset] = radius;
  state.rings[offset + 1] = speed;
  state.rings[offset + 2] = alpha;
  state.rings[offset + 3] = width;
};

export const activeParticles = (state: RenderState) => {
  let count = 0;
  for (let i = 0; i < MAX_PARTICLES; i++)
    if (state.particles[i * PARTICLE_STRIDE + 4] > 0) {
      count++;
    }

  return count;
};

export const activeRings = (state: RenderState) => {
  let count = 0;
  for (let i = 0; i < MAX_RINGS; i++)
    if (state.rings[i * RING_STRIDE + 2] > 0.01) {
      count++;
    }

  return count;
};

const emitEvents = (state: RenderState, frame: MotionFrame) => {
  const { features, beat, options, center, width, height } = frame;
  const k = options.intensity;
  const hue = (features.centroid - 0.5) * 70;
  const usesParticles = options.mode === 'particles';
  const usesRings = options.mode === 'rings' || options.mode === 'radial';
  const lift = liftOf(frame);

  if (beat !== null) {
    if (usesRings) {
      spawnRing(
        state,
        center.radius,
        (0.18 + beat * 0.25 * k) * (1 + lift * 0.4),
        0.55 + beat * 0.35,
        (2 + beat * 6 * k) * (1 + lift * 0.5),
      );
    }
  }

  if (options.dropEffects && features.build > 0.05 && usesParticles) {
    state.buildCarry += features.build * features.build * 1.6 * k * (frame.dtMs / FRAME_MS);
    while (state.buildCarry >= 1) {
      state.buildCarry -= 1;
      const edge = random(state);
      const x = edge < 0.5 ? random(state) * width : edge < 0.75 ? 0 : width;
      const y = edge < 0.5 ? (random(state) < 0.5 ? 0 : height) : random(state) * height;
      const pull = 0.0009 * (0.4 + features.build) * k;
      spawnParticle(state, x, y, (center.x - x) * pull, (center.y - y) * pull, 0.8, 1 + random(state) * 1.5, hue + 20);
    }
  } else {
    state.buildCarry = 0;
  }

  if (features.snare > 0.6 && options.mode === 'rings') {
    spawnRing(state, center.radius * 0.6, 0.35 * k, 0.4, 1.5);
  }

  if (features.dropFired && options.dropEffects) {
    const size = features.drop;
    spawnRing(state, center.radius, 0.6 * k, size, 14 * k * size);
    spawnRing(state, center.radius * 0.5, 0.42 * k, 0.8 * size, 6 * k * size);
    if (usesParticles || options.mode === 'radial') {
      const count = Math.round(140 * k * size);
      for (let i = 0; i < count; i++) {
        const angle = random(state) * Math.PI * 2;
        const speed = (0.3 + random(state) * 0.9) * k;
        spawnParticle(
          state,
          center.x,
          center.y,
          Math.cos(angle) * speed,
          Math.sin(angle) * speed,
          1.3,
          2 + random(state) * 4,
          hue + random(state) * 90,
        );
      }
    }
  }
};

const drawRadial = (state: RenderState, frame: MotionFrame) => {
  const { ctx, bars, features, center, options, dtMs } = frame;
  const count = bars.length;
  const k = options.intensity;
  state.rotation += dtMs * (0.00008 + features.energy * 0.0006 * k);
  const base = center.radius * (1.12 + features.bands.bass * 0.1 * k);
  const maxLength = Math.min(frame.width, frame.height) * 0.32 * k * (1 + liftOf(frame) * 0.2);
  const step = Math.PI / count;
  const thickness = step * 0.62;

  ctx.fillStyle = hsl(state, (features.centroid - 0.5) * 50, 0.9);
  ctx.beginPath();
  for (let side = 0; side < 2; side++) {
    for (let i = 0; i < count; i++) {
      const angle = state.rotation + (side ? -1 : 1) * (i + 0.5) * step - Math.PI / 2;
      const length = 3 + bars[i] * maxLength;
      const a1 = angle - thickness / 2;
      const a2 = angle + thickness / 2;
      const outer = base + length;
      ctx.moveTo(center.x + Math.cos(a1) * base, center.y + Math.sin(a1) * base);
      ctx.lineTo(center.x + Math.cos(a1) * outer, center.y + Math.sin(a1) * outer);
      ctx.lineTo(center.x + Math.cos(a2) * outer, center.y + Math.sin(a2) * outer);
      ctx.lineTo(center.x + Math.cos(a2) * base, center.y + Math.sin(a2) * base);
      ctx.closePath();
    }
  }

  ctx.fill();

  ctx.strokeStyle = hsl(state, 0, 0.35 + features.bands.sub * 0.5);
  ctx.lineWidth = 1.5 + features.bands.sub * 4 * k;
  ctx.beginPath();
  ctx.arc(center.x, center.y, base - 6, 0, Math.PI * 2);
  ctx.stroke();
};

const drawWave = (state: RenderState, frame: MotionFrame) => {
  const { ctx, bars, width, height, features, options, dtMs } = frame;
  const k = options.intensity;
  state.phase += dtMs * 0.0012 * (0.4 + features.energy);
  const middle = height * 0.62;
  const points = 48;

  for (let layer = 0; layer < WAVE_LAYERS.length; layer++) {
    const [from, to, alpha, hueShift] = WAVE_LAYERS[layer];
    const energy = layer === 0 ? features.bands.bass : layer === 1 ? features.bands.mid : features.bands.high;
    const span = to - from;
    const amplitude = height * (0.12 + energy * 0.22) * k * (1 - layer * 0.18) * (1 + liftOf(frame) * 0.2);
    ctx.fillStyle = hsl(state, hueShift + (features.centroid - 0.5) * 40, alpha);
    ctx.beginPath();
    ctx.moveTo(0, middle);
    for (let p = 0; p <= points; p++) {
      const t = p / points;
      const bar = bars[from + Math.min(span - 1, Math.floor(t * span))] ?? 0;
      const wobble = Math.sin(t * Math.PI * (3 + layer) + state.phase * (1 + layer * 0.4)) * 0.25 + 0.75;
      ctx.lineTo(t * width, middle - bar * amplitude * wobble);
    }

    for (let p = points; p >= 0; p--) {
      const t = p / points;
      const bar = bars[from + Math.min(span - 1, Math.floor(t * span))] ?? 0;
      const wobble = Math.cos(t * Math.PI * (2 + layer) + state.phase * (0.8 + layer * 0.3)) * 0.25 + 0.75;
      ctx.lineTo(t * width, middle + bar * amplitude * 0.6 * wobble);
    }

    ctx.closePath();
    ctx.fill();
  }
};

const drawBuild = (state: RenderState, frame: MotionFrame) => {
  const { ctx, features, center, options, width, height } = frame;
  const build = features.build;
  if (!options.dropEffects || build < 0.03) {
    return;
  }

  const reach = Math.min(width, height) * 0.35;
  const radius = Math.max(center.radius * 1.05, center.radius * 1.08 + (1 - build) * reach - features.snare * 6);
  ctx.strokeStyle = hsl(state, 0, Math.min(0.6, build * 0.55), build * 15);
  ctx.lineWidth = 1 + build * 3 * options.intensity;
  ctx.beginPath();
  ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
  ctx.stroke();
};

const updateParticles = (state: RenderState, frame: MotionFrame) => {
  const { ctx, dtMs, features } = frame;
  const p = state.particles;
  const drag = 0.985 ** (dtMs / FRAME_MS);
  const fade = dtMs / 1400;

  let alive = 0;
  for (let i = 0; i < MAX_PARTICLES; i++) {
    const o = i * PARTICLE_STRIDE;
    if (p[o + 4] <= 0) {
      continue;
    }

    p[o] += p[o + 2] * dtMs;
    p[o + 1] += p[o + 3] * dtMs;
    p[o + 2] *= drag;
    p[o + 3] *= drag;
    p[o + 4] -= fade;
    if (p[o + 4] > 0) {
      alive++;
    }
  }
  if (!alive) {
    return;
  }

  for (const [threshold, alpha] of PARTICLE_BUCKETS) {
    ctx.fillStyle = hsl(state, (features.centroid - 0.5) * 70, alpha, 8);
    ctx.beginPath();
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const o = i * PARTICLE_STRIDE;
      const life = p[o + 4];
      if (life <= threshold || (threshold < 0.66 && life > threshold + 0.33)) {
        continue;
      }

      const size = p[o + 5] * (0.5 + life * 0.5);
      ctx.moveTo(p[o] + size, p[o + 1]);
      ctx.arc(p[o], p[o + 1], size, 0, Math.PI * 2);
    }

    ctx.fill();
  }
};

const fieldSize = (frame: MotionFrame) =>
  Math.round(Math.min(FIELD_MAX, 140 + (frame.width * frame.height) / 2800) * Math.min(1.3, frame.options.intensity));

export const fieldParticles = (state: RenderState) => state.fieldCount;

const streamProgress = (state: RenderState) => FIELD_PERSPECTIVE * ((1 + 1 / FIELD_PERSPECTIVE) ** random(state) - 1);

const launch = (state: RenderState, o: number, progress: number) => {
  const f = state.field;
  const depth = random(state);
  f[o + FIELD_ANGLE] = random(state) * Math.PI * 2;
  f[o + FIELD_PROGRESS] = progress;
  f[o + FIELD_SPEED] = 0.7 + random(state) * 0.6;
  f[o + FIELD_SIZE] = 0.6 + random(state) ** 2.2 * 3.6;
  f[o + FIELD_SPIN] = (random(state) - 0.5) * 0.12;
  f[o + FIELD_DEPTH] = depth;
};

const seedField = (state: RenderState, count: number) => {
  for (let i = state.fieldCount; i < count; i++) launch(state, i * FIELD_STRIDE, streamProgress(state));
  state.fieldCount = count;
};

const updateField = (state: RenderState, frame: MotionFrame) => {
  const { ctx, dtMs, features, beat, center, width, height, options } = frame;
  const k = options.intensity;
  const count = fieldSize(frame);
  if (count > state.fieldCount) {
    seedField(state, count);
  } else {
    state.fieldCount = count;
  }
  const f = state.field;
  const dt = Math.min(0.05, dtMs / 1000);

  if (beat !== null && beat > 0) {
    const strength = beat ** 1.3;
    state.drive = Math.max(state.drive, strength * FIELD_SURGE * k * (1 + liftOf(frame) * 0.4));
    state.glow = Math.max(state.glow, beat);
    let wave = Math.round(count * FIELD_WAVE * strength);
    for (let i = 0; i < count && wave > 0; i++) {
      const o = i * FIELD_STRIDE;
      if (f[o + FIELD_PROGRESS] < 0.7) {
        continue;
      }

      launch(state, o, random(state) * 0.04);
      wave--;
    }
  }

  state.drive *= Math.exp(-dt / FIELD_SURGE_SECONDS);
  const accel = FIELD_EASE * FIELD_EASE * (state.drive - state.surge) - 2 * FIELD_EASE * state.surgeVelocity;
  state.surgeVelocity += accel * dt;
  state.surge = Math.max(0, state.surge + state.surgeVelocity * dt);
  if (state.drive < 1e-4 && state.surge < 1e-4) {
    state.surge = 0;
    state.surgeVelocity = 0;
  }

  state.glow *= Math.exp(-dt / FIELD_GLOW_SECONDS);

  const flow = state.surge;
  for (let i = 0; i < count; i++) {
    const o = i * FIELD_STRIDE;
    const progress = f[o + FIELD_PROGRESS];
    const step = flow * f[o + FIELD_SPEED] * (FIELD_PERSPECTIVE + progress) * dt;
    state.fieldTravel += step;
    if (progress + step > 1) {
      launch(state, o, random(state) * 0.03);
    } else {
      f[o + FIELD_PROGRESS] = progress + step;
    }
    f[o + FIELD_ANGLE] += f[o + FIELD_SPIN] * flow * dt;
  }

  const inner = center.radius * 0.85;
  const farthest = Math.hypot(Math.max(center.x, width - center.x), Math.max(center.y, height - center.y));
  const outer = Math.max(inner + 40, farthest);
  const hue = (features.centroid - 0.5) * 70;
  const palette = frame.palette?.length ? frame.palette : null;
  FIELD_BUCKETS.forEach(([from, to, alpha], bucket) => {
    const shown = Math.min(0.95, alpha * (0.75 + features.energy * 0.35) + state.glow * 0.3);
    ctx.fillStyle = palette
      ? withAlpha(palette[bucket % palette.length], shown)
      : hsl(state, hue, shown, 6 + state.glow * 12);
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const o = i * FIELD_STRIDE;
      const depth = f[o + FIELD_DEPTH];
      if (depth < from || depth >= to) {
        continue;
      }

      const progress = f[o + FIELD_PROGRESS];
      const radius = inner + progress * (outer - inner);
      const angle = f[o + FIELD_ANGLE];
      const x = center.x + Math.cos(angle) * radius;
      const y = center.y + Math.sin(angle) * radius;
      const size = f[o + FIELD_SIZE] * (0.6 + progress * 0.6) * (1 + state.glow * 0.4);
      ctx.moveTo(x + size, y);
      ctx.arc(x, y, size, 0, Math.PI * 2);
    }

    ctx.fill();
  });
};

const updateRings = (state: RenderState, frame: MotionFrame) => {
  const { ctx, dtMs, center } = frame;
  const r = state.rings;
  const fade = (1 - 0.03) ** (dtMs / FRAME_MS);
  for (let i = 0; i < MAX_RINGS; i++) {
    const o = i * RING_STRIDE;
    if (r[o + 2] <= 0.01) {
      continue;
    }

    r[o] += r[o + 1] * dtMs;
    r[o + 2] *= fade;
    ctx.strokeStyle = hsl(state, 0, r[o + 2]);
    ctx.lineWidth = Math.max(0.5, r[o + 3] * r[o + 2]);
    ctx.beginPath();
    ctx.arc(center.x, center.y, r[o], 0, Math.PI * 2);
    ctx.stroke();
  }
};

export const renderMotion = (state: RenderState, frame: MotionFrame) => {
  if (frame.color !== state.baseColor) {
    state.baseColor = frame.color;
    state.baseHsl = parseColor(frame.color);
  }

  emitEvents(state, frame);

  if (frame.options.mode === 'radial') {
    drawRadial(state, frame);
  } else if (frame.options.mode === 'wave') {
    drawWave(state, frame);
  }

  drawBuild(state, frame);
  if (frame.options.mode === 'particles') {
    updateField(state, frame);
  }
  updateParticles(state, frame);
  updateRings(state, frame);

  if (frame.options.dropEffects && frame.features.drop > 0.02) {
    frame.ctx.fillStyle = hsl(
      state,
      0,
      Math.min(0.35, frame.features.drop * frame.features.drop * 0.3 * frame.options.intensity),
      25,
    );
    frame.ctx.fillRect(0, 0, frame.width, frame.height);
  }
};

export const dropShake = (features: MotionFeatures, options: MotionOptions, seed: number) => {
  if (!options.dropEffects || features.drop < 0.25) {
    return [0, 0] as const;
  }

  const amount = (features.drop - 0.25) * 8 * options.intensity;
  return [Math.sin(seed * 0.091) * amount, Math.cos(seed * 0.073) * amount] as const;
};
