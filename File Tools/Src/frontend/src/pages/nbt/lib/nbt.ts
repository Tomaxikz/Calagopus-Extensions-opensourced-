import { ByteWriter } from '../../../shared/lib/ByteWriter.ts';

export const TAG_IDS = {
  byte: 1,
  short: 2,
  int: 3,
  long: 4,
  float: 5,
  double: 6,
  byteArray: 7,
  string: 8,
  list: 9,
  compound: 10,
  intArray: 11,
  longArray: 12,
} as const;

export type TagType = keyof typeof TAG_IDS;

export const TAG_TYPES = Object.keys(TAG_IDS) as TagType[];

const TYPE_BY_ID: (TagType | null)[] = [null, ...TAG_TYPES];

export type NbtTag =
  | { type: 'byte'; value: number }
  | { type: 'short'; value: number }
  | { type: 'int'; value: number }
  | { type: 'long'; value: bigint }
  | { type: 'float'; value: number }
  | { type: 'double'; value: number }
  | { type: 'byteArray'; value: Int8Array }
  | { type: 'string'; value: string }
  | { type: 'list'; itemType: TagType | null; value: NbtTag[] }
  | { type: 'compound'; value: NbtEntry[] }
  | { type: 'intArray'; value: Int32Array }
  | { type: 'longArray'; value: BigInt64Array };

export interface NbtEntry {
  name: string;
  tag: NbtTag;
}

export type ArrayTag = Extract<NbtTag, { type: 'byteArray' | 'intArray' | 'longArray' }>;
export type ContainerTag = Extract<NbtTag, { type: 'list' | 'compound' }>;

export const isArrayTag = (tag: NbtTag): tag is ArrayTag =>
  tag.type === 'byteArray' || tag.type === 'intArray' || tag.type === 'longArray';

export const isContainerTag = (tag: NbtTag): tag is ContainerTag => tag.type === 'list' || tag.type === 'compound';

export type Compression = 'none' | 'gzip' | 'zlib';

export interface NbtFormat {
  endian: 'big' | 'little';
  compression: Compression;
  bedrockVersion: number | null;
}

export interface NbtDocument {
  name: string;
  root: NbtTag;
  format: NbtFormat;
}

export class NbtError extends Error {}

const MAX_DEPTH = 512;

const utf8Decoder = new TextDecoder();
const utf8Encoder = new TextEncoder();

export const decodeModifiedUtf8 = (bytes: Uint8Array, start: number, end: number): string => {
  let ascii = true;
  for (let i = start; i < end; i++) {
    if (bytes[i] >= 0x80) {
      ascii = false;
      break;
    }
  }
  if (ascii) {
    return String.fromCharCode.apply(null, bytes.subarray(start, end) as unknown as number[]);
  }

  const units: number[] = [];
  for (let i = start; i < end;) {
    const a = bytes[i++];
    if (a < 0x80) {
      units.push(a);
    } else if ((a & 0xe0) === 0xc0 && i < end) {
      units.push(((a & 0x1f) << 6) | (bytes[i++] & 0x3f));
    } else if ((a & 0xf0) === 0xe0 && i + 1 < end) {
      units.push(((a & 0x0f) << 12) | ((bytes[i] & 0x3f) << 6) | (bytes[i + 1] & 0x3f));
      i += 2;
    } else if ((a & 0xf8) === 0xf0 && i + 2 < end) {
      const point =
        ((a & 0x07) << 18) | ((bytes[i] & 0x3f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f);
      i += 3;
      const offset = point - 0x10000;
      units.push(0xd800 + (offset >> 10), 0xdc00 + (offset & 0x3ff));
    } else {
      units.push(0xfffd);
    }
  }

  let out = '';
  for (let i = 0; i < units.length; i += 4096) out += String.fromCharCode.apply(null, units.slice(i, i + 4096));

  return out;
};

export const encodeModifiedUtf8 = (text: string): Uint8Array => {
  let length = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    length += c >= 1 && c <= 0x7f ? 1 : c <= 0x7ff ? 2 : 3;
  }

  const out = new Uint8Array(length);
  let o = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 1 && c <= 0x7f) {
      out[o++] = c;
    } else if (c <= 0x7ff) {
      out[o++] = 0xc0 | (c >> 6);
      out[o++] = 0x80 | (c & 0x3f);
    } else {
      out[o++] = 0xe0 | (c >> 12);
      out[o++] = 0x80 | ((c >> 6) & 0x3f);
      out[o++] = 0x80 | (c & 0x3f);
    }
  }

  return out;
};

class Reader {
  private view: DataView;
  offset: number;

  constructor(
    private bytes: Uint8Array,
    private little: boolean,
    start = 0,
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.offset = start;
  }

  private need(count: number) {
    if (count < 0 || this.offset + count > this.bytes.length) {
      throw new NbtError('The data ends too early.');
    }
  }

  byte() {
    this.need(1);
    return this.view.getInt8(this.offset++);
  }

  short() {
    this.need(2);
    const value = this.view.getInt16(this.offset, this.little);
    this.offset += 2;

    return value;
  }

  int() {
    this.need(4);
    const value = this.view.getInt32(this.offset, this.little);
    this.offset += 4;

    return value;
  }

  long() {
    this.need(8);
    const value = this.view.getBigInt64(this.offset, this.little);
    this.offset += 8;

    return value;
  }

  float() {
    this.need(4);
    const value = this.view.getFloat32(this.offset, this.little);
    this.offset += 4;

    return value;
  }

  double() {
    this.need(8);
    const value = this.view.getFloat64(this.offset, this.little);
    this.offset += 8;

    return value;
  }

  string() {
    this.need(2);
    const length = this.view.getUint16(this.offset, this.little);
    this.offset += 2;
    this.need(length);
    const start = this.offset;
    this.offset += length;

    return this.little
      ? utf8Decoder.decode(this.bytes.subarray(start, this.offset))
      : decodeModifiedUtf8(this.bytes, start, this.offset);
  }

  length(width: number) {
    const length = this.int();
    if (length < 0) {
      throw new NbtError('A length in the data is negative.');
    }

    this.need(length * width);

    return length;
  }

  tag(type: TagType, depth: number): NbtTag {
    if (depth > MAX_DEPTH) {
      throw new NbtError('The data is nested too deeply.');
    }

    switch (type) {
      case 'byte':
        return { type, value: this.byte() };
      case 'short':
        return { type, value: this.short() };
      case 'int':
        return { type, value: this.int() };
      case 'long':
        return { type, value: this.long() };
      case 'float':
        return { type, value: this.float() };
      case 'double':
        return { type, value: this.double() };
      case 'string':
        return { type, value: this.string() };
      case 'byteArray': {
        const length = this.length(1);
        const value = new Int8Array(this.bytes.slice(this.offset, this.offset + length).buffer);
        this.offset += length;

        return { type, value };
      }
      case 'intArray': {
        const length = this.length(4);
        const value = new Int32Array(length);
        for (let i = 0; i < length; i++) value[i] = this.int();

        return { type, value };
      }
      case 'longArray': {
        const length = this.length(8);
        const value = new BigInt64Array(length);
        for (let i = 0; i < length; i++) value[i] = this.long();

        return { type, value };
      }
      case 'list': {
        const id = this.byte();
        const itemType = TYPE_BY_ID[id] ?? null;
        if (id !== 0 && !itemType) {
          throw new NbtError(`Unknown tag type ${id}.`);
        }

        const length = this.length(0);
        if (length > 0 && !itemType) {
          throw new NbtError('A list has items but no item type.');
        }

        const value: NbtTag[] = [];
        for (let i = 0; i < length; i++) value.push(this.tag(itemType as TagType, depth + 1));

        return { type, itemType, value };
      }
      case 'compound': {
        const value: NbtEntry[] = [];
        for (;;) {
          const id = this.byte();
          if (id === 0) {
            break;
          }

          const tagType = TYPE_BY_ID[id];
          if (!tagType) {
            throw new NbtError(`Unknown tag type ${id}.`);
          }

          const name = this.string();
          value.push({ name, tag: this.tag(tagType, depth + 1) });
        }

        return { type, value };
      }
    }
  }

  named(): { name: string; root: NbtTag } {
    const id = this.byte();
    const type = TYPE_BY_ID[id];
    if (!type) {
      throw new NbtError(id === 0 ? 'The data is empty.' : `Unknown tag type ${id}.`);
    }

    const name = this.string();
    return { name, root: this.tag(type, 0) };
  }
}

class Writer extends ByteWriter {
  constructor(little: boolean) {
    super(little ? 'little' : 'big', 1024);
  }

  byte(value: number) {
    this.reserve(1);
    this.view.setInt8(this.length++, value);
  }

  long(value: bigint) {
    this.reserve(8);
    this.view.setBigInt64(this.length, value, this.littleEndian);
    this.length += 8;
  }

  float(value: number) {
    this.reserve(4);
    this.view.setFloat32(this.length, value, this.littleEndian);
    this.length += 4;
  }

  double(value: number) {
    this.reserve(8);
    this.view.setFloat64(this.length, value, this.littleEndian);
    this.length += 8;
  }

  string(value: string) {
    const data = this.littleEndian ? utf8Encoder.encode(value) : encodeModifiedUtf8(value);
    if (data.length > 0xffff) {
      throw new NbtError('A string is longer than 65,535 bytes.');
    }

    this.u16(data.length);
    this.bytes(data);
  }

  tag(tag: NbtTag) {
    switch (tag.type) {
      case 'byte':
        return this.byte(tag.value);
      case 'short':
        return this.i16(tag.value);
      case 'int':
        return this.i32(tag.value);
      case 'long':
        return this.long(tag.value);
      case 'float':
        return this.float(tag.value);
      case 'double':
        return this.double(tag.value);
      case 'string':
        return this.string(tag.value);
      case 'byteArray':
        this.i32(tag.value.length);
        return this.bytes(new Uint8Array(tag.value.buffer, tag.value.byteOffset, tag.value.length));
      case 'intArray':
        this.i32(tag.value.length);
        for (const value of tag.value) this.i32(value);
        return;
      case 'longArray':
        this.i32(tag.value.length);
        for (const value of tag.value) this.long(value);
        return;
      case 'list':
        this.byte(tag.itemType ? TAG_IDS[tag.itemType] : 0);
        this.i32(tag.value.length);
        for (const item of tag.value) {
          if (item.type !== tag.itemType) {
            throw new NbtError('A list holds items of different types.');
          }

          this.tag(item);
        }

        return;
      case 'compound':
        for (const entry of tag.value) {
          this.byte(TAG_IDS[entry.tag.type]);
          this.string(entry.name);
          this.tag(entry.tag);
        }

        return this.byte(0);
    }
  }

  named(name: string, root: NbtTag) {
    this.byte(TAG_IDS[root.type]);
    this.string(name);
    this.tag(root);
  }
}

export const detectCompression = (data: Uint8Array): Compression => {
  if (data.length >= 2 && data[0] === 0x1f && data[1] === 0x8b) {
    return 'gzip';
  }
  if (data.length >= 2 && (data[0] & 0x0f) === 8 && ((data[0] << 8) | data[1]) % 31 === 0) {
    return 'zlib';
  }

  return 'none';
};

const streamFormat = (compression: Compression) => (compression === 'gzip' ? 'gzip' : 'deflate');

const pipe = async (data: Uint8Array, stream: CompressionStream | DecompressionStream) =>
  new Uint8Array(
    await new Response(new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream)).arrayBuffer(),
  );

export const decompress = async (data: Uint8Array, compression: Compression): Promise<Uint8Array> => {
  if (compression === 'none') {
    return data;
  }

  try {
    return await pipe(data, new DecompressionStream(streamFormat(compression)));
  } catch {
    throw new NbtError('The data could not be decompressed.');
  }
};

export const compress = async (data: Uint8Array, compression: Compression): Promise<Uint8Array> =>
  compression === 'none' ? data : pipe(data, new CompressionStream(streamFormat(compression)));

const bedrockVersionOf = (data: Uint8Array): number | null => {
  if (data.length < 9 || data[8] !== TAG_IDS.compound) {
    return null;
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return view.getInt32(4, true) === data.length - 8 ? view.getInt32(0, true) : null;
};

export const readNamedTag = (data: Uint8Array, little: boolean, start = 0) => {
  const reader = new Reader(data, little, start);
  const named = reader.named();
  return { ...named, end: reader.offset };
};

export const writeNamedTag = (name: string, root: NbtTag, little: boolean) => {
  const writer = new Writer(little);
  writer.named(name, root);

  return writer.result();
};

export const decodeNbt = async (input: Uint8Array): Promise<NbtDocument> => {
  const compression = detectCompression(input);
  const data = await decompress(input, compression);

  const bedrockVersion = compression === 'none' ? bedrockVersionOf(data) : null;
  if (bedrockVersion !== null) {
    const { name, root } = readNamedTag(data, true, 8);
    return { name, root, format: { endian: 'little', compression, bedrockVersion } };
  }

  let fallback: NbtDocument | null = null;
  let firstError: unknown = null;
  for (const little of [false, true]) {
    try {
      const { name, root, end } = readNamedTag(data, little);
      const document: NbtDocument = {
        name,
        root,
        format: { endian: little ? 'little' : 'big', compression, bedrockVersion: null },
      };
      if (end === data.length) {
        return document;
      }

      fallback ??= document;
    } catch (error) {
      firstError ??= error;
    }
  }
  if (fallback) {
    return fallback;
  }

  throw firstError instanceof NbtError ? firstError : new NbtError('This is not NBT data.');
};

export const encodeNbt = (document: NbtDocument): Promise<Uint8Array> => {
  const { format } = document;
  let data = writeNamedTag(document.name, document.root, format.endian === 'little');
  if (format.bedrockVersion !== null) {
    const framed = new Uint8Array(data.length + 8);
    const view = new DataView(framed.buffer);
    view.setInt32(0, format.bedrockVersion, true);
    view.setInt32(4, data.length, true);
    framed.set(data, 8);
    data = framed;
  }

  return compress(data, format.compression);
};

export const countTags = (tag: NbtTag): number => {
  if (tag.type === 'compound') {
    return tag.value.reduce((sum, entry) => sum + countTags(entry.tag), 1);
  }
  if (tag.type === 'list') {
    return tag.value.reduce((sum, item) => sum + countTags(item), 1);
  }

  return 1;
};
