export interface ByteSource {
  size: number;
  read(start: number, end: number): Promise<Uint8Array>;
}

export function blobSource(blob: Blob): ByteSource {
  return {
    size: blob.size,
    read: async (start, end) => new Uint8Array(await blob.slice(start, end).arrayBuffer()),
  };
}

export interface AudioPicture {
  mime: string;
  data: Uint8Array;
  description: string;
  type: number;
}

export interface AudioMetadata {
  format: string | null;
  title: string | null;
  artist: string | null;
  album: string | null;
  albumArtist: string | null;
  year: string | null;
  genre: string | null;
  track: string | null;
  disc: string | null;
  composer: string | null;
  comment: string | null;
  lyrics: string | null;
  picture: AudioPicture | null;
  sampleRate: number | null;
  channels: number | null;
  bitsPerSample: number | null;
  bitrate: number | null;
  duration: number | null;
  codec: string | null;
  tags: Record<string, string>;
}

type TextField =
  | 'title'
  | 'artist'
  | 'album'
  | 'albumArtist'
  | 'year'
  | 'genre'
  | 'track'
  | 'disc'
  | 'composer'
  | 'comment'
  | 'lyrics';

interface Box {
  type: string;
  start: number;
  end: number;
}

const GENRES = (
  'Blues,Classic Rock,Country,Dance,Disco,Funk,Grunge,Hip-Hop,Jazz,Metal,New Age,Oldies,Other,Pop,R&B,Rap,Reggae,' +
  'Rock,Techno,Industrial,Alternative,Ska,Death Metal,Pranks,Soundtrack,Euro-Techno,Ambient,Trip-Hop,Vocal,' +
  'Jazz+Funk,Fusion,Trance,Classical,Instrumental,Acid,House,Game,Sound Clip,Gospel,Noise,Alternative Rock,Bass,' +
  'Soul,Punk,Space,Meditative,Instrumental Pop,Instrumental Rock,Ethnic,Gothic,Darkwave,Techno-Industrial,' +
  'Electronic,Pop-Folk,Eurodance,Dream,Southern Rock,Comedy,Cult,Gangsta,Top 40,Christian Rap,Pop/Funk,Jungle,' +
  'Native American,Cabaret,New Wave,Psychedelic,Rave,Showtunes,Trailer,Lo-Fi,Tribal,Acid Punk,Acid Jazz,Polka,' +
  'Retro,Musical,Rock & Roll,Hard Rock,Folk,Folk-Rock,National Folk,Swing,Fast Fusion,Bebop,Latin,Revival,Celtic,' +
  'Bluegrass,Avantgarde,Gothic Rock,Progressive Rock,Psychedelic Rock,Symphonic Rock,Slow Rock,Big Band,Chorus,' +
  'Easy Listening,Acoustic,Humour,Speech,Chanson,Opera,Chamber Music,Sonata,Symphony,Booty Bass,Primus,' +
  'Porn Groove,Satire,Slow Jam,Club,Tango,Samba,Folklore,Ballad,Power Ballad,Rhythmic Soul,Freestyle,Duet,' +
  'Punk Rock,Drum Solo,A Cappella,Euro-House,Dance Hall,Goa,Drum & Bass,Club-House,Hardcore Techno,Terror,Indie,' +
  'BritPop,Afro-Punk,Polsk Punk,Beat,Christian Gangsta Rap,Heavy Metal,Black Metal,Crossover,' +
  'Contemporary Christian,Christian Rock,Merengue,Salsa,Thrash Metal,Anime,JPop,Synthpop,Abstract,Art Rock,' +
  'Baroque,Bhangra,Big Beat,Breakbeat,Chillout,Downtempo,Dub,EBM,Eclectic,Electro,Electroclash,Emo,Experimental,' +
  'Garage,Global,IDM,Illbient,Industro-Goth,Jam Band,Krautrock,Leftfield,Lounge,Math Rock,New Romantic,Nu-Breakz,' +
  'Post-Punk,Post-Rock,Psytrance,Shoegaze,Space Rock,Trop Rock,World Music,Neoclassical,Audiobook,Audio Theatre,' +
  'Neue Deutsche Welle,Podcast,Indie Rock,G-Funk,Dubstep,Garage Rock,Psybient'
).split(',');

const ID3_V22_IDS: Record<string, string> = {
  TT2: 'TIT2',
  TP1: 'TPE1',
  TAL: 'TALB',
  TP2: 'TPE2',
  TYE: 'TYER',
  TCO: 'TCON',
  TRK: 'TRCK',
  TPA: 'TPOS',
  TCM: 'TCOM',
  TXX: 'TXXX',
  COM: 'COMM',
  ULT: 'USLT',
  SLT: 'SYLT',
  PIC: 'APIC',
};

const ID3_TEXT_FIELDS: Record<string, TextField> = {
  TIT2: 'title',
  TPE1: 'artist',
  TALB: 'album',
  TPE2: 'albumArtist',
  TYER: 'year',
  TDRC: 'year',
  TCON: 'genre',
  TRCK: 'track',
  TPOS: 'disc',
  TCOM: 'composer',
};

const MPEG_BITRATES: Record<string, number[]> = {
  '11': [32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '12': [32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '13': [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '21': [32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '22': [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  '23': [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};

const MPEG_SAMPLE_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000],
  2: [22050, 24000, 16000],
  0: [11025, 12000, 8000],
};

const AAC_SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

const WAV_CODECS: Record<number, string> = {
  1: 'PCM',
  2: 'MS ADPCM',
  3: 'PCM Float',
  6: 'A-law',
  7: 'u-law',
  0x11: 'IMA ADPCM',
  0x55: 'MP3',
};

const WAV_INFO_FIELDS: Record<string, TextField> = {
  INAM: 'title',
  IART: 'artist',
  IPRD: 'album',
  ICRD: 'year',
  IGNR: 'genre',
  ICMT: 'comment',
  ITRK: 'track',
  IPRT: 'track',
};

const MP4_CODECS: Record<string, string> = {
  mp4a: 'AAC',
  alac: 'ALAC',
  fLaC: 'FLAC',
  Opus: 'Opus',
  'ac-3': 'AC-3',
  'ec-3': 'E-AC-3',
};

const MP4_TEXT_FIELDS: Record<string, TextField> = {
  '©nam': 'title',
  '©ART': 'artist',
  aART: 'albumArtist',
  '©alb': 'album',
  '©day': 'year',
  '©gen': 'genre',
  '©wrt': 'composer',
  '©cmt': 'comment',
  '©lyr': 'lyrics',
};

const emptyMeta = (): AudioMetadata => ({
  format: null,
  title: null,
  artist: null,
  album: null,
  albumArtist: null,
  year: null,
  genre: null,
  track: null,
  disc: null,
  composer: null,
  comment: null,
  lyrics: null,
  picture: null,
  sampleRate: null,
  channels: null,
  bitsPerSample: null,
  bitrate: null,
  duration: null,
  codec: null,
  tags: {},
});

const readBytes = async (blob: ByteSource, start: number, length: number): Promise<Uint8Array> => {
  const from = Math.max(0, start);
  const end = Math.min(blob.size, start + length);
  if (from >= end) {
    return new Uint8Array(0);
  }

  return blob.read(from, end);
};

const be16 = (b: Uint8Array, o: number): number => (b[o] << 8) | b[o + 1];
const le16 = (b: Uint8Array, o: number): number => b[o] | (b[o + 1] << 8);
const be32 = (b: Uint8Array, o: number): number => b[o] * 16777216 + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]);
const le32 = (b: Uint8Array, o: number): number => b[o + 3] * 16777216 + ((b[o + 2] << 16) | (b[o + 1] << 8) | b[o]);
const syncsafe = (b: Uint8Array, o: number): number =>
  ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);

const ascii = (b: Uint8Array, o: number, n: number): string => {
  let s = '';
  const end = Math.min(b.length, o + n);
  for (let i = o; i < end; i++) {
    s += String.fromCharCode(b[i]);
  }

  return s;
};

const concat = (parts: Uint8Array[]): Uint8Array => {
  let total = 0;
  for (const p of parts) {
    total += p.length;
  }

  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }

  return out;
};

const clean = (text: string | null | undefined): string | null => {
  if (text == null) {
    return null;
  }

  let end = text.length;
  while (end > 0 && (text.charCodeAt(end - 1) === 0 || /\s/.test(text[end - 1]))) {
    end--;
  }

  return text.slice(0, end).trim() || null;
};

const decodeUtf8 = (b: Uint8Array): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
};

const put = (meta: AudioMetadata, field: TextField, value: string | null | undefined): void => {
  const v = clean(value);
  if (v && !meta[field]) {
    meta[field] = v;
  }
};

const addTag = (meta: AudioMetadata, key: string, value: string | null | undefined): void => {
  const v = clean(value);
  if (v && !(key in meta.tags)) {
    meta.tags[key] = v;
  }
};

const sniffMime = (d: Uint8Array): string => {
  if (d[0] === 0xff && d[1] === 0xd8) {
    return 'image/jpeg';
  }
  if (d[0] === 0x89 && ascii(d, 1, 3) === 'PNG') {
    return 'image/png';
  }
  if (ascii(d, 0, 3) === 'GIF') {
    return 'image/gif';
  }
  if (ascii(d, 0, 4) === 'RIFF' && ascii(d, 8, 4) === 'WEBP') {
    return 'image/webp';
  }
  if (ascii(d, 0, 2) === 'BM') {
    return 'image/bmp';
  }

  return 'image/jpeg';
};

const setPicture = (meta: AudioMetadata, pic: AudioPicture): void => {
  if (pic.data.length === 0) {
    return;
  }

  if (!meta.picture || (pic.type === 3 && meta.picture.type !== 3)) {
    meta.picture = pic;
  }
};

const estimateBitrate = (meta: AudioMetadata, bytes: number): void => {
  if (meta.bitrate == null && meta.duration && meta.duration > 0 && bytes > 0) {
    meta.bitrate = Math.round((bytes * 8) / meta.duration);
  }
};

const unsync = (b: Uint8Array): Uint8Array => {
  const out = new Uint8Array(b.length);
  let n = 0;
  for (let i = 0; i < b.length; i++) {
    out[n++] = b[i];
    if (b[i] === 0xff && b[i + 1] === 0) {
      i++;
    }
  }

  return out.subarray(0, n);
};

const findTerm = (b: Uint8Array, pos: number, wide: boolean): [number, number] => {
  if (!wide) {
    const i = b.indexOf(0, pos);
    return i < 0 ? [b.length, b.length] : [i, i + 1];
  }

  for (let i = pos; i + 1 < b.length; i += 2) {
    if (b[i] === 0 && b[i + 1] === 0) {
      return [i, i + 2];
    }
  }

  return [b.length, b.length];
};

const decodeEnc = (b: Uint8Array, enc: number): string => {
  if (enc === 1) {
    if (b[0] === 0xff && b[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(b.subarray(2));
    }
    if (b[0] === 0xfe && b[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(b.subarray(2));
    }

    return new TextDecoder('utf-16le').decode(b);
  }
  if (enc === 2) {
    return new TextDecoder('utf-16be').decode(b[0] === 0xfe && b[1] === 0xff ? b.subarray(2) : b);
  }
  if (enc === 3) {
    return new TextDecoder('utf-8').decode(b);
  }

  return new TextDecoder('windows-1252').decode(b);
};

const isWide = (enc: number): boolean => enc === 1 || enc === 2;

const id3Strings = (body: Uint8Array): string[] => {
  const encoding = body[0];
  const wide = isWide(encoding);
  const values: string[] = [];
  let start = 1;

  while (start < body.length) {
    const [end, nextStart] = findTerm(body, start, wide);
    const value = clean(decodeEnc(body.subarray(start, end), encoding));
    if (value) {
      values.push(value);
    }

    start = nextStart;
  }

  return values;
};

const resolveGenre = (value: string): string => {
  let rest = value.trim();
  const names: string[] = [];
  let m = /^\((\d+)\)/.exec(rest);
  while (m) {
    names.push(GENRES[Number(m[1])] ?? m[1]);
    rest = rest.slice(m[0].length);
    m = /^\((\d+)\)/.exec(rest);
  }
  if (rest.trim()) {
    return /^\d+$/.test(rest) ? (GENRES[Number(rest)] ?? rest) : rest;
  }

  return names.join(' / ') || value;
};

const parseApic = (fb: Uint8Array, v2: boolean): AudioPicture | null => {
  const enc = fb[0];
  let mime: string;
  let p: number;
  if (v2) {
    const fmt = ascii(fb, 1, 3).toLowerCase();
    mime = 'image/' + (fmt === 'jpg' ? 'jpeg' : fmt);
    p = 4;
  } else {
    const [e, n] = findTerm(fb, 1, false);
    mime = ascii(fb, 1, e - 1).toLowerCase();
    p = n;
  }

  const type = fb[p++];
  const [de, dn] = findTerm(fb, p, isWide(enc));
  const description = clean(decodeEnc(fb.subarray(p, de), enc)) ?? '';
  const data = fb.slice(dn);
  if (data.length === 0) {
    return null;
  }

  if (!mime.startsWith('image/')) {
    mime = sniffMime(data);
  }

  return { mime, data, description, type };
};

const lyricsText = (fb: Uint8Array): string | null => {
  const enc = fb[0];
  const [, n] = findTerm(fb, 4, isWide(enc));
  return clean(decodeEnc(fb.subarray(n), enc));
};

const pad2 = (n: number): string => String(n).padStart(2, '0');

const syltToLrc = (fb: Uint8Array): string | null => {
  const enc = fb[0];
  const wide = isWide(enc);
  if (fb[4] !== 2) {
    return null;
  }

  let p = findTerm(fb, 6, wide)[1];
  const lines: string[] = [];
  while (p < fb.length) {
    const [te, tn] = findTerm(fb, p, wide);
    if (tn + 4 > fb.length) {
      break;
    }

    const text = decodeEnc(fb.subarray(p, te), enc)
      .replace(/^[\r\n]+/, '')
      .trim();
    const cs = Math.floor(be32(fb, tn) / 10);
    lines.push(`[${pad2(Math.floor(cs / 6000))}:${pad2(Math.floor(cs / 100) % 60)}.${pad2(cs % 100)}]${text}`);
    p = tn + 4;
  }

  return lines.length > 0 ? lines.join('\n') : null;
};

interface Id3State {
  uslt: string | null;
  sylt: string | null;
}

const handleId3Frame = (meta: AudioMetadata, st: Id3State, id: string, fb: Uint8Array, v2: boolean): void => {
  if (fb.length === 0) {
    return;
  }
  if (id === 'APIC') {
    const pic = parseApic(fb, v2);
    if (pic) {
      setPicture(meta, pic);
    }

    return;
  }
  if (id === 'USLT') {
    st.uslt = st.uslt ?? lyricsText(fb);
    return;
  }
  if (id === 'SYLT') {
    st.sylt = st.sylt ?? syltToLrc(fb);
    return;
  }

  const enc = fb[0];
  if (id === 'COMM') {
    const [e, n] = findTerm(fb, 4, isWide(enc));
    const desc = clean(decodeEnc(fb.subarray(4, e), enc)) ?? '';
    const text = clean(decodeEnc(fb.subarray(n), enc));
    addTag(meta, desc ? `COMM:${desc}` : 'COMM', text);
    if (!desc.startsWith('iTun')) {
      put(meta, 'comment', text);
    }

    return;
  }
  if (id === 'TXXX') {
    const [e, n] = findTerm(fb, 1, isWide(enc));
    const desc = clean(decodeEnc(fb.subarray(1, e), enc)) ?? '';
    addTag(meta, `TXXX:${desc}`, decodeEnc(fb.subarray(n), enc));
    return;
  }
  if (id[0] !== 'T') {
    return;
  }

  let values = id3Strings(fb);
  if (id === 'TCON') {
    values = values.map(resolveGenre);
  }

  const joined = values.join(' / ');
  addTag(meta, id, joined);
  const field = ID3_TEXT_FIELDS[id];
  if (field === 'year') {
    put(meta, field, /\d{4}/.exec(joined)?.[0] ?? joined);
  } else if (field) {
    put(meta, field, joined);
  }
};

const applyId3 = (data: Uint8Array, meta: AudioMetadata): void => {
  if (ascii(data, 0, 3) !== 'ID3') {
    return;
  }

  const ver = data[3];
  const flags = data[5];
  let body = data.subarray(10, 10 + syncsafe(data, 6));
  if (ver < 4 && (flags & 0x80) !== 0) {
    body = unsync(body);
  }

  let p = 0;
  if ((flags & 0x40) !== 0 && ver >= 3) {
    p = ver === 4 ? syncsafe(body, 0) : be32(body, 0) + 4;
  }

  const v2 = ver === 2;
  const hdr = v2 ? 6 : 10;
  const st: Id3State = { uslt: null, sylt: null };
  while (p + hdr <= body.length && body[p] !== 0) {
    const rawId = ascii(body, p, v2 ? 3 : 4);
    let size: number;
    if (v2) {
      size = (body[p + 3] << 16) | (body[p + 4] << 8) | body[p + 5];
    } else {
      size = ver === 4 ? syncsafe(body, p + 4) : be32(body, p + 4);
    }

    const ff = v2 ? 0 : body[p + 9];
    const start = p + hdr;
    const end = Math.min(start + size, body.length);
    p = start + size;
    if (size <= 0) {
      continue;
    }

    let fb = body.subarray(start, end);
    let off = 0;
    if (ver === 3) {
      if ((ff & 0xc0) !== 0) {
        continue;
      }

      if ((ff & 0x20) !== 0) {
        off += 1;
      }
    } else if (ver === 4) {
      if ((ff & 0x0c) !== 0) {
        continue;
      }

      if ((ff & 0x40) !== 0) {
        off += 1;
      }
      if ((ff & 0x01) !== 0) {
        off += 4;
      }
      if ((ff & 0x02) !== 0) {
        fb = unsync(fb.subarray(off));
        off = 0;
      }
    }

    handleId3Frame(meta, st, ID3_V22_IDS[rawId] ?? rawId, fb.subarray(off), v2);
  }

  put(meta, 'lyrics', st.sylt ?? st.uslt);
};

const id3Length = (head: Uint8Array): number => {
  if (head.length < 10 || ascii(head, 0, 3) !== 'ID3') {
    return 0;
  }

  return 10 + syncsafe(head, 6) + ((head[5] & 0x10) !== 0 ? 10 : 0);
};

const readId3Into = async (blob: ByteSource, offset: number, meta: AudioMetadata): Promise<number> => {
  const len = id3Length(await readBytes(blob, offset, 10));
  if (len > 0) {
    applyId3(await readBytes(blob, offset, len), meta);
  }

  return len;
};

const applyId3v1 = async (blob: ByteSource, meta: AudioMetadata): Promise<boolean> => {
  const t = await readBytes(blob, blob.size - 128, 128);
  if (t.length < 128 || ascii(t, 0, 3) !== 'TAG') {
    return false;
  }
  if (meta.title) {
    return true;
  }

  const str = (o: number, n: number): string => new TextDecoder('windows-1252').decode(t.subarray(o, o + n));
  put(meta, 'title', str(3, 30));
  put(meta, 'artist', str(33, 30));
  put(meta, 'album', str(63, 30));
  put(meta, 'year', str(93, 4));
  put(meta, 'comment', str(97, t[125] === 0 && t[126] !== 0 ? 28 : 30));
  if (t[125] === 0 && t[126] !== 0) {
    put(meta, 'track', String(t[126]));
  }

  put(meta, 'genre', GENRES[t[127]]);

  return true;
};

interface MpegHeader {
  version: number;
  layer: number;
  bitrate: number;
  sampleRate: number;
  channels: number;
  samplesPerFrame: number;
  frameLength: number;
}

const mpegHeader = (b: Uint8Array, i: number): MpegHeader | null => {
  if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) {
    return null;
  }

  const version = (b[i + 1] >> 3) & 3;
  const layerBits = (b[i + 1] >> 1) & 3;
  const brIdx = b[i + 2] >> 4;
  const srIdx = (b[i + 2] >> 2) & 3;
  if (version === 1 || layerBits === 0 || brIdx === 15 || srIdx === 3) {
    return null;
  }

  const layer = 4 - layerBits;
  const family = version === 3 ? '1' : '2';
  const kbps = brIdx === 0 ? 0 : MPEG_BITRATES[family + layer][brIdx - 1];
  const sampleRate = MPEG_SAMPLE_RATES[version][srIdx];
  const samplesPerFrame = layer === 1 ? 384 : layer === 3 && version !== 3 ? 576 : 1152;
  const padding = (b[i + 2] >> 1) & 1;
  const bitrate = kbps * 1000;
  let frameLength = 0;
  if (bitrate > 0) {
    frameLength =
      layer === 1
        ? (Math.floor((12 * bitrate) / sampleRate) + padding) * 4
        : Math.floor((samplesPerFrame / 8) * (bitrate / sampleRate)) + padding;
  }

  return {
    version,
    layer,
    bitrate,
    sampleRate,
    channels: b[i + 3] >> 6 === 3 ? 1 : 2,
    samplesPerFrame,
    frameLength,
  };
};

const parseMpegAudio = async (
  blob: ByteSource,
  meta: AudioMetadata,
  audioStart: number,
  v1Size: number,
): Promise<void> => {
  const buf = await readBytes(blob, audioStart, 65536);
  for (let i = 0; i + 4 <= buf.length; i++) {
    const h = mpegHeader(buf, i);
    if (!h) {
      continue;
    }
    if (h.frameLength > 0 && i + h.frameLength + 4 <= buf.length && !mpegHeader(buf, i + h.frameLength)) {
      continue;
    }

    const verLabel = h.version === 3 ? '1' : h.version === 2 ? '2' : '2.5';
    meta.codec = `MPEG-${verLabel} Layer ${'I'.repeat(h.layer)}`;
    meta.sampleRate = h.sampleRate;
    meta.channels = h.channels;
    const side = h.version === 3 ? (h.channels === 1 ? 17 : 32) : h.channels === 1 ? 9 : 17;
    const xo = i + 4 + side;
    const audioBytes = Math.max(0, blob.size - audioStart - v1Size);
    let frames = 0;
    let bytes = 0;
    const tag = ascii(buf, xo, 4);
    if (tag === 'Xing' || tag === 'Info') {
      const xf = be32(buf, xo + 4);
      let q = xo + 8;
      if ((xf & 1) !== 0) {
        frames = be32(buf, q);
        q += 4;
      }
      if ((xf & 2) !== 0) {
        bytes = be32(buf, q);
      }
    } else if (ascii(buf, i + 36, 4) === 'VBRI') {
      bytes = be32(buf, i + 10 + 36);
      frames = be32(buf, i + 14 + 36);
    }
    if (frames > 0) {
      meta.duration = (frames * h.samplesPerFrame) / h.sampleRate;
      meta.bitrate = Math.round(((bytes > 0 ? bytes : audioBytes) * 8) / meta.duration);
    } else if (h.bitrate > 0) {
      meta.bitrate = h.bitrate;
      meta.duration = (audioBytes * 8) / h.bitrate;
    }

    return;
  }
};

const parseMp3 = async (blob: ByteSource, meta: AudioMetadata, audioStart: number): Promise<void> => {
  meta.format = 'MP3';
  const hasV1 = await applyId3v1(blob, meta);
  await parseMpegAudio(blob, meta, audioStart, hasV1 ? 128 : 0);
};

const parseAdts = async (blob: ByteSource, meta: AudioMetadata, audioStart: number): Promise<void> => {
  meta.format = 'AAC';
  meta.codec = 'AAC';
  await applyId3v1(blob, meta);
  const buf = await readBytes(blob, audioStart, 8192);
  for (let i = 0; i + 7 <= buf.length; i++) {
    if (buf[i] !== 0xff || (buf[i + 1] & 0xf6) !== 0xf0) {
      continue;
    }

    const sr = AAC_SAMPLE_RATES[(buf[i + 2] >> 2) & 15];
    if (!sr) {
      continue;
    }

    const cfg = ((buf[i + 2] & 1) << 2) | (buf[i + 3] >> 6);
    meta.sampleRate = sr;
    meta.channels = cfg === 7 ? 8 : cfg || null;
    return;
  }
};

const parseFlacPicture = (b: Uint8Array): AudioPicture | null => {
  let p = 0;
  const type = be32(b, p);
  p += 4;
  const mimeLen = be32(b, p);
  p += 4;
  let mime = ascii(b, p, mimeLen);
  p += mimeLen;
  const descLen = be32(b, p);
  p += 4;
  const description = clean(new TextDecoder('utf-8').decode(b.subarray(p, p + descLen))) ?? '';
  p += descLen + 16;
  const dataLen = be32(b, p);
  p += 4;
  const data = b.slice(p, p + dataLen);
  if (data.length === 0) {
    return null;
  }

  if (!mime.startsWith('image/')) {
    mime = sniffMime(data);
  }

  return { mime, data, description, type };
};

const base64ToBytes = (s: string): Uint8Array => Uint8Array.from(atob(s.replace(/\s+/g, '')), (c) => c.charCodeAt(0));

const applyVorbis = (meta: AudioMetadata, entries: [string, string][]): void => {
  const groups = new Map<string, string[]>();
  for (const [key, value] of entries) {
    const list = groups.get(key) ?? [];
    list.push(value);
    groups.set(key, list);
  }

  const get = (...names: string[]): string | null => {
    for (const n of names) {
      const list = groups.get(n);
      if (list) {
        const v = clean(
          list
            .map((x) => clean(x) ?? '')
            .filter((x) => x)
            .join(' / '),
        );
        if (v) {
          return v;
        }
      }
    }

    return null;
  };
  for (const [key] of groups) {
    if (key === 'METADATA_BLOCK_PICTURE' || key === 'COVERART') {
      continue;
    }

    addTag(meta, key, get(key));
  }

  put(meta, 'title', get('TITLE'));
  put(meta, 'artist', get('ARTIST'));
  put(meta, 'album', get('ALBUM'));
  put(meta, 'albumArtist', get('ALBUMARTIST', 'ALBUM ARTIST'));
  put(meta, 'year', get('DATE', 'YEAR'));
  put(meta, 'genre', get('GENRE'));
  put(meta, 'composer', get('COMPOSER'));
  put(meta, 'comment', get('COMMENT', 'DESCRIPTION'));
  put(meta, 'lyrics', get('LYRICS', 'UNSYNCEDLYRICS'));
  const withTotal = (num: string | null, total: string | null): string | null =>
    num && total && !num.includes('/') ? `${num}/${total}` : num;
  put(meta, 'track', withTotal(get('TRACKNUMBER'), get('TRACKTOTAL', 'TOTALTRACKS')));
  put(meta, 'disc', withTotal(get('DISCNUMBER'), get('DISCTOTAL', 'TOTALDISCS')));
  for (const value of groups.get('METADATA_BLOCK_PICTURE') ?? []) {
    try {
      const pic = parseFlacPicture(base64ToBytes(value));
      if (pic) {
        setPicture(meta, pic);
      }
    } catch {
      continue;
    }
  }

  for (const value of groups.get('COVERART') ?? []) {
    try {
      const data = base64ToBytes(value);
      const mime = clean(groups.get('COVERARTMIME')?.[0]) ?? sniffMime(data);
      setPicture(meta, { mime, data, description: '', type: 3 });
    } catch {
      continue;
    }
  }
};

const parseVorbisComments = (b: Uint8Array, start: number, meta: AudioMetadata): void => {
  let p = start + 4 + le32(b, start);
  const count = le32(b, p);
  p += 4;
  const entries: [string, string][] = [];
  for (let i = 0; i < count && p + 4 <= b.length; i++) {
    const len = le32(b, p);
    p += 4;
    if (p + len > b.length) {
      break;
    }

    const s = new TextDecoder('utf-8').decode(b.subarray(p, p + len));
    p += len;
    const eq = s.indexOf('=');
    if (eq > 0) {
      entries.push([s.slice(0, eq).toUpperCase(), s.slice(eq + 1)]);
    }
  }

  applyVorbis(meta, entries);
};

const parseFlac = async (blob: ByteSource, meta: AudioMetadata, start: number): Promise<void> => {
  meta.format = 'FLAC';
  meta.codec = 'FLAC';
  let pos = start + 4;
  let last = false;
  while (!last && pos + 4 <= blob.size) {
    const h = await readBytes(blob, pos, 4);
    last = (h[0] & 0x80) !== 0;
    const type = h[0] & 0x7f;
    const len = (h[1] << 16) | (h[2] << 8) | h[3];
    pos += 4;
    if (type === 0 || type === 4 || type === 6) {
      const d = await readBytes(blob, pos, len);
      if (type === 0 && d.length >= 18) {
        meta.sampleRate = (d[10] << 12) | (d[11] << 4) | (d[12] >> 4);
        meta.channels = ((d[12] >> 1) & 7) + 1;
        meta.bitsPerSample = (((d[12] & 1) << 4) | (d[13] >> 4)) + 1;
        const total = (d[13] & 0x0f) * 4294967296 + be32(d, 14);
        if (total > 0 && meta.sampleRate > 0) {
          meta.duration = total / meta.sampleRate;
        }
      } else if (type === 4) {
        parseVorbisComments(d, 0, meta);
      } else if (type === 6) {
        const pic = parseFlacPicture(d);
        if (pic) {
          setPicture(meta, pic);
        }
      }
    }

    pos += len;
  }

  estimateBitrate(meta, blob.size - pos);
};

const readOggPackets = async (blob: ByteSource, want: number): Promise<Uint8Array[]> => {
  const packets: Uint8Array[] = [];
  let carry: Uint8Array[] = [];
  let pos = 0;
  while (packets.length < want && pos + 27 <= blob.size && pos < 64 * 1024 * 1024) {
    const h = await readBytes(blob, pos, 27);
    if (ascii(h, 0, 4) !== 'OggS') {
      break;
    }

    const nseg = h[26];
    const segs = await readBytes(blob, pos + 27, nseg);
    let bodyLen = 0;
    for (const s of segs) {
      bodyLen += s;
    }

    const body = await readBytes(blob, pos + 27 + nseg, bodyLen);
    let o = 0;
    for (const lace of segs) {
      carry.push(body.subarray(o, o + lace));
      o += lace;
      if (lace < 255) {
        packets.push(concat(carry));
        carry = [];
      }
    }

    pos += 27 + nseg + bodyLen;
  }

  return packets;
};

const oggLastGranule = async (blob: ByteSource): Promise<number | null> => {
  const t = await readBytes(blob, blob.size - 65536, 65536);
  for (let j = t.length - 27; j >= 0; j--) {
    if (t[j] === 0x4f && ascii(t, j, 4) === 'OggS') {
      const lo = le32(t, j + 6);
      const hi = le32(t, j + 10);
      return lo === 0xffffffff && hi === 0xffffffff ? null : hi * 4294967296 + lo;
    }
  }

  return null;
};

const parseOgg = async (blob: ByteSource, meta: AudioMetadata): Promise<void> => {
  meta.format = 'Ogg';
  const packets = await readOggPackets(blob, 2);
  const id = packets[0];
  if (!id) {
    return;
  }

  let preSkip = 0;
  let isOpus = false;
  if (id[0] === 1 && ascii(id, 1, 6) === 'vorbis') {
    meta.format = 'Ogg Vorbis';
    meta.codec = 'Vorbis';
    meta.channels = id[11];
    meta.sampleRate = le32(id, 12);
    const nominal = le32(id, 20);
    meta.bitrate = nominal > 0 ? nominal : null;
  } else if (ascii(id, 0, 8) === 'OpusHead') {
    isOpus = true;
    meta.format = 'Ogg Opus';
    meta.codec = 'Opus';
    meta.channels = id[9];
    preSkip = le16(id, 10);
    meta.sampleRate = le32(id, 12) || 48000;
  } else if (id[0] === 0x7f && ascii(id, 1, 4) === 'FLAC') {
    meta.format = 'Ogg FLAC';
    meta.codec = 'FLAC';
    return;
  } else {
    return;
  }

  const comments = packets[1];
  if (comments) {
    if (!isOpus && comments[0] === 3 && ascii(comments, 1, 6) === 'vorbis') {
      parseVorbisComments(comments, 7, meta);
    } else if (isOpus && ascii(comments, 0, 8) === 'OpusTags') {
      parseVorbisComments(comments, 8, meta);
    }
  }

  const gp = await oggLastGranule(blob);
  if (gp != null && gp > 0) {
    const rate = isOpus ? 48000 : meta.sampleRate;
    if (rate) {
      meta.duration = Math.max(0, gp - preSkip) / rate;
    }
  }

  estimateBitrate(meta, blob.size);
};

const boxes = (b: Uint8Array, start: number, end: number): Box[] => {
  const out: Box[] = [];
  let p = start;
  while (p + 8 <= end) {
    let size = be32(b, p);
    let hdr = 8;
    if (size === 1) {
      if (p + 16 > end) {
        break;
      }

      size = be32(b, p + 8) * 4294967296 + be32(b, p + 12);
      hdr = 16;
    } else if (size === 0) {
      size = end - p;
    }

    size = Math.min(size, end - p);
    if (size < hdr) {
      break;
    }

    out.push({ type: ascii(b, p + 4, 4), start: p + hdr, end: p + size });
    p += size;
  }

  return out;
};

const findBox = (b: Uint8Array, parent: Box, ...path: string[]): Box | undefined => {
  let cur: Box | undefined = parent;
  for (const name of path) {
    cur = boxes(b, cur.start, cur.end).find((x) => x.type === name);
    if (!cur) {
      return undefined;
    }
  }

  return cur;
};

const parseIlst = (b: Uint8Array, ilst: Box, meta: AudioMetadata): void => {
  for (const item of boxes(b, ilst.start, ilst.end)) {
    const data = findBox(b, item, 'data');
    if (!data) {
      continue;
    }

    const kind = be32(b, data.start) & 0xffffff;
    const payload = b.subarray(data.start + 8, data.end);
    const name = item.type;
    if (name === 'covr') {
      const mime = kind === 14 ? 'image/png' : kind === 13 ? 'image/jpeg' : sniffMime(payload);
      setPicture(meta, { mime, data: payload.slice(), description: '', type: 3 });
      continue;
    }

    let text: string | null;
    if (name === 'trkn' || name === 'disk') {
      const n = be16(payload, 2);
      const total = be16(payload, 4);
      text = n > 0 ? `${n}${total > 0 ? `/${total}` : ''}` : null;
      put(meta, name === 'trkn' ? 'track' : 'disc', text);
    } else if (name === 'gnre') {
      text = GENRES[be16(payload, 0) - 1] ?? null;
      put(meta, 'genre', text);
    } else {
      text = decodeUtf8(payload);
      const field = MP4_TEXT_FIELDS[name];
      if (field) {
        put(meta, field, text);
      }
    }

    addTag(meta, name, text);
  }
};

const parseMoov = (b: Uint8Array, meta: AudioMetadata, fileSize: number): void => {
  const root: Box = { type: 'moov', start: 0, end: b.length };
  const mvhd = findBox(b, root, 'mvhd');
  if (mvhd) {
    const v1 = b[mvhd.start] === 1;
    const ts = be32(b, mvhd.start + (v1 ? 20 : 12));
    const dur = v1 ? be32(b, mvhd.start + 24) * 4294967296 + be32(b, mvhd.start + 28) : be32(b, mvhd.start + 16);
    if (ts > 0 && dur > 0) {
      meta.duration = dur / ts;
    }
  }

  for (const trak of boxes(b, root.start, root.end).filter((x) => x.type === 'trak')) {
    const hdlr = findBox(b, trak, 'mdia', 'hdlr');
    const stsd = findBox(b, trak, 'mdia', 'minf', 'stbl', 'stsd');
    if (!hdlr || !stsd || ascii(b, hdlr.start + 8, 4) !== 'soun') {
      continue;
    }

    const entry = stsd.start + 8;
    const fmt = ascii(b, entry + 4, 4);
    meta.codec = MP4_CODECS[fmt] ?? fmt;
    meta.channels = be16(b, entry + 24) || null;
    meta.bitsPerSample = be16(b, entry + 26) || null;
    meta.sampleRate = be16(b, entry + 32) || null;
    break;
  }

  const meta4 = findBox(b, root, 'udta', 'meta');
  if (meta4) {
    const skip = ascii(b, meta4.start + 4, 4) === 'hdlr' ? 0 : 4;
    const ilst = findBox(b, { type: 'meta', start: meta4.start + skip, end: meta4.end }, 'ilst');
    if (ilst) {
      parseIlst(b, ilst, meta);
    }
  }

  estimateBitrate(meta, fileSize);
};

const parseMp4 = async (blob: ByteSource, meta: AudioMetadata): Promise<void> => {
  meta.format = 'M4A';
  let pos = 0;
  while (pos + 8 <= blob.size) {
    const h = await readBytes(blob, pos, 16);
    let size = be32(h, 0);
    let hdr = 8;
    if (size === 1) {
      size = be32(h, 8) * 4294967296 + be32(h, 12);
      hdr = 16;
    } else if (size === 0) {
      size = blob.size - pos;
    }
    if (size < hdr) {
      break;
    }
    if (ascii(h, 4, 4) === 'moov') {
      parseMoov(await readBytes(blob, pos + hdr, Math.min(size - hdr, 1 << 27)), meta, blob.size);
      break;
    }

    pos += size;
  }
};

const parseWavInfo = (d: Uint8Array, meta: AudioMetadata): void => {
  let p = 4;
  while (p + 8 <= d.length) {
    const id = ascii(d, p, 4);
    const size = le32(d, p + 4);
    const value = decodeUtf8(d.subarray(p + 8, p + 8 + size));
    addTag(meta, id, value);
    const field = WAV_INFO_FIELDS[id];
    if (field === 'year') {
      put(meta, field, /\d{4}/.exec(value)?.[0] ?? value);
    } else if (field) {
      put(meta, field, value);
    }

    p += 8 + size + (size & 1);
  }
};

const parseWav = async (blob: ByteSource, meta: AudioMetadata): Promise<void> => {
  meta.format = 'WAV';
  let pos = 12;
  let byteRate = 0;
  let dataSize: number | null = null;
  while (pos + 8 <= blob.size) {
    const h = await readBytes(blob, pos, 8);
    const id = ascii(h, 0, 4);
    const size = le32(h, 4);
    const body = pos + 8;
    if (id === 'fmt ') {
      const d = await readBytes(blob, body, Math.min(size, 40));
      let tag = le16(d, 0);
      if (tag === 0xfffe && d.length >= 26) {
        tag = le16(d, 24);
      }

      meta.codec = WAV_CODECS[tag] ?? `WAVE 0x${tag.toString(16)}`;
      meta.channels = le16(d, 2) || null;
      meta.sampleRate = le32(d, 4) || null;
      byteRate = le32(d, 8);
      meta.bitsPerSample = le16(d, 14) || null;
    } else if (id === 'data') {
      dataSize = Math.min(size, blob.size - body);
    } else if (id === 'LIST' && size <= 1 << 22) {
      const d = await readBytes(blob, body, size);
      if (ascii(d, 0, 4) === 'INFO') {
        parseWavInfo(d, meta);
      }
    } else if ((id === 'id3 ' || id === 'ID3 ') && size <= 1 << 26) {
      applyId3(await readBytes(blob, body, size), meta);
    }

    pos = body + size + (size & 1);
  }
  if (byteRate > 0) {
    meta.bitrate = byteRate * 8;
    if (dataSize != null) {
      meta.duration = dataSize / byteRate;
    }
  }
};

const parseMatroska = async (blob: ByteSource, meta: AudioMetadata): Promise<void> => {
  const head = await readBytes(blob, 0, 64);
  meta.format = ascii(head, 0, 64).includes('webm') ? 'WebM' : 'Matroska';
};

const EXT_KINDS: Record<string, string> = {
  mp3: 'mp3',
  flac: 'flac',
  ogg: 'ogg',
  oga: 'ogg',
  opus: 'ogg',
  spx: 'ogg',
  m4a: 'mp4',
  m4b: 'mp4',
  m4r: 'mp4',
  mp4: 'mp4',
  aac: 'aac',
  wav: 'wav',
  wave: 'wav',
  webm: 'mkv',
  mka: 'mkv',
  mkv: 'mkv',
};

const detectKind = (h: Uint8Array, fileName?: string): string | null => {
  const magic = ascii(h, 0, 4);
  if (magic === 'fLaC') {
    return 'flac';
  }
  if (magic === 'OggS') {
    return 'ogg';
  }
  if (magic === 'RIFF' && ascii(h, 8, 4) === 'WAVE') {
    return 'wav';
  }
  if (ascii(h, 4, 4) === 'ftyp') {
    return 'mp4';
  }
  if (h[0] === 0x1a && h[1] === 0x45 && h[2] === 0xdf && h[3] === 0xa3) {
    return 'mkv';
  }
  if (magic.startsWith('ID3')) {
    return 'id3';
  }
  if (h[0] === 0xff && (h[1] & 0xf6) === 0xf0) {
    return 'aac';
  }
  if (h[0] === 0xff && (h[1] & 0xe0) === 0xe0) {
    return 'mp3';
  }

  const ext = fileName?.split('.').pop()?.toLowerCase();
  return ext ? (EXT_KINDS[ext] ?? null) : null;
};

const run = async (blob: ByteSource, meta: AudioMetadata, fileName?: string): Promise<void> => {
  const head = await readBytes(blob, 0, 16);
  let kind = detectKind(head, fileName);
  let audioStart = 0;
  if (kind === 'id3') {
    audioStart = await readId3Into(blob, 0, meta);
    kind = detectKind(await readBytes(blob, audioStart, 16)) ?? 'mp3';
    if (kind === 'id3') {
      kind = 'mp3';
    }
  }

  switch (kind) {
    case 'flac':
      await parseFlac(blob, meta, audioStart);
      break;
    case 'ogg':
      await parseOgg(blob, meta);
      break;
    case 'mp4':
      await parseMp4(blob, meta);
      break;
    case 'wav':
      await parseWav(blob, meta);
      break;
    case 'aac':
      await parseAdts(blob, meta, audioStart);
      break;
    case 'mkv':
      await parseMatroska(blob, meta);
      break;
    case 'mp3':
      await parseMp3(blob, meta, audioStart);
      break;
    default:
      break;
  }
};

export async function parseAudioMetadata(input: Blob | ByteSource, fileName?: string): Promise<AudioMetadata> {
  const meta = emptyMeta();

  try {
    await run(input instanceof Blob ? blobSource(input) : input, meta, fileName);
  } catch {
    return meta;
  }

  return meta;
}

export function pictureToObjectUrl(picture: AudioPicture): string {
  return URL.createObjectURL(new Blob([new Uint8Array(picture.data)], { type: picture.mime }));
}

const RELEASE_TAGS = ['TDRL', 'RELEASEDATE', 'TDRC', 'DATE', '©day', 'ICRD', 'TYER'];

export function releaseDate(meta: AudioMetadata, locale?: string): string | null {
  for (const tag of RELEASE_TAGS) {
    const match = /^(\d{4})(?:-?(\d{2})(?:-?(\d{2}))?)?(?!\d)/.exec(meta.tags[tag]?.trim() ?? '');
    if (!match) {
      continue;
    }

    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (!(month >= 1 && month <= 12)) {
      return match[1];
    }

    const validDay = day >= 1 && day <= 31;
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'long',
      day: validDay ? 'numeric' : undefined,
      timeZone: 'UTC',
    }).format(Date.UTC(year, month - 1, validDay ? day : 1));
  }

  return meta.year;
}
