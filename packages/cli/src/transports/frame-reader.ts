import type { TLSSocket } from 'node:tls';
import { Fallback } from '../common/fallback.ts';
import { TransportLimits } from './constants.ts';
import { FrameDecoder } from './frames.ts';

/** One answer of the server, or why none came. */
export type TFrame = { body: unknown } | { error: string };

/** Reads the frames of one connection as they are asked for. Once the connection is over it says why, and holds nothing more. */
export class FrameReader {
  /** Why the connection is over, once it is. */
  reason = '';

  /** What came and is not decoded yet. */
  private held: Buffer = Buffer.alloc(0);
  private readonly decoder = new FrameDecoder();
  private isOpen = false;
  private wake: () => void = () => {};

  constructor(private readonly opts: { socket: TLSSocket }) {
    const { socket } = opts;

    socket.once('secureConnect', () => {
      this.isOpen = true;
      this.wake();
    });
    socket.on('data', (chunk: Buffer) => {
      // A server that sends more than an answer is not read further.
      if (this.held.length + chunk.length > TransportLimits.MAX_ANSWER_BYTES + 4) {
        this.stop({ reason: 'the answer of the server is longer than an ack' });

        return;
      }

      this.held = Buffer.concat([this.held, chunk]);
      this.wake();
    });
    socket.on('error', (error) => {
      return this.stop({ reason: error.message });
    });
    socket.on('close', () => {
      return this.stop({ reason: 'the server closed the connection' });
    });
  }

  /** Whether nothing the server sent is waiting to be read. */
  isDrained(): boolean {
    return this.held.length === 0 && !this.decoder.isMidFrame;
  }

  /** Ends the connection; the first reason said is the one kept. */
  stop(opts: { reason: string }): void {
    this.reason ||= opts.reason;
    this.opts.socket.destroy();
    this.wake();
  }

  /** `true` once the handshake and its checks are done; `false` when the connection ended first. */
  async opened(): Promise<boolean> {
    while (!this.isOpen && this.reason === '') {
      // oxlint-disable-next-line no-await-in-loop -- waits for the next thing the socket does
      await this.changed();
    }

    return this.isOpen && this.reason === '';
  }

  async next(): Promise<TFrame> {
    for (;;) {
      const read = this.decoder.read({ chunk: this.held, max: TransportLimits.MAX_ANSWER_BYTES });

      if (read !== undefined && 'isTooLong' in read) {
        this.stop({ reason: 'the answer of the server is longer than an ack' });

        return { error: this.reason };
      }

      // A frame that arrived is read even when the server closed behind it, as it does after a 413.
      if (read !== undefined) {
        this.held = read.rest;

        return FrameReader.parse({ text: read.frame.toString('utf8') });
      }

      this.held = Buffer.alloc(0);

      if (this.reason !== '') {
        return { error: this.reason };
      }

      // oxlint-disable-next-line no-await-in-loop -- waits for the next thing the socket does
      await this.changed();
    }
  }

  private async changed(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.wake = resolve;
    });
  }

  private static parse(opts: { text: string }): TFrame {
    // The parser quotes the server's bytes, which may echo what was sent: none of it is kept.
    return Fallback.of({
      read: () => {
        const body: unknown = JSON.parse(opts.text);

        return { body };
      },
      orElse: { error: 'the answer of the server is no JSON' },
    });
  }
}
