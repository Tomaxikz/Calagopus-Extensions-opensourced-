export type SeekKind = 'toc' | 'scale' | 'exact';

export interface SeekTable {
  kind: SeekKind;
  format: string;
  duration: number;
  errors: Float32Array;
  times: Float32Array;
}

const TOC_STEPS = 100;
const SCALE_STEPS = 1000;
const BITRATES_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BITRATES_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SAMPLE_RATES = [44100, 48000, 32000];
const DECODER_DELAY = 529;
const NOTHING = new Float32Array(0);

const exact = (format: string): SeekTable => ({ kind: 'exact', format, duration: 0, errors: NOTHING, times: NOTHING });

interface Frame {
  size: number;
  rate: number;
  samples: number;
  sideInfo: number;
}

const frameAt = (bytes: Uint8Array, at: number): Frame | null => {
  if (at + 4 > bytes.length || bytes[at] !== 0xff || (bytes[at + 1] & 0xe0) !== 0xe0) {
    return null;
  }

  const version = (bytes[at + 1] >> 3) & 3;
  const layer = (bytes[at + 1] >> 1) & 3;
  const bitrateIndex = bytes[at + 2] >> 4;
  const rateIndex = (bytes[at + 2] >> 2) & 3;
  if (version === 1 || layer !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) {
    return null;
  }

  const isMpeg1 = version === 3;
  const bitrate = (isMpeg1 ? BITRATES_V1 : BITRATES_V2)[bitrateIndex];
  let rate = SAMPLE_RATES[rateIndex];
  if (!isMpeg1) {
    rate /= version === 2 ? 2 : 4;
  }

  const padding = (bytes[at + 2] >> 1) & 1;
  const mono = bytes[at + 3] >> 6 === 3;
  const monoSideInfo = isMpeg1 ? 17 : 9;
  const stereoSideInfo = isMpeg1 ? 32 : 17;

  return {
    size: Math.floor(((isMpeg1 ? 144000 : 72000) * bitrate) / rate) + padding,
    rate,
    samples: isMpeg1 ? 1152 : 576,
    sideInfo: mono ? monoSideInfo : stereoSideInfo,
  };
};

const readInt = (bytes: Uint8Array, at: number, length = 4) => {
  let value = 0;
  for (let i = 0; i < length; i++) value = value * 256 + bytes[at + i];

  return value;
};

const textAt = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, Math.min(bytes.length, at + length)));

const audioStart = (bytes: Uint8Array) => {
  let at = 0;
  while (textAt(bytes, at, 3) === 'ID3') {
    at +=
      10 +
      (((bytes[at + 6] & 127) << 21) |
        ((bytes[at + 7] & 127) << 14) |
        ((bytes[at + 8] & 127) << 7) |
        (bytes[at + 9] & 127));
  }

  return at;
};

const readMp3 = (bytes: Uint8Array, start: number): SeekTable | null => {
  let first = start;
  const limit = Math.min(bytes.length, start + 65536);
  for (; first < limit; first++) {
    const frame = frameAt(bytes, first);
    if (frame && frameAt(bytes, first + frame.size)) {
      break;
    }
  }

  const head = first < limit ? frameAt(bytes, first) : null;
  if (!head) {
    return null;
  }

  const offsets = new Uint32Array(Math.ceil((bytes.length - first) / 24) + 1);
  let count = 0;
  for (let at = first; at < bytes.length;) {
    const frame = frameAt(bytes, at);
    if (frame) {
      offsets[count++] = at;
      at += frame.size;
    } else {
      at++;
    }
  }

  let frames = 0;
  let size = 0;
  let toc: Uint8Array | null = null;
  let trim = 0;
  let tagged = false;
  const tagAt = first + 4 + head.sideInfo;
  const tag = textAt(bytes, tagAt, 4);
  if (tag === 'Info') {
    return exact('mp3');
  }

  if (tag === 'Xing') {
    tagged = true;
    const flags = readInt(bytes, tagAt + 4);
    let at = tagAt + 8;
    if (flags & 1) {
      frames = readInt(bytes, at);
      at += 4;
    }
    if (flags & 2) {
      size = readInt(bytes, at);
      at += 4;
    }
    if (flags & 4) {
      toc = bytes.subarray(at, at + TOC_STEPS);
      at += TOC_STEPS;
    }
    if (flags & 8) {
      at += 4;
    }
    if (/^(?:LAME|Lav[cf])/.test(textAt(bytes, at, 4))) {
      trim = (readInt(bytes, at + 21, 3) >> 12) + DECODER_DELAY;
    }
  } else if (textAt(bytes, first + 36, 4) === 'VBRI') {
    tagged = true;
    size = readInt(bytes, first + 46);
    frames = readInt(bytes, first + 50);
  }

  const seconds = head.samples / head.rate;
  const audioFrames = tagged ? count - 1 : count;
  const duration = (frames || audioFrames) * seconds;
  const timeAtByte = (byte: number) => {
    let low = 0;
    let high = count - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (offsets[middle] < byte) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }

    return Math.max(0, (tagged ? Math.max(0, low - 1) : low) * seconds - trim / head.rate);
  };

  if (toc && toc.length === TOC_STEPS && frames) {
    const bytesInSong = size || bytes.length - start;
    const errors = new Float32Array(TOC_STEPS);
    for (let i = 0; i < TOC_STEPS; i++) {
      errors[i] = timeAtByte(start + (toc[i] * bytesInSong) / 256) - (i * duration) / TOC_STEPS;
    }

    return { kind: 'toc', format: 'mp3', duration, errors, times: NOTHING };
  }

  const bytesInSong = size || bytes.length - start;
  const times = new Float32Array(SCALE_STEPS + 1);
  for (let i = 0; i <= SCALE_STEPS; i++) times[i] = timeAtByte(start + (i / SCALE_STEPS) * bytesInSong);

  return { kind: 'scale', format: 'mp3', duration, errors: NOTHING, times };
};

const OTHER_FORMATS: [number, string, string][] = [
  [0, 'fLaC', 'flac'],
  [0, 'OggS', 'ogg'],
  [0, 'RIFF', 'wav'],
  [4, 'ftyp', 'mp4'],
];

export const readSeekTable = (bytes: Uint8Array): SeekTable => {
  for (const [at, magic, format] of OTHER_FORMATS) {
    if (textAt(bytes, at, 4) === magic) {
      return exact(format);
    }
  }

  if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) {
    return exact('aac');
  }

  return readMp3(bytes, audioStart(bytes)) ?? exact('other');
};

const realTimeAt = (table: SeekTable, target: number, mediaDuration: number) => {
  const place = Math.min(1, Math.max(0, target / (mediaDuration || 1))) * SCALE_STEPS;
  const index = Math.min(SCALE_STEPS - 1, Math.floor(place));
  return table.times[index] + (table.times[index + 1] - table.times[index]) * (place - index);
};

export const predictSeekError = (table: SeekTable, target: number, mediaDuration: number) => {
  if (table.kind === 'toc') {
    const step = table.duration / TOC_STEPS;
    return table.errors[Math.min(TOC_STEPS - 1, Math.max(0, Math.floor(target / step)))];
  }
  if (table.kind === 'scale') {
    return realTimeAt(table, target, mediaDuration) - target;
  }

  return 0;
};

export const aimSeek = (table: SeekTable, time: number, mediaDuration: number) => {
  if (table.kind === 'toc') {
    const step = table.duration / TOC_STEPS;
    const middle = Math.floor(time / step);
    let best = time;
    let bestMiss = Number.POSITIVE_INFINITY;
    for (let i = Math.max(0, middle - 8); i <= Math.min(TOC_STEPS - 1, middle + 8); i++) {
      const from = i * step;
      const aim = Math.min(from + step - 0.001, Math.max(from, time - table.errors[i]));
      const miss = Math.abs(aim + table.errors[i] - time);
      if (miss < bestMiss) {
        bestMiss = miss;
        best = aim;
      }
    }

    return Math.max(0, best);
  }
  if (table.kind === 'scale') {
    let low = 0;
    let high = SCALE_STEPS;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (table.times[middle] < time) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }

    const before = table.times[Math.max(0, low - 1)];
    const after = table.times[low];
    const between = after > before ? (time - before) / (after - before) : 0;
    return Math.max(0, ((Math.max(0, low - 1) + between) / SCALE_STEPS) * mediaDuration);
  }

  return time;
};

const TRUST_KEY = 'dev.tomaxikz.filetools:seek-trust';
const AGREE_SECONDS = 0.12;
const TELLING_SECONDS = 0.15;
const MOST_TRUST = 3;

const readTrust = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(TRUST_KEY) ?? '{}');
  } catch {
    return {};
  }
};

const startingTrust = () => {
  try {
    return /\bChrome\//.test(navigator.userAgent) ? 1 : 0;
  } catch {
    return 0;
  }
};

export const seekTableTrusted = (table: SeekTable) =>
  (readTrust()[`${table.format}:${table.kind}`] ?? startingTrust()) > 0;

export const noteSeekResult = (table: SeekTable, predicted: number, found: number) => {
  if (table.kind !== 'exact' && Math.abs(predicted) < TELLING_SECONDS) {
    return;
  }

  const trust = readTrust();
  const key = `${table.format}:${table.kind}`;
  const step = Math.abs(found - predicted) <= AGREE_SECONDS ? 1 : -1;
  trust[key] = Math.max(-MOST_TRUST, Math.min(MOST_TRUST, (trust[key] ?? startingTrust()) + step));

  try {
    localStorage.setItem(TRUST_KEY, JSON.stringify(trust));
  } catch {
    void 0;
  }
};
