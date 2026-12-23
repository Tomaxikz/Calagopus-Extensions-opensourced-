export interface SpectrumSource {
  readonly frequencyBinCount: number;
  readonly minDecibels: number;
  readonly maxDecibels: number;
  readonly context: { readonly sampleRate: number };
  getFloatFrequencyData(array: Float32Array<ArrayBuffer>): void;
}

export interface WaveformConfig {
  barCount: number;
  barGap: number;
  maxBarHeightRatio: number;
}

export const DEFAULT_WAVEFORM_CONFIG: WaveformConfig = {
  barCount: 96,
  barGap: 1,
  maxBarHeightRatio: 0.85,
};

export interface WaveformPalette {
  dark: string;
  default: string;
  light: string;
  stops: string[];
}

interface SpectrumLayout {
  barCount: number;
  bufferLength: number;
  sampleRate: number;
  bars: Float32Array;
  bass: [number, number];
  subBass: [number, number];
}

export interface WaveformState {
  bars: Float32Array | null;
  velocities: Float32Array | null;
  targets: Float32Array | null;
  spectrum: Float32Array<ArrayBuffer> | null;
  layout: SpectrumLayout | null;
  peakLevel: number;
  beatZoom: number;
  lastBeatTime: number;
  bassAverage: number;
  bassEnergy: number;
  bassPunch: number;
  lastBassLevel: number;
  barFill: { key: string; style: CanvasGradient } | null;
}

export const createWaveformState = (): WaveformState => ({
  bars: null,
  velocities: null,
  targets: null,
  spectrum: null,
  layout: null,
  peakLevel: 1,
  beatZoom: 1,
  lastBeatTime: 0,
  bassAverage: 0,
  bassEnergy: 0,
  bassPunch: 0,
  lastBassLevel: 0,
  barFill: null,
});

const MIN_BAR_FREQUENCY = 30;
const MAX_BAR_FREQUENCY = 16000;
const BASS_BAND: [number, number] = [20, 150];
const SUB_BASS_BAND: [number, number] = [20, 60];
const FRAME_MS = 1000 / 60;

export const frameRate = (rate: number, dtMs: number) => 1 - (1 - rate) ** (dtMs / FRAME_MS);

const RISE_SPEED = 62;
const BASS_FALL_SPEED = 15;
const FALL_SPEED = 12;
export const BEAT_ZOOM_RANGE = 0.06;
const PUNCH_DECAY_SECONDS = 0.1;
const ZOOM_FALL = 0.3;
const HIT_LEAST_LIFT = 0.25;
const HIT_LIFT = 0.2;

export const beatStrength = (onset: number, bassLevel: number) =>
  Math.min(1, Math.max(0, 0.15 + ((onset - 0.3) / 0.7) * 0.5 + bassLevel * 0.55));

const springStep = (
  bars: Float32Array,
  velocities: Float32Array,
  index: number,
  target: number,
  speed: number,
  dt: number,
) => {
  const offset = bars[index] - target;
  const velocity = velocities[index];
  const decay = Math.exp(-speed * dt);
  const carry = (velocity + speed * offset) * dt;
  bars[index] = Math.min(1.05, Math.max(0, target + (offset + carry) * decay));
  velocities[index] = (velocity - speed * carry) * decay;
};

export interface CanvasSurface {
  context: CanvasRenderingContext2D;
  width: number;
  height: number;
  observed: boolean;
}

const surfaces = new WeakMap<HTMLCanvasElement, CanvasSurface>();

const getSurface = (canvas: HTMLCanvasElement): CanvasSurface | null => {
  const existing = surfaces.get(canvas);
  if (existing) {
    if (!existing.observed) {
      existing.width = canvas.clientWidth;
      existing.height = canvas.clientHeight;
    }

    return existing;
  }

  const context = canvas.getContext('2d');
  if (!context) {
    return null;
  }

  const surface = { context, width: canvas.clientWidth, height: canvas.clientHeight, observed: false };
  surfaces.set(canvas, surface);

  return surface;
};

export const observeCanvasSize = (canvas: HTMLCanvasElement, onResize?: () => void): (() => void) => {
  const surface = getSurface(canvas);
  if (!surface || typeof ResizeObserver === 'undefined') {
    return () => undefined;
  }

  const observer = new ResizeObserver(() => {
    surface.width = canvas.clientWidth;
    surface.height = canvas.clientHeight;
    onResize?.();
  });
  surface.observed = true;
  observer.observe(canvas);

  return () => {
    observer.disconnect();
    surfaces.delete(canvas);
  };
};

export const prepareSurface = (canvas: HTMLCanvasElement): CanvasSurface | null => {
  const surface = getSurface(canvas);
  if (!surface || surface.width <= 0 || surface.height <= 0) {
    return null;
  }

  return prepareContext(surface, Math.min(window.devicePixelRatio || 1, 1.5), canvas);
};

export const prepareContext = (
  surface: CanvasSurface,
  dpr: number,
  canvas?: { width: number; height: number },
): CanvasSurface => {
  const pixelWidth = Math.floor(surface.width * dpr);
  const pixelHeight = Math.floor(surface.height * dpr);
  if (canvas && (canvas.width !== pixelWidth || canvas.height !== pixelHeight)) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }

  surface.context.setTransform(dpr, 0, 0, dpr, 0, 0);
  surface.context.clearRect(0, 0, surface.width, surface.height);

  return surface;
};

const toBinRange = ([low, high]: [number, number], binWidth: number, bufferLength: number): [number, number] => {
  const start = Math.min(bufferLength - 1, Math.max(1, Math.ceil(low / binWidth)));
  const end = Math.min(bufferLength - 1, Math.max(start, Math.floor(high / binWidth)));

  return [start, end];
};

export const buildLayout = (barCount: number, bufferLength: number, sampleRate: number): SpectrumLayout => {
  const binWidth = sampleRate / 2 / bufferLength;
  const maxFrequency = Math.min(MAX_BAR_FREQUENCY, sampleRate / 2);
  const ratio = maxFrequency / MIN_BAR_FREQUENCY;
  const bars = new Float32Array(barCount * 2);

  for (let i = 0; i < barCount; i++) {
    bars[i * 2] = (MIN_BAR_FREQUENCY * ratio ** (i / barCount)) / binWidth;
    bars[i * 2 + 1] = (MIN_BAR_FREQUENCY * ratio ** ((i + 1) / barCount)) / binWidth;
  }

  return {
    barCount,
    bufferLength,
    sampleRate,
    bars,
    bass: toBinRange(BASS_BAND, binWidth, bufferLength),
    subBass: toBinRange(SUB_BASS_BAND, binWidth, bufferLength),
  };
};

const sampleSpectrum = (spectrum: Float32Array, position: number): number => {
  const index = Math.min(spectrum.length - 2, Math.max(0, Math.floor(position)));
  const fraction = Math.min(1, Math.max(0, position - index));

  return spectrum[index] * (1 - fraction) + spectrum[index + 1] * fraction;
};

const readSpectrum = (analyser: SpectrumSource, state: WaveformState): Float32Array<ArrayBuffer> => {
  const bufferLength = analyser.frequencyBinCount;
  if (!state.spectrum || state.spectrum.length !== bufferLength) {
    state.spectrum = new Float32Array(bufferLength);
  }

  const spectrum = state.spectrum;
  analyser.getFloatFrequencyData(spectrum);

  const minDecibels = analyser.minDecibels;
  const range = analyser.maxDecibels - minDecibels;

  for (let i = 0; i < bufferLength; i++) {
    const level = (spectrum[i] - minDecibels) / range;
    spectrum[i] = level > 0 ? (level < 1 ? level * 255 : 255) : 0;
  }

  return spectrum;
};

const averageRange = (spectrum: Float32Array, [start, end]: [number, number]): number => {
  let sum = 0;
  for (let i = start; i <= end; i++) {
    sum += spectrum[i];
  }

  return sum / (end - start + 1);
};

export interface DrawVisualizerOptions {
  surface: CanvasSurface;
  analyser: SpectrumSource;
  state: WaveformState;
  color: string;
  colors?: string[];
  now: number;
  dtMs?: number;
  radius?: number;
  config?: Partial<WaveformConfig>;
  intensity?: number;
  beat?: number | null;
  hit?: number;
  onBeat?: (strength: number) => void;
  onBeatZoomChange?: (zoom: number) => void;
  drawBars?: boolean;
}

export const drawVisualizer = (options: DrawVisualizerOptions): void => {
  const {
    surface,
    analyser,
    state,
    color,
    colors,
    now,
    dtMs = FRAME_MS,
    radius = 0,
    config: userConfig,
    intensity = 1,
    beat,
    hit,
    onBeat,
    onBeatZoomChange,
    drawBars = true,
  } = options;

  const config = userConfig ? { ...DEFAULT_WAVEFORM_CONFIG, ...userConfig } : DEFAULT_WAVEFORM_CONFIG;
  const { context: ctx, width, height } = surface;
  const spectrum = readSpectrum(analyser, state);
  const bufferLength = spectrum.length;

  let currentPeak = 0;
  let currentAverage = 0;

  for (let i = 0; i < bufferLength; i++) {
    const value = spectrum[i];
    if (value > currentPeak) {
      currentPeak = value;
    }

    currentAverage += value;
  }

  currentAverage /= Math.max(1, bufferLength);

  const volumeScale = Math.min(1, Math.max(0, intensity));
  const visualScale = volumeScale === 0 ? 0 : 0.55 + Math.sqrt(volumeScale) * 0.45;

  const peakRate = frameRate(0.04, dtMs);
  state.peakLevel = state.peakLevel * (1 - peakRate) + Math.max(currentPeak, currentAverage * 1.8) * peakRate;
  const gain = state.peakLevel > 12 ? Math.min(1.45, 190 / state.peakLevel) : 1.05;

  const barCount = config.barCount;
  const gap = config.barGap;
  const barWidth = Math.max(2, (width - (barCount - 1) * gap) / barCount);
  const actualTotalWidth = barCount * barWidth + (barCount - 1) * gap;
  const offsetX = (width - actualTotalWidth) / 2;
  const maxHeight = height * config.maxBarHeightRatio;

  if (!state.bars || state.bars.length !== barCount) {
    state.bars = new Float32Array(barCount);
    state.velocities = new Float32Array(barCount);
    state.targets = new Float32Array(barCount);
  }

  const velocities = state.velocities ?? new Float32Array(barCount);
  const targets = state.targets ?? new Float32Array(barCount);

  const sampleRate = analyser.context.sampleRate;
  let layout = state.layout;
  if (
    !layout ||
    layout.barCount !== barCount ||
    layout.bufferLength !== bufferLength ||
    layout.sampleRate !== sampleRate
  ) {
    layout = buildLayout(barCount, bufferLength, sampleRate);
    state.layout = layout;
  }

  const bassLevel = Math.min(
    1,
    ((averageRange(spectrum, layout.bass) / 255) * 0.62 + (averageRange(spectrum, layout.subBass) / 255) * 0.28) *
      visualScale,
  );
  const previousBassAverage = state.bassAverage || bassLevel;
  const averageRate = frameRate(bassLevel > previousBassAverage ? 0.035 : 0.012, dtMs);
  state.bassAverage = previousBassAverage * (1 - averageRate) + bassLevel * averageRate;

  const bassImpact = Math.max(0, bassLevel - previousBassAverage);
  const previousBassLevel = state.lastBassLevel || bassLevel;
  const bassRise = Math.max(0, bassLevel - previousBassLevel);
  state.lastBassLevel = bassLevel;
  const bassRatio = bassLevel / Math.max(0.065, previousBassAverage);
  const bassSurge = Math.max(0, bassRatio - 1);
  const energyRate = frameRate(0.22, dtMs);
  state.bassEnergy = state.bassEnergy * (1 - energyRate) + bassLevel * energyRate;

  const bassBarLimit = Math.max(4, Math.floor(barCount * 0.18));

  for (let i = 0; i < barCount; i++) {
    const startBin = layout.bars[i * 2];
    const endBin = layout.bars[i * 2 + 1];
    let avg: number;
    let max: number;

    if (endBin - startBin < 1) {
      avg = sampleSpectrum(spectrum, (startBin + endBin) / 2);
      max = avg;
    } else {
      const first = Math.ceil(startBin);
      const last = Math.min(bufferLength - 1, Math.floor(endBin));
      let sum = 0;
      max = 0;

      for (let j = first; j <= last; j++) {
        const value = spectrum[j];
        sum += value;
        if (value > max) {
          max = value;
        }
      }

      avg = sum / Math.max(1, last - first + 1);
    }

    const lowBoost = 1 + (1 - i / barCount) * 0.18;
    targets[i] = Math.min(1, (((avg * 0.78 + max * 0.22) * gain * lowBoost * visualScale) / 255) ** 0.82);
  }

  const dt = dtMs / 1000;
  let previousTarget = targets[0];
  for (let i = 0; i < barCount; i++) {
    const own = targets[i];
    const next = i + 1 < barCount ? targets[i + 1] : own;
    const target = own * 0.8 + (previousTarget + next) * 0.1;
    previousTarget = own;
    const rising = target > state.bars[i];
    const speed = rising ? RISE_SPEED : i < bassBarLimit ? BASS_FALL_SPEED : FALL_SPEED;
    springStep(state.bars, velocities, i, target, speed, dt);
  }

  const isHeavyBass = bassLevel > Math.max(0.065, previousBassAverage * 1.12);
  const isBassTransient = bassImpact > Math.max(0.016, previousBassAverage * 0.11);
  const isFastBassRise = bassRise > Math.max(0.012, previousBassAverage * 0.08);
  const isBassDrop = bassLevel > Math.max(0.12, previousBassAverage * 1.28) && (bassSurge > 0.18 || bassRise > 0.018);
  const ownStrength = Math.min(1, bassLevel * 0.95 + bassImpact * 3.3 + bassRise * 5.2 + bassSurge * 0.22);
  const external = beat !== undefined || hit !== undefined;
  const bassHit = external
    ? !!(hit ?? beat) && volumeScale > 0
    : volumeScale > 0.05 &&
      (isBassDrop || (isHeavyBass && (isBassTransient || isFastBassRise))) &&
      now - state.lastBeatTime > 125;
  if (bassHit) {
    const strength = hit
      ? hit * (0.7 + 0.3 * Math.min(1, bassLevel * 1.8))
      : external
        ? beatStrength(beat ?? 0, bassLevel)
        : Math.max(ownStrength, isBassDrop ? 0.62 : 0.25);
    state.bassPunch = Math.max(state.bassPunch, strength ** 1.5);
    if (hit) {
      const showing = (state.beatZoom - 1) / BEAT_ZOOM_RANGE;
      state.bassPunch = Math.min(1, Math.max(state.bassPunch, showing + HIT_LEAST_LIFT + HIT_LIFT * strength));
    }

    state.lastBeatTime = now;
    onBeat?.(strength);
  }

  state.bassPunch *= Math.exp(-dtMs / 1000 / PUNCH_DECAY_SECONDS);
  const targetZoom = 1 + state.bassPunch * BEAT_ZOOM_RANGE;
  state.beatZoom += (targetZoom - state.beatZoom) * frameRate(targetZoom > state.beatZoom ? 0.8 : ZOOM_FALL, dtMs);
  onBeatZoomChange?.(state.beatZoom);

  if (!drawBars) {
    return;
  }

  if (colors && colors.length > 1) {
    const key = `${colors.join('|')}@${offsetX}:${actualTotalWidth}`;
    if (state.barFill?.key !== key) {
      const style = ctx.createLinearGradient(offsetX, 0, offsetX + actualTotalWidth, 0);
      colors.forEach((stop, index) => style.addColorStop(index / (colors.length - 1), stop));
      state.barFill = { key, style };
    }

    ctx.fillStyle = state.barFill.style;
  } else {
    ctx.fillStyle = colors?.[0] ?? color;
  }

  ctx.shadowBlur = 0;

  const beatPulse = Math.max(0, state.beatZoom - 1);
  const smoothedPunch = Math.min(1, beatPulse / BEAT_ZOOM_RANGE);
  const bassBarCount = Math.max(6, Math.floor(barCount * 0.28));
  const beatLift = 1 + beatPulse * 0.18;
  const corner = Math.min(barWidth / 2, radius);

  const corners = [corner, corner, 0, 0];

  ctx.beginPath();

  for (let i = 0; i < barCount; i++) {
    const bassWeight = Math.max(0, 1 - i / bassBarCount);
    const bassKickLift = maxHeight * smoothedPunch * bassWeight * 0.015;
    const barHeight = Math.max(2, state.bars[i] * maxHeight * beatLift + bassKickLift);
    const x = offsetX + i * (barWidth + gap);

    if (corner >= 1) {
      ctx.roundRect(x, height - barHeight, barWidth, barHeight, corners);
    } else {
      ctx.rect(x, height - barHeight, barWidth, barHeight);
    }
  }

  ctx.fill();
};
