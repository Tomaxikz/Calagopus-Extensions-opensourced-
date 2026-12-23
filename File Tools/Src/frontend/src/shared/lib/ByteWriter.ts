export abstract class ByteWriter {
  protected buffer: Uint8Array<ArrayBuffer>;
  protected view: DataView<ArrayBuffer>;
  protected readonly littleEndian: boolean;
  length = 0;

  protected constructor(order: 'little' | 'big', capacity = 1 << 16) {
    this.buffer = new Uint8Array(capacity);
    this.view = new DataView(this.buffer.buffer);
    this.littleEndian = order === 'little';
  }

  protected reserve(count: number) {
    const required = this.length + count;
    if (required <= this.buffer.length) {
      return;
    }

    let capacity = Math.max(1, this.buffer.length * 2);
    while (capacity < required) {
      capacity *= 2;
    }

    const next = new Uint8Array(capacity);
    next.set(this.buffer.subarray(0, this.length));
    this.buffer = next;
    this.view = new DataView(next.buffer);
  }

  u8(value: number) {
    this.reserve(1);
    this.buffer[this.length++] = value;
  }

  u16(value: number) {
    this.reserve(2);
    this.view.setUint16(this.length, value, this.littleEndian);
    this.length += 2;
  }

  i16(value: number) {
    this.reserve(2);
    this.view.setInt16(this.length, value, this.littleEndian);
    this.length += 2;
  }

  u32(value: number) {
    this.reserve(4);
    this.view.setUint32(this.length, value, this.littleEndian);
    this.length += 4;
  }

  i32(value: number) {
    this.reserve(4);
    this.view.setInt32(this.length, value, this.littleEndian);
    this.length += 4;
  }

  ascii(text: string) {
    for (let i = 0; i < text.length; i++) {
      this.u8(text.charCodeAt(i) & 0x7f);
    }
  }

  bytes(data: Uint8Array) {
    this.reserve(data.length);
    this.buffer.set(data, this.length);
    this.length += data.length;
  }

  result() {
    return this.buffer.slice(0, this.length);
  }
}
