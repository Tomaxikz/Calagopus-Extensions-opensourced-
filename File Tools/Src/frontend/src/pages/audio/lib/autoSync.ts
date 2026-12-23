export interface VocalEnvelope {
  values: Float32Array;
  hop: number;
  duration: number;
}

const sectionPattern = /^\s*[[(]([^\])]{1,40})[\])]\s*$/;
const breakSectionPattern = /instrumental|solo|interlude|break|intro|outro|bridge instrumental|drop/i;
const SECTION_BREAK_SECONDS = 6;
const SNAP_WINDOW_SECONDS = 1.5;

export function syllableCount(text: string) {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  let total = 0;
  for (const word of words) {
    const groups = word.match(/[aeiouyáéíóúýäëïöüàèìòùâêîôûåæøœ]+/g);
    total += groups?.length ?? 1;
  }

  return total;
}

function percentile(values: Float32Array, fraction: number) {
  const sorted = Float32Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * fraction)))] ?? 0;
}

function smooth(values: Float32Array, radius: number) {
  const out = new Float32Array(values.length);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < values.length + radius; i++) {
    if (i < values.length) {
      sum += values[i];
      count++;
    }
    if (i - 2 * radius - 1 >= 0) {
      sum -= values[i - 2 * radius - 1];
      count--;
    }

    const center = i - radius;
    if (center >= 0 && center < values.length) {
      out[center] = sum / count;
    }
  }

  return out;
}

export function findActiveSpan(envelope: VocalEnvelope): [number, number] {
  const { values, hop, duration } = envelope;
  if (!values.length) {
    return [0, duration];
  }

  const smoothed = smooth(values, Math.max(1, Math.round(0.5 / hop)));
  const threshold = percentile(smoothed, 0.9) * 0.3;
  const sustain = Math.max(1, Math.round(1 / hop));

  let start = 0;
  for (let i = 0, run = 0; i < smoothed.length; i++) {
    run = smoothed[i] >= threshold ? run + 1 : 0;
    if (run >= sustain) {
      start = (i - sustain + 1) * hop;
      break;
    }
  }

  let end = duration;
  for (let i = smoothed.length - 1, run = 0; i >= 0; i--) {
    run = smoothed[i] >= threshold ? run + 1 : 0;
    if (run >= sustain) {
      end = (i + sustain) * hop;
      break;
    }
  }

  return end - start > 5 ? [start, Math.min(duration, end)] : [0, duration];
}

function snapToValley(envelope: VocalEnvelope, smoothed: Float32Array, time: number, min: number, max: number) {
  const { hop } = envelope;
  const from = Math.max(Math.ceil(min / hop), Math.floor((time - SNAP_WINDOW_SECONDS) / hop));
  const to = Math.min(Math.floor(max / hop), Math.ceil((time + SNAP_WINDOW_SECONDS) / hop), smoothed.length - 1);
  if (to <= from) {
    return time;
  }

  let best = Math.round(time / hop);
  let bestScore = Infinity;
  for (let i = from; i <= to; i++) {
    const distance = Math.abs(i * hop - time) / SNAP_WINDOW_SECONDS;
    const score = smoothed[i] * (1 + distance * 0.6);
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }

  return best * hop;
}

function lineWeights(lines: string[]) {
  return lines.map((line) => {
    const section = line.match(sectionPattern);
    if (section) {
      return breakSectionPattern.test(section[1]) ? -1 : 0;
    }
    if (!line.trim()) {
      return 0;
    }

    return syllableCount(line) + 2;
  });
}

export function spreadLyricTimings(lines: string[], envelope: VocalEnvelope): number[] {
  const [start, end] = findActiveSpan(envelope);
  const weights = lineWeights(lines);

  const lyricWeight = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
  const breakCount = weights.filter((weight) => weight < 0).length;
  const span = Math.max(1, end - start);
  const breakSeconds = Math.min(SECTION_BREAK_SECONDS, (span * 0.4) / Math.max(1, breakCount));
  const secondsPerWeight = lyricWeight ? Math.max(0, span - breakSeconds * breakCount) / lyricWeight : 0;

  const leadingBreak = weights[0] === -1 || (weights[0] === 0 && weights[1] === -1);
  let cursor = leadingBreak ? Math.max(0, start - breakSeconds) : start;
  const raw = weights.map((weight) => {
    const time = cursor;
    cursor += weight < 0 ? breakSeconds : weight * secondsPerWeight;

    return time;
  });

  const smoothed = smooth(envelope.values, Math.max(1, Math.round(0.15 / envelope.hop)));
  const timings: number[] = [];
  let previous = 0;
  for (let i = 0; i < raw.length; i++) {
    const next = i + 1 < raw.length ? raw[i + 1] : end;
    const snapped = weights[i] > 0 ? snapToValley(envelope, smoothed, raw[i], previous + 0.4, next - 0.4) : raw[i];
    previous = Math.max(previous, snapped);
    timings.push(previous);
  }

  for (let i = timings.length - 2; i >= 0; i--) {
    if (weights[i] === 0) {
      timings[i] = timings[i + 1];
    }
  }

  return timings.map((time) => Math.round(time * 100) / 100);
}

export interface Phrase {
  start: number;
  end: number;
}

export function detectPhrases(envelope: VocalEnvelope): Phrase[] {
  const { hop } = envelope;
  const [spanStart, spanEnd] = findActiveSpan(envelope);
  const smoothed = smooth(envelope.values, Math.max(1, Math.round(0.08 / hop)));
  const from = Math.floor(spanStart / hop);
  const to = Math.min(smoothed.length, Math.ceil(spanEnd / hop));
  const inSpan = smoothed.subarray(from, to);
  if (!inSpan.length) {
    return [];
  }

  const floor = percentile(inSpan, 0.1);
  const peak = percentile(inSpan, 0.9);
  if (peak - floor < peak * 0.15) {
    return [];
  }

  const threshold = floor + (peak - floor) * 0.4;

  const raw: Phrase[] = [];
  let open = -1;
  for (let i = from; i <= to; i++) {
    const above = i < to && smoothed[i] >= threshold;
    if (above && open < 0) {
      open = i;
    }
    if (!above && open >= 0) {
      raw.push({ start: open * hop, end: i * hop });
      open = -1;
    }
  }

  const merged: Phrase[] = [];
  for (const phrase of raw) {
    const last = merged[merged.length - 1];
    if (last && phrase.start - last.end < 0.25) {
      last.end = phrase.end;
    } else {
      merged.push({ ...phrase });
    }
  }

  return merged.filter((phrase) => phrase.end - phrase.start >= 0.35);
}

function splitLongest(phrases: Phrase[], envelope: VocalEnvelope, smoothed: Float32Array) {
  let index = -1;
  let longest = 0;
  phrases.forEach((phrase, i) => {
    if (phrase.end - phrase.start > longest) {
      longest = phrase.end - phrase.start;
      index = i;
    }
  });
  if (index < 0 || longest < 1.2) {
    return false;
  }

  const phrase = phrases[index];
  const from = Math.ceil((phrase.start + 0.5) / envelope.hop);
  const to = Math.floor((phrase.end - 0.5) / envelope.hop);
  let best = Math.round((phrase.start + phrase.end) / 2 / envelope.hop);
  for (let i = from; i <= to; i++)
    if (smoothed[i] < smoothed[best]) {
      best = i;
    }
  const cut = best * envelope.hop;
  phrases.splice(index, 1, { start: phrase.start, end: cut }, { start: cut, end: phrase.end });

  return true;
}

const MAX_PHRASES_PER_LINE = 4;
const SKIP_PENALTY = 1.2;

export function alignLinesToPhrases(weights: number[], phrases: Phrase[]): number[] | null {
  const n = weights.length;
  const m = phrases.length;
  if (!n || m < n) {
    return null;
  }

  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const totalDuration = phrases.reduce((sum, phrase) => sum + (phrase.end - phrase.start), 0);
  const rate = totalDuration / totalWeight;
  const meanDuration = totalDuration / m;

  const cost = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity));
  const choice = Array.from({ length: n + 1 }, () => new Int32Array(m + 1).fill(-1));
  cost[0][0] = 0;
  for (let j = 1; j <= m; j++) {
    cost[0][j] =
      cost[0][j - 1] + SKIP_PENALTY * Math.min(2, (phrases[j - 1].end - phrases[j - 1].start) / meanDuration);
    choice[0][j] = j - 1;
  }

  for (let i = 1; i <= n; i++) {
    const expected = weights[i - 1] * rate;
    for (let j = 1; j <= m; j++) {
      const skipped =
        cost[i][j - 1] + SKIP_PENALTY * Math.min(2, (phrases[j - 1].end - phrases[j - 1].start) / meanDuration);
      if (skipped < cost[i][j]) {
        cost[i][j] = skipped;
        choice[i][j] = -(j - 1) - 2;
      }

      for (let k = 1; k <= MAX_PHRASES_PER_LINE && j - k >= 0; k++) {
        const previous = cost[i - 1][j - k];
        if (!Number.isFinite(previous)) {
          continue;
        }

        const duration = phrases[j - 1].end - phrases[j - k].start;
        const ratio = Math.log(Math.max(0.05, duration) / Math.max(0.05, expected));
        const total = previous + ratio * ratio + 0.25 * (k - 1);
        if (total < cost[i][j]) {
          cost[i][j] = total;
          choice[i][j] = j - k;
        }
      }
    }
  }

  let bestEnd = -1;
  let bestCost = Infinity;
  for (let j = n; j <= m; j++) {
    let tail = 0;
    for (let t = j; t < m; t++) tail += SKIP_PENALTY * Math.min(2, (phrases[t].end - phrases[t].start) / meanDuration);
    if (cost[n][j] + tail < bestCost) {
      bestCost = cost[n][j] + tail;
      bestEnd = j;
    }
  }
  if (bestEnd < 0) {
    return null;
  }

  const starts: number[] = [];
  let i = n;
  let j = bestEnd;
  while (i > 0 && j > 0) {
    const from = choice[i][j];
    if (from <= -2) {
      j = -from - 2;
      continue;
    }

    starts[i - 1] = phrases[from].start;
    i--;
    j = from;
  }

  return i === 0 ? starts : null;
}

export function estimateLyricTimings(lines: string[], envelope: VocalEnvelope): number[] {
  const weights = lineWeights(lines);
  const lyricIndexes = weights.map((weight, index) => (weight > 0 ? index : -1)).filter((index) => index >= 0);
  const phrases = detectPhrases(envelope);
  const smoothed = smooth(envelope.values, Math.max(1, Math.round(0.08 / envelope.hop)));
  for (let guard = 0; phrases.length && phrases.length < lyricIndexes.length && guard < 400; guard++) {
    if (!splitLongest(phrases, envelope, smoothed)) {
      break;
    }
  }

  const starts = alignLinesToPhrases(
    lyricIndexes.map((index) => weights[index]),
    phrases,
  );
  if (!starts) {
    return spreadLyricTimings(lines, envelope);
  }

  const timings = lines.map(() => Number.NaN);
  lyricIndexes.forEach((lineIndex, i) => {
    timings[lineIndex] = starts[i];
  });
  for (let i = lines.length - 1; i >= 0; i--) {
    if (weights[i] === 0) {
      timings[i] = i + 1 < lines.length ? timings[i + 1] : envelope.duration;
    }
  }

  for (let i = 0; i < lines.length; i++) {
    if (weights[i] < 0) {
      const previous = i > 0 ? timings[i - 1] : Number.NaN;
      const next = timings.slice(i + 1).find((time) => Number.isFinite(time)) ?? envelope.duration;
      timings[i] = Number.isFinite(previous)
        ? Math.min(next, previous + 0.5)
        : Math.max(0, next - SECTION_BREAK_SECONDS);
    }
  }

  for (let i = lines.length - 1; i >= 0; i--) {
    if (!Number.isFinite(timings[i])) {
      timings[i] = i + 1 < lines.length ? timings[i + 1] : envelope.duration;
    }
  }

  for (let i = 1; i < timings.length; i++) timings[i] = Math.max(timings[i], timings[i - 1]);

  return timings.map((time) => Math.round(time * 100) / 100);
}

export async function computeVocalEnvelope(blob: Blob, hop = 0.05): Promise<VocalEnvelope> {
  const sampleRate = 16000;
  const decoder = new OfflineAudioContext(1, 1, sampleRate);
  const decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
  const length = Math.ceil(decoded.duration * sampleRate);
  const context = new OfflineAudioContext(1, length, sampleRate);
  const source = context.createBufferSource();
  source.buffer = decoded;
  const highpass = context.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 300;
  const lowpass = context.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 3400;
  source.connect(highpass);
  highpass.connect(lowpass);
  lowpass.connect(context.destination);
  source.start();
  const rendered = await context.startRendering();
  const data = rendered.getChannelData(0);
  const frame = Math.max(1, Math.round(hop * sampleRate));
  const values = new Float32Array(Math.ceil(data.length / frame));
  for (let i = 0; i < values.length; i++) {
    let sum = 0;
    const from = i * frame;
    const to = Math.min(data.length, from + frame);
    for (let j = from; j < to; j++) sum += data[j] * data[j];
    values[i] = Math.sqrt(sum / Math.max(1, to - from));
  }

  return { values, hop: frame / sampleRate, duration: decoded.duration };
}
