import { randomInt } from 'node:crypto';
import { isIP } from 'node:net';
import { connect } from 'node:tls';
import type { TLSSocket } from 'node:tls';
import { DurationUnits } from '@venizia/vulcan-okf';
import { QuantitySchemas } from '../config/common/schema.ts';
import { RecordValue } from '../common/record.ts';
import { BatchAck } from './batch-ack.ts';
import type { IShipBatch } from './batch-ack.ts';
import { ShipDeadReasons, ShipStatuses, TransportLimits } from './constants.ts';
import { FrameReader } from './frame-reader.ts';
import { Frames } from './frames.ts';
import type { TFrame } from './frame-reader.ts';
import { ServerPins } from './server-pins.ts';
import type { ITlsTrust } from './server-pins.ts';
import type { IShipRow, IShipSender, TShipOutcome } from './types.ts';

/** What a tcp shipper needs: the address, the secrets already read, how the server is trusted, and the wait. */
export interface ITcpSenderOptions {
  host: string;
  port: number;
  origin: string;
  /** For one batch in all: the connection, the token and the ack. */
  timeoutMs: number;
  /** Sent in the first frame, only to `host`. */
  token?: string;
  tls: ITlsTrust;
}

/**
 * Sends a batch over TLS 1.3 as frames: a length of four bytes, big-endian, then JSON. One connection per batch, so there is no
 * state to keep between batches and nothing to close when the shipper leaves.
 */
export class TcpSender implements IShipSender {
  constructor(private readonly opts: ITcpSenderOptions) {}

  async send(opts: { rows: IShipRow[] }): Promise<TShipOutcome> {
    const batch = BatchAck.of(opts);

    if (batch.events.length === 0) {
      return { status: ShipStatuses.SENT, ackedSeq: batch.last, dead: batch.dead };
    }

    // One batch per connection, so the number is a random one: no ack written ahead of the batch can name it.
    const sent = randomInt(1, 2 ** 31);
    const frame = Frames.encode({
      body: { v: 1, origin: this.opts.origin, batch: sent, events: batch.events },
    });

    if (frame.length > TransportLimits.MAX_FRAME_BYTES) {
      return {
        status: ShipStatuses.SPLIT,
        error: 'the batch is longer than a frame may be',
        reason: ShipDeadReasons.TOO_BIG,
      };
    }

    const { token } = this.opts;
    const greeting =
      token === undefined ? undefined : Frames.encode({ body: { v: 1, op: 'auth', token } });

    if (greeting !== undefined && greeting.length > TransportLimits.MAX_AUTH_FRAME_BYTES) {
      return {
        status: ShipStatuses.HALT,
        error: 'the token is too long for the first frame of a connection',
      };
    }

    let isPinWrong = false;
    let socket: TLSSocket | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;

    try {
      socket = this.open({
        onMismatch: () => {
          isPinWrong = true;
        },
      });

      const answers = new FrameReader({ socket });

      deadline = setTimeout(() => {
        return answers.stop({ reason: 'no answer in time' });
      }, this.opts.timeoutMs);

      const outcome = await this.exchange({ socket, answers, greeting, frame, batch, sent });

      return isPinWrong
        ? {
            status: ShipStatuses.HALT,
            error: 'the certificate of the server matches none of the pins',
          }
        : outcome;
    } catch (error) {
      return this.failed({ error: error instanceof Error ? error.message : String(error) });
    } finally {
      clearTimeout(deadline);
      socket?.destroy();
    }
  }

  private open(opts: { onMismatch: () => void }): TLSSocket {
    const { host, port, tls } = this.opts;

    return connect({
      host,
      port,
      // An address is not a server name (RFC 6066); the certificate is still checked against it.
      ...(isIP(host) === 0 ? { servername: host } : {}),
      minVersion: TransportLimits.TLS_FLOOR.NAME,
      ...ServerPins.options({ tls, onMismatch: opts.onMismatch }),
    });
  }

  private async exchange(opts: {
    socket: TLSSocket;
    answers: FrameReader;
    greeting: Buffer | undefined;
    frame: Buffer;
    batch: IShipBatch;
    sent: number;
  }): Promise<TShipOutcome> {
    const { socket, answers } = opts;

    // Nothing is written before the handshake and its checks are done: the token goes to no server that failed them.
    const isOpen = await answers.opened();

    if (!isOpen) {
      return this.failed({ error: answers.reason });
    }

    if (opts.greeting !== undefined) {
      socket.write(opts.greeting);

      const greeted = await answers.next();
      const refusal = this.authRefusal({ frame: greeted });

      if (refusal !== undefined) {
        return refusal;
      }
    }

    if (!answers.isDrained()) {
      return this.failed({ error: 'the server answered before the batch was sent' });
    }

    socket.write(opts.frame);

    const answer = await answers.next();
    const read = this.read({ frame: answer });

    if ('outcome' in read) {
      return read.outcome;
    }

    return read.status === 200
      ? BatchAck.taken({ body: read.body, sent: opts.sent, batch: opts.batch })
      : this.refused(read);
  }

  /** The status of an answer in this protocol version, or the outcome of one that has none. */
  private read(opts: {
    frame: TFrame;
  }): { status: number; body: Record<string, unknown> } | { outcome: TShipOutcome } {
    const { frame } = opts;

    if ('error' in frame) {
      return { outcome: this.failed(frame) };
    }

    const { body } = frame;

    if (!RecordValue.isRecord(body) || body['v'] !== 1 || typeof body['status'] !== 'number') {
      return { outcome: this.failed({ error: 'the answer of the server is not of protocol 1' }) };
    }

    return { status: body['status'], body };
  }

  /**
   * What an answer to the auth frame comes to when the exchange cannot go on. No event was sent yet and the frame holds only
   * the token, so a refusal is never one of the events: a 4xx other than 429 halts; a server that is restarting must not.
   */
  private authRefusal(opts: { frame: TFrame }): TShipOutcome | undefined {
    const read = this.read(opts);

    if ('outcome' in read) {
      return read.outcome;
    }

    const { status } = read;

    if (status === 200) {
      return undefined;
    }

    // 401, 403 and 426 have their own words; 400 and 413 would read as a refusal of events.
    const isRefusedFrame = status >= 400 && status < 500 && ![401, 403, 426, 429].includes(status);

    return isRefusedFrame
      ? {
          status: ShipStatuses.HALT,
          error: `the server refused the auth frame (status ${status}): check the token and the server`,
        }
      : this.refused(read);
  }

  private refused(opts: { status: number; body: Record<string, unknown> }): TShipOutcome {
    const { status } = opts;
    const retry = QuantitySchemas.duration({
      min: { value: 0, unit: DurationUnits.MILLISECOND },
      example: "{ value: 30, unit: 'second' }",
    }).safeParse(opts.body.retry);

    return BatchAck.refused({
      status,
      said: `status ${status}`,
      ...(status === 429 && retry.success ? BatchAck.waitOf({ retry: retry.data }) : {}),
    });
  }

  private failed(opts: { error: string }): TShipOutcome {
    return {
      status: ShipStatuses.RETRY,
      error: BatchAck.redact({ text: opts.error, token: this.opts.token }),
    };
  }
}
