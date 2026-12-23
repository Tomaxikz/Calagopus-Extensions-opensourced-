import { ADJUSTMENT_DEFAULTS, type Adjustments } from './editorState.ts';

export interface ColorStages {
  tone: boolean;
  fx1: boolean;
  fx2: boolean;
  thr: boolean;
}

export type PlanOp =
  | { kind: 'color'; stages: ColorStages }
  | { kind: 'sharpen'; amount: number }
  | { kind: 'blur'; sigma: number; horizontal: boolean }
  | { kind: 'pixelate'; block: number }
  | { kind: 'emboss' };

export const MAX_BLUR_TAPS = 64;

export function blurSigma(radius: number, scale: number): number {
  return (radius + 0.5) * 0.41 * scale;
}

export function toneActive(adj: Adjustments): boolean {
  return (
    adj.levelsBlack !== ADJUSTMENT_DEFAULTS.levelsBlack ||
    adj.levelsWhite !== ADJUSTMENT_DEFAULTS.levelsWhite ||
    adj.gamma !== ADJUSTMENT_DEFAULTS.gamma ||
    adj.exposure !== 0 ||
    adj.brightness !== 0 ||
    adj.contrast !== 0 ||
    adj.highlights !== 0 ||
    adj.shadows !== 0 ||
    adj.hue !== 0 ||
    adj.saturation !== 0 ||
    adj.vibrance !== 0 ||
    adj.temperature !== 0 ||
    adj.tint !== 0
  );
}

const FX2 = ['grayscale', 'sepia', 'invert', 'posterize', 'solarize'] as const;

export function buildPlan(adj: Adjustments, scale: number): PlanOp[] {
  const ops: PlanOp[] = [];
  const pushColor = (stages: Partial<ColorStages>) => {
    const last = ops[ops.length - 1];
    if (last && last.kind === 'color') {
      last.stages = {
        tone: last.stages.tone || !!stages.tone,
        fx1: last.stages.fx1 || !!stages.fx1,
        fx2: last.stages.fx2 || !!stages.fx2,
        thr: last.stages.thr || !!stages.thr,
      };
    } else {
      ops.push({
        kind: 'color',
        stages: { tone: !!stages.tone, fx1: !!stages.fx1, fx2: !!stages.fx2, thr: !!stages.thr },
      });
    }
  };

  if (toneActive(adj)) {
    pushColor({ tone: true });
  }
  if (adj.sharpen > 0) {
    ops.push({ kind: 'sharpen', amount: (Math.min(100, adj.sharpen) / 100) * 2 });
  }
  if (adj.blur > 0) {
    const sigma = blurSigma(adj.blur, scale);
    if (sigma >= 0.3) {
      ops.push({ kind: 'blur', sigma, horizontal: true });
      ops.push({ kind: 'blur', sigma, horizontal: false });
    }
  }
  if (adj.noise > 0 || adj.vignette > 0) {
    pushColor({ fx1: true });
  }
  if (adj.pixelate > 1) {
    const block = adj.pixelate * scale;
    if (block >= 1.5) {
      ops.push({ kind: 'pixelate', block });
    }
  }
  if (FX2.some((id) => adj.effects.includes(id))) {
    pushColor({ fx2: true });
  }
  if (adj.effects.includes('emboss')) {
    ops.push({ kind: 'emboss' });
  }
  if (adj.effects.includes('threshold')) {
    pushColor({ thr: true });
  }

  return ops;
}

export function planMargin(plan: PlanOp[]): number {
  let margin = 0;
  for (const op of plan) {
    if (op.kind === 'sharpen' || op.kind === 'emboss') {
      margin += 1;
    } else if (op.kind === 'blur' && op.horizontal) {
      margin += Math.min(MAX_BLUR_TAPS, Math.ceil(op.sigma * 3));
    } else if (op.kind === 'pixelate') {
      margin += Math.ceil(op.block);
    }
  }

  return margin;
}

export function planBlock(plan: PlanOp[]): number {
  for (const op of plan)
    if (op.kind === 'pixelate') {
      return op.block;
    }
  return 0;
}

export function hslMatrix(hue: number, saturationFactor: number): number[] {
  const s = Math.max(0.01, saturationFactor);
  const h = ((hue % 360) + 360) % 360;
  const vsu = s * Math.cos((h * Math.PI) / 180);
  const vsw = s * Math.sin((h * Math.PI) / 180);
  const rr = 0.299 + 0.701 * vsu + 0.168 * vsw;
  const rg = 0.587 - 0.587 * vsu + 0.33 * vsw;
  const rb = 0.114 - 0.114 * vsu - 0.497 * vsw;
  const gr = 0.299 - 0.299 * vsu - 0.328 * vsw;
  const gg = 0.587 + 0.413 * vsu + 0.035 * vsw;
  const gb = 0.114 - 0.114 * vsu + 0.292 * vsw;
  const br = 0.299 - 0.3 * vsu + 1.25 * vsw;
  const bg = 0.587 - 0.588 * vsu - 1.05 * vsw;
  const bb = 0.114 + 0.886 * vsu - 0.203 * vsw;
  return [rr, gr, br, rg, gg, bg, rb, gb, bb];
}

export function saturationFactor(saturation: number): number {
  return saturation >= 0 ? 1 + saturation / 50 : 1 + saturation / 100;
}

export interface PreviewSize {
  width: number;
  height: number;
}

export function previewSize(
  width: number,
  height: number,
  viewScale: number,
  pixelRatio: number,
  cap: number,
  bucket = 256,
): PreviewSize {
  const longSide = Math.max(width, height);
  const wanted = Math.ceil((longSide * viewScale * pixelRatio) / bucket) * bucket;
  const target = Math.max(bucket, Math.min(wanted, cap));
  if (target >= longSide) {
    return { width, height };
  }

  const factor = target / longSide;
  return { width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) };
}
