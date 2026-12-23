import { seededRandom } from './seededRandom.ts';

export const SONG_RATE = 22050;

export interface SyntheticSong {
  left: Float32Array;
  right: Float32Array;
  lines: { text: string; starts: number[] }[];
  notes: number[];
}

const SYLLABLES = ['ba', 'ko', 'ri', 'tu', 'na', 'lo', 'mi', 'su', 'da', 'ro'];
const VOWELS: [number, number][] = [
  [730, 1090],
  [530, 1840],
  [270, 2290],
  [570, 840],
  [300, 870],
];

const CHORDS = [
  [57, 60, 64],
  [53, 57, 60],
  [55, 59, 62],
  [52, 55, 59],
];

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

export interface SongOptions {
  seed?: number;
  lines?: number;
  vocalDb?: number;
  pace?: number;
  melisma?: number;
  leadDb?: number;
}

export function syntheticSong({
  seed = 7,
  lines = 6,
  vocalDb = 0,
  pace = 0.24,
  melisma = 0,
  leadDb,
}: SongOptions = {}): SyntheticSong {
  const rand = seededRandom(seed);
  const bpm = 96;
  const beat = 60 / bpm;
  const plan: {
    text: string;
    starts: number[];
    notes: { start: number; length: number; midi: number; vowel: number; consonant: boolean }[];
  }[] = [];
  let at = 2;
  for (let line = 0; line < lines; line++) {
    const words = 4 + Math.floor(rand() * 5);
    const textWords: string[] = [];
    const starts: number[] = [];
    const notes: (typeof plan)[number]['notes'] = [];
    for (let w = 0; w < words; w++) {
      const count = 1 + Math.floor(rand() * rand() * 3.2);
      let word = '';
      starts.push(at);
      for (let s = 0; s < count; s++) {
        word += SYLLABLES[Math.floor(rand() * SYLLABLES.length)];
        const last = w === words - 1 && s === count - 1;
        const length = last ? 0.9 + rand() * 0.6 : pace * (0.55 + rand() * 0.9);
        const vowel = Math.floor(rand() * VOWELS.length);
        const consonant = rand() < 0.6;
        if (rand() < melisma) {
          const split = length * (0.4 + rand() * 0.2);
          notes.push({ start: at, length: split, midi: 57 + Math.floor(rand() * 10), vowel, consonant });
          notes.push({
            start: at + split,
            length: length - split,
            midi: 57 + Math.floor(rand() * 10),
            vowel,
            consonant: false,
          });
        } else {
          notes.push({ start: at, length, midi: 57 + Math.floor(rand() * 10), vowel, consonant });
        }

        at += length;
      }
      if (rand() < 0.25) {
        at += 0.08 + rand() * 0.2;
      }
      textWords.push(word);
    }

    plan.push({ text: textWords.join(' '), starts, notes });
    at += 0.8 + rand() * 1.6;
  }

  const duration = at + 2;
  const length = Math.ceil(duration * SONG_RATE);
  const voice = new Float32Array(length);
  const left = new Float32Array(length);
  const right = new Float32Array(length);

  for (const line of plan) {
    for (const note of line.notes) {
      const from = Math.floor(note.start * SONG_RATE);
      const count = Math.floor(note.length * SONG_RATE);
      const consonant = note.consonant ? Math.floor(0.035 * SONG_RATE) : 0;
      let noise = 0;
      for (let i = 0; i < consonant && from + i < length; i++) {
        const white = rand() * 2 - 1;
        noise = white - noise * 0.6;
        voice[from + i] += noise * 0.25 * Math.sin((Math.PI * i) / consonant);
      }

      const [f1, f2] = VOWELS[note.vowel];
      const base = hz(note.midi);
      let phase = 0;
      for (let i = consonant; i < count && from + i < length; i++) {
        const t = (i - consonant) / SONG_RATE;
        const vibrato = t > 0.18 ? 0.35 * Math.sin(2 * Math.PI * 5.5 * t) : 0;
        const f0 = base * 2 ** (vibrato / 12);
        phase += (2 * Math.PI * f0) / SONG_RATE;
        let sample = 0;
        for (let h = 1; h * f0 < 4800; h++) {
          const f = h * f0;
          const shape = Math.exp(-(((f - f1) / 140) ** 2)) + 0.6 * Math.exp(-(((f - f2) / 200) ** 2)) + 0.04;
          sample += (shape / h ** 0.5) * Math.sin(h * phase);
        }

        const attack = Math.min(1, t / 0.03);
        const release = Math.min(1, (count - i) / (0.05 * SONG_RATE));
        voice[from + i] += sample * 0.12 * attack * release * (1 - 0.15 * Math.min(1, t / 0.5));
      }
    }
  }

  const band = new Float32Array(length);
  const bandL = new Float32Array(length);
  const bandR = new Float32Array(length);
  for (let start = 0; start < duration; start += beat) {
    const index = Math.round(start / beat);
    const from = Math.floor(start * SONG_RATE);
    for (let i = 0; i < 0.25 * SONG_RATE && from + i < length; i++) {
      const t = i / SONG_RATE;
      band[from + i] +=
        0.5 * Math.exp(-t / 0.07) * Math.sin(2 * Math.PI * (50 * t + 60 * 0.03 * (1 - Math.exp(-t / 0.03))));
    }
    if (index % 2 === 1) {
      for (let i = 0; i < 0.2 * SONG_RATE && from + i < length; i++) {
        const t = i / SONG_RATE;
        band[from + i] += Math.exp(-t / 0.05) * (0.3 * (rand() * 2 - 1) + 0.15 * Math.sin(2 * Math.PI * 190 * t));
      }
    }

    for (const half of [0, 0.5]) {
      const hat = Math.floor((start + half * beat) * SONG_RATE);
      let last = 0;
      for (let i = 0; i < 0.04 * SONG_RATE && hat + i < length; i++) {
        const white = rand() * 2 - 1;
        const high = white - last;
        last = white;
        const value = 0.08 * high * Math.exp(-i / (0.012 * SONG_RATE));
        bandL[hat + i] += value * 1.2;
        bandR[hat + i] += value * 0.8;
      }
    }
  }

  const bar = beat * 4;
  for (let start = 0; start < duration; start += bar) {
    const chord = CHORDS[Math.round(start / bar) % CHORDS.length];
    const from = Math.floor(start * SONG_RATE);
    const count = Math.floor(bar * SONG_RATE);
    let low = 0;
    for (let i = 0; i < count && from + i < length; i++) {
      const t = i / SONG_RATE;
      const saw = 2 * ((t * hz(chord[0] - 24)) % 1) - 1;
      low += (saw - low) * 0.05;
      band[from + i] += 0.35 * low;
      const fade = Math.min(1, t / 0.3) * Math.min(1, (count - i) / (0.1 * SONG_RATE));
      for (const note of chord) {
        const f = hz(note);
        bandL[from + i] += 0.03 * fade * Math.sin(2 * Math.PI * f * 1.004 * t);
        bandR[from + i] += 0.03 * fade * Math.sin(2 * Math.PI * f * 0.996 * t + 1.3);
      }
    }

    for (let step = 0; step < 8; step++) {
      const note = chord[step % chord.length] + 12;
      const period = Math.round(SONG_RATE / hz(note));
      const ring = new Float32Array(period).map(() => rand() * 2 - 1);
      const pluck = from + Math.floor(step * (beat / 2) * SONG_RATE);
      const target = step % 2 ? bandR : bandL;
      const other = step % 2 ? bandL : bandR;
      for (let i = 0; i < 0.6 * SONG_RATE && pluck + i < length; i++) {
        const j = i % period;
        const next = (j + 1) % period;
        ring[j] = 0.497 * (ring[j] + ring[next]);
        target[pluck + i] += 0.07 * ring[j];
        other[pluck + i] += 0.015 * ring[j];
      }
    }
  }

  for (let i = 0; i < length; i++) {
    left[i] += band[i] + bandL[i];
    right[i] += band[i] + bandR[i];
  }

  if (leadDb !== undefined) {
    const lead = new Float32Array(length);
    for (let start = 0; start < duration; start += beat / 2) {
      const from = Math.floor(start * SONG_RATE);
      const f = hz(64 + Math.floor(rand() * 12));
      for (let i = 0; i < (beat / 2) * SONG_RATE && from + i < length; i++) {
        const t = i / SONG_RATE;
        let sample = 0;
        for (let h = 1; h * f < 4000; h++) sample += Math.sin(2 * Math.PI * h * f * t) / h;
        lead[from + i] = sample * Math.min(1, t / 0.01) * Math.exp(-t / 0.25);
      }
    }

    let leadPower = 0;
    let bandOnly = 0;
    for (let i = 0; i < length; i++) {
      leadPower += lead[i] * lead[i];
      bandOnly += ((left[i] + right[i]) / 2) ** 2;
    }

    const gain = Math.sqrt(bandOnly / leadPower) * 0.5 * 10 ** (leadDb / 20);
    for (let i = 0; i < length; i++) {
      left[i] += lead[i] * gain;
      right[i] += lead[i] * gain;
    }
  }

  let bandPower = 0;
  let previous = 0;
  let filtered = 0;
  for (let i = 0; i < length; i++) {
    const x = (left[i] + right[i]) / 2;
    filtered = 0.95 * (filtered + x - previous);
    previous = x;
    bandPower += filtered * filtered;
  }

  let voicePower = 0;
  let sung = 0;
  for (let i = 0; i < length; i++) {
    if (Math.abs(voice[i]) > 1e-4) {
      voicePower += voice[i] * voice[i];
      sung++;
    }
  }

  const level = Math.sqrt(bandPower / length) / Math.sqrt(voicePower / Math.max(1, sung));
  const vocalGain = level * 10 ** (vocalDb / 20);
  const leftDelay = Math.round(0.023 * SONG_RATE);
  const rightDelay = Math.round(0.031 * SONG_RATE);
  for (let i = 0; i < length; i++) {
    const v = voice[i] * vocalGain;
    left[i] += v + 0.18 * (voice[i - leftDelay] ?? 0) * vocalGain;
    right[i] += v + 0.18 * (voice[i - rightDelay] ?? 0) * vocalGain;
  }

  return {
    left,
    right,
    lines: plan.map(({ text, starts }) => ({ text, starts })),
    notes: plan.flatMap((line) => line.notes.map((note) => note.start)),
  };
}
