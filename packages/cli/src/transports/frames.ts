/** A frame of a stream: a four byte length, then that many bytes. The client and the server of the tcp transport share it. */
export class Frames {
  static encode(opts: { body: unknown }): Buffer {
    const text = Buffer.from(JSON.stringify(opts.body), 'utf8');
    const head = Buffer.alloc(4);

    head.writeUInt32BE(text.length);

    return Buffer.concat([head, text]);
  }
}

/**
 * Reads the frames of one stream. Whatever the chunks, it holds the four bytes of a length and then one buffer of exactly that
 * length: no chunk, and no view of one, is kept.
 */
export class FrameDecoder {
  private readonly head = Buffer.alloc(4);
  private headed = 0;
  private body: Buffer | undefined;
  private filled = 0;

  /** Whether a frame has begun and is not whole. */
  get isMidFrame(): boolean {
    return this.headed > 0;
  }

  /**
   * Takes bytes of `chunk` up to the end of one frame: the frame, and the `rest` of the chunk to read next. `undefined` once the
   * chunk is used up. A length over `max` is told by itself, before a byte of the frame is held.
   */
  read(opts: {
    chunk: Buffer;
    max: number;
  }): { frame: Buffer; rest: Buffer } | { isTooLong: true } | undefined {
    const { chunk, max } = opts;
    let at = 0;

    if (this.body === undefined) {
      at = chunk.copy(this.head, this.headed);
      this.headed += at;

      if (this.headed < 4) {
        return undefined;
      }

      const length = this.head.readUInt32BE(0);

      if (length > max) {
        return { isTooLong: true };
      }

      this.body = Buffer.allocUnsafe(length);
    }

    const copied = chunk.copy(this.body, this.filled, at);

    this.filled += copied;

    if (this.filled < this.body.length) {
      return undefined;
    }

    const frame = this.body;

    this.body = undefined;
    this.filled = 0;
    this.headed = 0;

    return { frame, rest: chunk.subarray(at + copied) };
  }
}
