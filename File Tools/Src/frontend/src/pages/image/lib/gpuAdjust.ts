import { ADJUSTMENT_DEFAULTS, type Adjustments } from './editorState.ts';
import {
  buildPlan,
  type ColorStages,
  hslMatrix,
  MAX_BLUR_TAPS,
  type PlanOp,
  planBlock,
  planMargin,
  saturationFactor,
} from './gpuPlan.ts';
import { context2d, createCanvas } from './raster.ts';

type GL = WebGLRenderingContext | WebGL2RenderingContext;

const VERTEX = `
attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const HEADER = `
uniform sampler2D uTex;
uniform vec2 uSize;
`;

const COLOR = `
uniform vec2 uOrigin;
uniform vec2 uFull;
uniform vec2 uShape;
uniform float uTone;
uniform vec4 uLevels;
uniform float uExposure;
uniform float uBright;
uniform float uContrast;
uniform vec2 uHS;
uniform float uHSLOn;
uniform mat3 uHSL;
uniform float uVibrance;
uniform vec3 uShift;
uniform float uFx1;
uniform float uNoise;
uniform float uVignette;
uniform float uFx2;
uniform vec4 uFlags;
uniform float uPoster;
uniform float uThr;

float hash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

void main() {
  vec2 fc = gl_FragCoord.xy;
  vec4 px = texture2D(uTex, fc / uSize);
  vec3 c = px.rgb;
  float a = px.a;
  if (uTone > 0.5) {
    if (uLevels.w > 0.5) {
      c = pow(clamp((c - uLevels.x) * uLevels.y, 0.0, 1.0), vec3(uLevels.z));
    }
    if (uExposure != 1.0) c = clamp(c * uExposure, 0.0, 1.0);
    if (uBright != 0.0) c = clamp(c + uBright, 0.0, 1.0);
    if (uContrast != 1.0) c = clamp((c - 0.5) * uContrast + 0.5, 0.0, 1.0);
    if (uHS.x != 0.0 || uHS.y != 0.0) {
      float l = dot(c, vec3(0.299, 0.587, 0.114));
      c = clamp(c + uHS.y * (1.0 - l) * (1.0 - l) + uHS.x * l * l, 0.0, 1.0);
    }
    if (uHSLOn > 0.5) c = clamp(uHSL * c, 0.0, 1.0);
    if (uVibrance != 0.0) {
      float sat = max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b);
      float f = 1.0 + uVibrance * (1.0 - sat);
      float m = (c.r + c.g + c.b) / 3.0;
      c = clamp(m + (c - m) * f, 0.0, 1.0);
    }
    c = clamp(c + uShift, 0.0, 1.0);
  }
  if (uFx1 > 0.5) {
    vec2 gp = vec2(uOrigin.x + floor(fc.x), uOrigin.y + uSize.y - 1.0 - floor(fc.y));
    if (uNoise > 0.0) {
      vec3 n = vec3(hash(vec3(gp, 1.0)), hash(vec3(gp, 2.0)), hash(vec3(gp, 3.0)));
      c = clamp(c + (n - 0.5) * uNoise, 0.0, 1.0);
    }
    if (uVignette > 0.0) {
      vec2 p = ((gp + 0.5) / uFull - 0.5) * uShape;
      float dist = length(p) / (0.5 * length(uShape));
      float t = max(0.0, (dist - 0.3) / 0.7);
      c = clamp(c * (1.0 - uVignette * t * t), 0.0, 1.0);
    }
  }
  if (uFx2 > 0.5) {
    if (uFlags.x > 0.5) c = vec3(dot(c, vec3(0.34, 0.5, 0.16)));
    if (uFlags.y > 0.5) {
      c = clamp(vec3(
        dot(c, vec3(0.393, 0.769, 0.189)),
        dot(c, vec3(0.349, 0.686, 0.168)),
        dot(c, vec3(0.272, 0.534, 0.131))
      ), 0.0, 1.0);
    }
    if (uFlags.z > 0.5) c = 1.0 - c;
    if (uPoster > 0.5) c = floor(c * uPoster + 0.0001) / uPoster;
    if (uFlags.w > 0.5 && dot(c, vec3(0.2126, 0.7152, 0.0722)) >= 0.50196) c = 1.0 - c;
  }
  if (uThr > 0.5) {
    c = step(vec3(0.5), c);
    a = step(0.5, a);
  }
  gl_FragColor = vec4(c, a);
}
`;

const SHARPEN = `
uniform float uAmount;

void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec2 t = 1.0 / uSize;
  vec4 c = texture2D(uTex, uv);
  vec3 around = (
    texture2D(uTex, uv + vec2(t.x, 0.0)).rgb +
    texture2D(uTex, uv - vec2(t.x, 0.0)).rgb +
    texture2D(uTex, uv + vec2(0.0, t.y)).rgb +
    texture2D(uTex, uv - vec2(0.0, t.y)).rgb
  ) / 4.0;
  gl_FragColor = vec4(clamp(c.rgb + (c.rgb - around) * uAmount, 0.0, 1.0), c.a);
}
`;

const BLUR = `
uniform vec2 uDir;
uniform float uSigma;
uniform float uRadius;

void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec2 step = uDir / uSize;
  vec4 c = texture2D(uTex, uv);
  vec4 acc = vec4(c.rgb * c.a, c.a);
  float wsum = 1.0;
  for (int i = 1; i <= ${MAX_BLUR_TAPS}; i++) {
    float fi = float(i);
    if (fi > uRadius) break;
    float w = exp(-fi * fi / (2.0 * uSigma * uSigma));
    vec4 s1 = texture2D(uTex, uv + step * fi);
    vec4 s2 = texture2D(uTex, uv - step * fi);
    acc += w * (vec4(s1.rgb * s1.a, s1.a) + vec4(s2.rgb * s2.a, s2.a));
    wsum += 2.0 * w;
  }
  acc /= wsum;
  gl_FragColor = vec4(acc.a > 0.0 ? acc.rgb / acc.a : vec3(0.0), acc.a);
}
`;

const PIXELATE = `
uniform vec2 uOrigin;
uniform float uBlock;

void main() {
  vec2 fc = gl_FragCoord.xy;
  vec2 gp = vec2(uOrigin.x + floor(fc.x), uOrigin.y + uSize.y - 1.0 - floor(fc.y));
  vec2 start = floor(gp / uBlock) * uBlock - uOrigin;
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 4; i++) {
    for (int j = 0; j < 4; j++) {
      vec2 p = start + (vec2(float(i), float(j)) + 0.5) * 0.25 * uBlock;
      vec4 s = texture2D(uTex, vec2(p.x / uSize.x, 1.0 - p.y / uSize.y));
      acc += vec4(s.rgb * s.a, s.a);
    }
  }
  acc /= 16.0;
  gl_FragColor = vec4(acc.a > 0.0 ? acc.rgb / acc.a : vec3(0.0), acc.a);
}
`;

const EMBOSS = `
float lum(vec2 uv, vec2 o) {
  return dot(texture2D(uTex, uv + o / uSize).rgb, vec3(0.2126, 0.7152, 0.0722)) * 255.0;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec4 c = texture2D(uTex, uv);
  float tl = lum(uv, vec2(-1.0, 1.0));
  float tc = lum(uv, vec2(0.0, 1.0));
  float tr = lum(uv, vec2(1.0, 1.0));
  float ml = lum(uv, vec2(-1.0, 0.0));
  float mr = lum(uv, vec2(1.0, 0.0));
  float bl = lum(uv, vec2(-1.0, -1.0));
  float bc = lum(uv, vec2(0.0, -1.0));
  float br = lum(uv, vec2(1.0, -1.0));
  float sx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
  float sy = (bl + 2.0 * bc + br) - (tl + 2.0 * tc + tr);
  float r = 0.70710678 * sx - 0.70710678 * sy;
  float g = clamp(127.5 + r * 0.62745098, 0.0, 255.0) / 255.0;
  gl_FragColor = vec4(vec3(g), c.a);
}
`;

type ProgramName = 'color' | 'sharpen' | 'blur' | 'pixelate' | 'emboss';

const SOURCES: Record<ProgramName, string> = {
  color: COLOR,
  sharpen: SHARPEN,
  blur: BLUR,
  pixelate: PIXELATE,
  emboss: EMBOSS,
};

interface Program {
  handle: WebGLProgram;
  uniforms: Map<string, WebGLUniformLocation | null>;
}

interface CachedTexture {
  key: object;
  version: number;
  width: number;
  height: number;
  texture: WebGLTexture;
}

interface Target {
  texture: WebGLTexture;
  width: number;
  height: number;
}

export interface GpuParams {
  adj: Adjustments;
  originX: number;
  originY: number;
  fullWidth: number;
  fullHeight: number;
  shapeWidth: number;
  shapeHeight: number;
}

const TEXTURE_CACHE = 4;
const TILE_CAP = 4096;

export class GpuRenderer {
  readonly canvas: HTMLCanvasElement;
  readonly gl: GL;
  readonly maxSize: number;
  private programs = new Map<ProgramName, Program>();
  private textures: CachedTexture[] = [];
  private targets: Target[] = [];
  private framebuffer: WebGLFramebuffer;
  private buffer: WebGLBuffer;

  constructor(canvas: HTMLCanvasElement, gl: GL) {
    this.canvas = canvas;
    this.gl = gl;
    const viewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
    this.maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, viewport[0], viewport[1], 16384);
    const framebuffer = gl.createFramebuffer();
    const buffer = gl.createBuffer();
    if (!framebuffer || !buffer) {
      throw new Error('GPU resources are not available');
    }

    this.framebuffer = framebuffer;
    this.buffer = buffer;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    this.program('color');
  }

  get tileSize(): number {
    return Math.min(this.maxSize, TILE_CAP);
  }

  private compile(type: number, source: string): WebGLShader {
    const { gl } = this;
    const shader = gl.createShader(type);
    if (!shader) {
      throw new Error('Cannot create shader');
    }

    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(log ?? 'Shader compile failed');
    }

    return shader;
  }

  private fragment(body: string): WebGLShader {
    try {
      return this.compile(this.gl.FRAGMENT_SHADER, `precision highp float;\n${HEADER}${body}`);
    } catch {
      return this.compile(this.gl.FRAGMENT_SHADER, `precision mediump float;\n${HEADER}${body}`);
    }
  }

  private program(name: ProgramName): Program {
    const existing = this.programs.get(name);
    if (existing) {
      return existing;
    }

    const { gl } = this;
    const handle = gl.createProgram();
    if (!handle) {
      throw new Error('Cannot create program');
    }

    const vertex = this.compile(gl.VERTEX_SHADER, VERTEX);
    const fragment = this.fragment(SOURCES[name]);
    gl.attachShader(handle, vertex);
    gl.attachShader(handle, fragment);
    gl.bindAttribLocation(handle, 0, 'aPos');
    gl.linkProgram(handle);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(handle);
      gl.deleteProgram(handle);
      throw new Error(log ?? 'Program link failed');
    }

    const program = { handle, uniforms: new Map() };
    this.programs.set(name, program);

    return program;
  }

  private activate(handle: WebGLProgram): void {
    const select = this.gl.useProgram;
    select.call(this.gl, handle);
  }

  private uniform(program: Program, name: string): WebGLUniformLocation | null {
    if (!program.uniforms.has(name)) {
      program.uniforms.set(name, this.gl.getUniformLocation(program.handle, name));
    }
    return program.uniforms.get(name) ?? null;
  }

  private createTexture(width: number, height: number): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    if (!texture) {
      throw new Error('Cannot create texture');
    }

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (width > 0) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }

    return texture;
  }

  private upload(source: HTMLCanvasElement, key: object | null, version: number): CachedTexture {
    const { gl } = this;
    if (key) {
      const index = this.textures.findIndex((item) => item.key === key);
      if (index >= 0) {
        const item = this.textures[index];
        if (item.version === version && item.width === source.width && item.height === source.height) {
          this.textures.splice(index, 1);
          this.textures.push(item);

          return item;
        }

        gl.deleteTexture(item.texture);
        this.textures.splice(index, 1);
      }
    }

    const texture = this.createTexture(0, 0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    const item: CachedTexture = {
      key: key ?? {},
      version,
      width: source.width,
      height: source.height,
      texture,
    };
    if (key) {
      this.textures.push(item);
      while (this.textures.length > TEXTURE_CACHE) {
        const old = this.textures.shift();
        if (old) {
          gl.deleteTexture(old.texture);
        }
      }
    }

    return item;
  }

  private target(index: number, width: number, height: number): Target {
    const { gl } = this;
    const existing = this.targets[index];
    if (existing && existing.width === width && existing.height === height) {
      return existing;
    }

    if (existing) {
      gl.deleteTexture(existing.texture);
    }
    const next = { texture: this.createTexture(width, height), width, height };
    this.targets[index] = next;

    return next;
  }

  private setColor(program: Program, params: GpuParams, stages: ColorStages): void {
    const { gl } = this;
    const { adj } = params;
    const set1 = (name: string, value: number) => gl.uniform1f(this.uniform(program, name), value);
    const set2 = (name: string, x: number, y: number) => gl.uniform2f(this.uniform(program, name), x, y);

    set2('uOrigin', params.originX, params.originY);
    set2('uFull', params.fullWidth, params.fullHeight);
    set2('uShape', params.shapeWidth, params.shapeHeight);

    set1('uTone', stages.tone ? 1 : 0);
    const levelsOn =
      adj.levelsBlack !== ADJUSTMENT_DEFAULTS.levelsBlack ||
      adj.levelsWhite !== ADJUSTMENT_DEFAULTS.levelsWhite ||
      adj.gamma !== ADJUSTMENT_DEFAULTS.gamma;
    const black = adj.levelsBlack / 255;
    const white = Math.max(adj.levelsWhite, adj.levelsBlack + 1) / 255;
    gl.uniform4f(
      this.uniform(program, 'uLevels'),
      black,
      1 / (white - black),
      1 / Math.max(0.01, adj.gamma / 100),
      levelsOn ? 1 : 0,
    );
    set1('uExposure', 2 ** (adj.exposure / 50));
    set1('uBright', adj.brightness / 100);
    set1('uContrast', ((adj.contrast + 100) / 100) ** 2);
    set2('uHS', ((adj.highlights / 100) * 70) / 255, ((adj.shadows / 100) * 70) / 255);
    const hslOn = adj.hue !== 0 || adj.saturation !== 0;
    set1('uHSLOn', hslOn ? 1 : 0);
    gl.uniformMatrix3fv(
      this.uniform(program, 'uHSL'),
      false,
      new Float32Array(hslMatrix(adj.hue, saturationFactor(adj.saturation))),
    );
    set1('uVibrance', adj.vibrance / 100);
    gl.uniform3f(
      this.uniform(program, 'uShift'),
      (adj.temperature * 0.5 + adj.tint * 0.25) / 255,
      (-adj.tint * 0.5) / 255,
      (-adj.temperature * 0.5 + adj.tint * 0.25) / 255,
    );

    set1('uFx1', stages.fx1 ? 1 : 0);
    set1('uNoise', adj.noise / 100);
    set1('uVignette', Math.min(100, Math.max(0, adj.vignette)) / 100);

    set1('uFx2', stages.fx2 ? 1 : 0);
    const has = (id: Adjustments['effects'][number]) => (stages.fx2 && adj.effects.includes(id) ? 1 : 0);
    gl.uniform4f(this.uniform(program, 'uFlags'), has('grayscale'), has('sepia'), has('invert'), has('solarize'));
    set1('uPoster', has('posterize') ? Math.round(0.3 * 254) + 1 : 0);
    set1('uThr', stages.thr ? 1 : 0);
  }

  render(
    source: HTMLCanvasElement,
    key: object | null,
    version: number,
    params: GpuParams,
    plan: PlanOp[],
  ): HTMLCanvasElement {
    const { gl } = this;
    const width = source.width;
    const height = source.height;
    if (width > this.maxSize || height > this.maxSize) {
      throw new Error('Image is too large for the GPU');
    }
    if (gl.isContextLost()) {
      throw new Error('GPU context lost');
    }

    const input = this.upload(source, key, version);
    const ops: PlanOp[] = plan.length
      ? plan
      : [{ kind: 'color', stages: { tone: false, fx1: false, fx2: false, thr: false } }];

    if (this.canvas.width !== width) {
      this.canvas.width = width;
    }
    if (this.canvas.height !== height) {
      this.canvas.height = height;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.viewport(0, 0, width, height);

    let current = input.texture;
    let ping = 0;
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      const last = i === ops.length - 1;
      if (last) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      } else {
        const target = this.target(ping, width, height);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0);
      }

      const program = this.program(op.kind);
      this.activate(program.handle);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, current);
      gl.uniform1i(this.uniform(program, 'uTex'), 0);
      gl.uniform2f(this.uniform(program, 'uSize'), width, height);

      if (op.kind === 'color') {
        this.setColor(program, params, op.stages);
      } else if (op.kind === 'sharpen') {
        gl.uniform1f(this.uniform(program, 'uAmount'), op.amount);
      } else if (op.kind === 'blur') {
        gl.uniform2f(this.uniform(program, 'uDir'), op.horizontal ? 1 : 0, op.horizontal ? 0 : 1);
        gl.uniform1f(this.uniform(program, 'uSigma'), op.sigma);
        gl.uniform1f(this.uniform(program, 'uRadius'), Math.min(MAX_BLUR_TAPS, Math.ceil(op.sigma * 3)));
      } else if (op.kind === 'pixelate') {
        gl.uniform2f(this.uniform(program, 'uOrigin'), params.originX, params.originY);
        gl.uniform1f(this.uniform(program, 'uBlock'), op.block);
      }

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (!last) {
        current = this.targets[ping].texture;
        ping = 1 - ping;
      }
    }

    if (!key) {
      gl.deleteTexture(input.texture);
    }

    return this.canvas;
  }

  dispose(): void {
    const { gl } = this;
    for (const item of this.textures) gl.deleteTexture(item.texture);
    for (const target of this.targets)
      if (target) {
        gl.deleteTexture(target.texture);
      }
    this.textures = [];
    this.targets = [];
  }
}

let instance: GpuRenderer | null = null;
let unavailable = false;

export function getGpu(): GpuRenderer | null {
  if (unavailable) {
    return null;
  }
  if (instance && !instance.gl.isContextLost()) {
    return instance;
  }

  instance = null;

  try {
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 16;
    const attributes: WebGLContextAttributes = {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    };

    const gl =
      (canvas.getContext('webgl2', attributes) as GL | null) ?? (canvas.getContext('webgl', attributes) as GL | null);
    if (!gl) {
      unavailable = true;
      return null;
    }

    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      instance = null;
    });
    instance = new GpuRenderer(canvas, gl);

    return instance;
  } catch {
    unavailable = true;
    return null;
  }
}

function copyInto(out: HTMLCanvasElement, from: HTMLCanvasElement): void {
  if (out.width !== from.width) {
    out.width = from.width;
  }
  if (out.height !== from.height) {
    out.height = from.height;
  }
  const ctx = context2d(out);
  ctx.globalCompositeOperation = 'copy';
  ctx.drawImage(from, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
}

export function renderAdjustedGpu(
  source: HTMLCanvasElement,
  version: number,
  adj: Adjustments,
  fullWidth: number,
  fullHeight: number,
  out: HTMLCanvasElement,
): HTMLCanvasElement | null {
  const gpu = getGpu();
  if (!gpu) {
    return null;
  }

  try {
    const scale = source.width / fullWidth;
    const plan = buildPlan(adj, scale);
    const result = gpu.render(
      source,
      source,
      version,
      {
        adj,
        originX: 0,
        originY: 0,
        fullWidth: source.width,
        fullHeight: source.height,
        shapeWidth: fullWidth,
        shapeHeight: fullHeight,
      },
      plan,
    );
    copyInto(out, result);

    return out;
  } catch {
    return null;
  }
}

export function renderAdjustedTiled(raster: HTMLCanvasElement, adj: Adjustments): HTMLCanvasElement | null {
  const gpu = getGpu();
  if (!gpu) {
    return null;
  }

  try {
    const width = raster.width;
    const height = raster.height;
    const plan = buildPlan(adj, 1);
    const tile = gpu.tileSize;
    const out = createCanvas(width, height);
    const base: GpuParams = {
      adj,
      originX: 0,
      originY: 0,
      fullWidth: width,
      fullHeight: height,
      shapeWidth: width,
      shapeHeight: height,
    };
    if (width <= tile && height <= tile) {
      copyInto(out, gpu.render(raster, null, 0, base, plan));
      return out;
    }

    const block = Math.ceil(planBlock(plan));
    let margin = planMargin(plan) + 2;
    if (block > 1) {
      margin = Math.ceil(margin / block) * block;
    }
    let step = tile - margin * 2;
    if (block > 1) {
      step = Math.floor(step / block) * block;
    }
    if (step < 256) {
      return null;
    }

    const scratch = createCanvas(1, 1);
    const sctx = context2d(scratch);
    const ctx = context2d(out);
    for (let cy = 0; cy < height; cy += step) {
      for (let cx = 0; cx < width; cx += step) {
        const cw = Math.min(step, width - cx);
        const ch = Math.min(step, height - cy);
        const rx = Math.max(0, cx - margin);
        const ry = Math.max(0, cy - margin);
        const rw = Math.min(width, cx + cw + margin) - rx;
        const rh = Math.min(height, cy + ch + margin) - ry;
        scratch.width = rw;
        scratch.height = rh;
        sctx.globalCompositeOperation = 'copy';
        sctx.drawImage(raster, rx, ry, rw, rh, 0, 0, rw, rh);
        const result = gpu.render(scratch, null, 0, { ...base, originX: rx, originY: ry }, plan);
        ctx.drawImage(result, cx - rx, cy - ry, cw, ch, cx, cy, cw, ch);
      }
    }

    scratch.width = 1;
    scratch.height = 1;

    return out;
  } catch {
    return null;
  }
}
