export interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
  stretch: number;
  stretchSpeed: number;
  lean: number;
  leanSpeed: number;
}

export const AT_REST: Body = { x: 0, y: 0, vx: 0, vy: 0, stretch: 0, stretchSpeed: 0, lean: 0, leanSpeed: 0 };

export interface Track {
  states: Float32Array;
  steps: number;
  release: number;
}

export interface LineWord {
  start: Body;
  hold: { x: number; y: number } | null;
  x: number;
  width: number;
  gapToNext: number | null;
}

export const STEP_MS = 2;
const FIELDS = 8;
const MAX_MS = 1400;
const FREQUENCY = 0.017;
const DAMPING = 0.72;
const TRANSFER = 0.85;
const REACH = 2.5;
const STAGGER_MS = 24;
const GUARD = 0.75;
const STRETCH_FREQUENCY = 0.04;
const STRETCH_DAMPING = 0.32;
const STRETCH_PER_SPEED = 0.3;
const MAX_STRETCH = 0.12;
const MAX_SQUASH = 0.12;
const HIT_SQUASH = 0.35;
const LEAN_FREQUENCY = 0.032;
const LEAN_DAMPING = 0.3;
const LEAN_PER_ACCELERATION = 380;
const LEAN_PER_HIT = 5;
const MAX_LEAN = 4;
const MAX_WAIT_MS = 240;

const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));

const spring = (offset: number, speed: number, frequency: number, damping: number) =>
  -frequency * frequency * offset - 2 * damping * frequency * speed;

const settled = (body: Body) =>
  Math.abs(body.x) < 0.25 &&
  Math.abs(body.y) < 0.25 &&
  Math.abs(body.vx) < 0.004 &&
  Math.abs(body.vy) < 0.004 &&
  Math.abs(body.stretch) < 0.004 &&
  Math.abs(body.lean) < 0.15;

const field = (track: Track, ms: number, index: number) =>
  track.states[Math.min(track.steps - 1, Math.max(0, Math.floor(ms / STEP_MS))) * FIELDS + index];

export const spaceBetween = (left: LineWord, leftBody: Body, right: LineWord, rightBody: Body) =>
  right.x +
  right.width / 2 +
  rightBody.x -
  (right.width * (1 + rightBody.stretch)) / 2 -
  (left.x + left.width / 2 + leftBody.x + (left.width * (1 + leftBody.stretch)) / 2);

function simulateWord(word: LineWord, right: { word: LineWord; track: Track } | null): Track {
  const body = { ...word.start };
  const states = new Float32Array((MAX_MS / STEP_MS + 1) * FIELDS);
  const free = !word.hold || !right || (Math.abs(word.hold.x) < 0.5 && Math.abs(word.hold.y) < 0.5);
  let release = free ? 0 : MAX_WAIT_MS;
  let released = free;
  const ahead = { ...AT_REST };
  let steps = 0;
  for (let t = 0; t <= MAX_MS; t += STEP_MS) {
    let space = Number.POSITIVE_INFINITY;
    if (right) {
      ahead.x = field(right.track, t, 0);
      ahead.vx = field(right.track, t, 2);
      ahead.stretch = field(right.track, t, 4);
      space = spaceBetween(word, body, right.word, ahead);
    }

    const gap = word.gapToNext ?? 0;
    const reached = right && t >= right.track.release + STAGGER_MS && space < gap * REACH;
    if (!released && (reached || t >= MAX_WAIT_MS)) {
      released = true;
      release = t;
      const shove = right ? Math.min(0, ahead.vx - body.vx) * TRANSFER : 0;
      body.vx += shove;
      body.stretchSpeed -= Math.abs(shove) * HIT_SQUASH * STRETCH_FREQUENCY;
      body.leanSpeed += shove * LEAN_PER_HIT * LEAN_FREQUENCY;
    }

    const hold = released ? null : word.hold;
    const ax = spring(body.x - (hold?.x ?? 0), body.vx, FREQUENCY, DAMPING);
    const ay = spring(body.y - (hold?.y ?? 0), body.vy, FREQUENCY, DAMPING);
    body.vx += ax * STEP_MS;
    body.vy += ay * STEP_MS;
    if (right && space < gap * GUARD && body.vx > ahead.vx) {
      body.vx = ahead.vx;
    }
    body.x += body.vx * STEP_MS;
    if (right) {
      const crowding = gap * GUARD - spaceBetween(word, body, right.word, ahead);
      if (crowding > 0) {
        body.x -= crowding;
      }
    }

    body.y += body.vy * STEP_MS;

    let room = MAX_STRETCH;
    if (right) {
      const unstretched = spaceBetween(word, { ...body, stretch: 0 }, right.word, ahead);
      room = Math.max(0, Math.min(MAX_STRETCH, (2 * (unstretched - gap * GUARD)) / word.width));
    }

    const stretchTarget = Math.min(room, Math.abs(body.vx) * STRETCH_PER_SPEED);
    body.stretchSpeed +=
      spring(body.stretch - stretchTarget, body.stretchSpeed, STRETCH_FREQUENCY, STRETCH_DAMPING) * STEP_MS;
    body.stretch = Math.max(-MAX_SQUASH, Math.min(room, body.stretch + body.stretchSpeed * STEP_MS));
    const leanDrive = ax * LEAN_PER_ACCELERATION * LEAN_FREQUENCY * LEAN_FREQUENCY;
    body.leanSpeed += (spring(body.lean, body.leanSpeed, LEAN_FREQUENCY, LEAN_DAMPING) + leanDrive) * STEP_MS;
    body.lean = clamp(body.lean + body.leanSpeed * STEP_MS, MAX_LEAN);

    states.set(
      [body.x, body.y, body.vx, body.vy, body.stretch, body.stretchSpeed, body.lean, body.leanSpeed],
      steps * FIELDS,
    );
    steps++;
    if (released && settled(body) && (!right || t >= trackLength(right.track))) {
      break;
    }
  }

  return { states: states.subarray(0, steps * FIELDS), steps, release };
}

export function simulateLine(words: LineWord[]): Track[] {
  const tracks: Track[] = [];
  for (let i = words.length - 1; i >= 0; i--) {
    const right =
      words[i].gapToNext !== null && i + 1 < words.length ? { word: words[i + 1], track: tracks[i + 1] } : null;
    tracks[i] = simulateWord(words[i], right);
  }

  return tracks;
}

export function bodyAt(track: Track, ms: number): Body {
  const step = Math.floor(ms / STEP_MS);
  if (step >= track.steps || step < 0) {
    return { ...AT_REST };
  }

  const s = track.states.subarray(step * FIELDS, step * FIELDS + FIELDS);
  return {
    x: s[0],
    y: s[1],
    vx: s[2],
    vy: s[3],
    stretch: s[4],
    stretchSpeed: s[5],
    lean: s[6],
    leanSpeed: s[7],
  };
}

export function moves(track: Track): boolean {
  for (let step = 0; step < track.steps; step++) {
    const s = track.states.subarray(step * FIELDS, step * FIELDS + FIELDS);
    if (Math.abs(s[0]) > 0.25 || Math.abs(s[1]) > 0.25 || Math.abs(s[4]) > 0.004 || Math.abs(s[6]) > 0.15) {
      return true;
    }
  }

  return false;
}

export const trackLength = (track: Track) => (track.steps - 1) * STEP_MS;

const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

const FADE_IN_MS = 110;

const frameAt = (track: Track, step: number, length: number, opacityFrom?: number): Keyframe => {
  const s = track.states.subarray(step * FIELDS, step * FIELDS + FIELDS);
  const scaleX = 1 + s[4];
  const scaleY = 1 - s[4] * 0.45;
  const frame: Keyframe = {
    offset: length ? Math.min(1, (step * STEP_MS) / length) : 1,
    transform: `translate(${round(s[0])}px, ${round(s[1])}px) skewX(${round(s[6])}deg) scale(${round(scaleX, 3)}, ${round(scaleY, 3)})`,
  };
  if (opacityFrom !== undefined) {
    frame.opacity = round(Math.min(1, opacityFrom + (step * STEP_MS) / FADE_IN_MS), 3);
  }

  return frame;
};

export function trackFrames(track: Track, opacityFrom?: number): Keyframe[] {
  const length = trackLength(track);
  const every = Math.max(1, Math.round(16 / STEP_MS));
  const frames: Keyframe[] = [];
  for (let step = 0; step < track.steps; step += every) frames.push(frameAt(track, step, length, opacityFrom));
  if ((track.steps - 1) % every) {
    frames.push(frameAt(track, track.steps - 1, length, opacityFrom));
  }
  const end = frames[frames.length - 1];
  end.transform = 'translate(0px, 0px) skewX(0deg) scale(1, 1)';
  if (opacityFrom !== undefined) {
    end.opacity = 1;
  }

  return frames;
}

export const entering = (distance: number, speed: number): Body => ({ ...AT_REST, x: distance, vx: -speed });
