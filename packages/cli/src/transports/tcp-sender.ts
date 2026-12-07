import { isIP } from 'node:net';
import { connect } from 'node:tls';
import type { TLSSocket } from 'node:tls';
import { RecordValue } from '../common/record.ts';
import { BatchAck } from './batch-ack.ts';
import type { IShipBatch } from './batch-ack.ts';
import { ShipDeadReasons, ShipStatuses, ShipperConstants, TransportLimits } from './constants.ts';
import { FrameReader } from './frame-reader.ts';
import type { TFrame } from './frame-reader.ts';
import { ServerPins } from './server-pins.ts';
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
  tls: { ca?: string; pins?: string[]; cert?: string; key?: string };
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

    const frame = TcpSender.frame({
      body: { v: 1, origin: this.opts.origin, batch: 1, events: batch.events },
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
      token === undefined ? undefined : TcpSender.frame({ body: { v: 1, op: 'auth', token } });

    if (greeting !== undefined && greeting.length > TransportLimits.MAX_AUTH_FRAME_BYTES) {
      return {
        status: ShipStatuses.HALT,
        error: 'the token is too long for the first frame of a connection',
      };
    }

    let isPinWrong = false;
    const socket = this.open({
      onMismatch: () => {
        isPinWrong = true;
      },
    });
    const answers = new FrameReader({ socket });
    const deadline = setTimeout(
      () => answers.stop({ reason: 'no answer in time' }),
      this.opts.timeoutMs,
    );

    try {
      const outcome = await this.exchange({ socket, answers, greeting, frame, batch });

      return isPinWrong
        ? {
            status: ShipStatuses.HALT,
            error: 'the certificate of the server matches none of the pins',
          }
        : outcome;
    } finally {
      clearTimeout(deadline);
      socket.destroy();
    }
  }

  private open(opts: { onMismatch: () => void }): TLSSocket {
    const { host, port, tls } = this.opts;
    const pins = tls.pins ?? [];

    return connect({
      host,
      port,
      // An address is not a server name (RFC 6066); the certificate is still checked against it.
      ...(isIP(host) === 0 ? { servername: host } : {}),
      // Said here, or `NODE_TLS_REJECT_UNAUTHORIZED=0` in the environment turns verification and the pin check off.
      rejectUnauthorized: true,
      minVersion: 'TLSv1.3',
      ...(tls.ca === undefined ? {} : { ca: tls.ca }),
      ...(tls.cert === undefined ? {} : { cert: tls.cert }),
      ...(tls.key === undefined ? {} : { key: tls.key }),
      ...(pins.length === 0
        ? {}
        : { checkServerIdentity: ServerPins.check({ pins, onMismatch: opts.onMismatch }) }),
    });
  }

  private async exchange(opts: {
    socket: TLSSocket;
    answers: FrameReader;
    greeting: Buffer | undefined;
    frame: Buffer;
    batch: IShipBatch;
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
      const refusal = this.refusalOf({ frame: greeted });

      if (refusal !== undefined) {
        return refusal;
      }
    }

    socket.write(opts.frame);

    const answer = await answers.next();

    return (
      this.refusalOf({ frame: answer }) ??
      BatchAck.taken({
        body: 'body' in answer ? answer.body : undefined,
        sent: 1,
        batch: opts.batch,
      })
    );
  }

  /** The outcome of a frame that does not let the exchange go on. */
  private refusalOf(opts: { frame: TFrame }): TShipOutcome | undefined {
    const { frame } = opts;

    if ('error' in frame) {
      return this.failed(frame);
    }

    const { body } = frame;

    if (!RecordValue.isRecord(body) || typeof body['status'] !== 'number') {
      return this.failed({ error: 'the answer of the server has no status' });
    }

    const { status, retryMs } = body;

    return status === 200
      ? undefined
      : BatchAck.refused({
          status,
          said: `status ${status}`,
          ...(typeof retryMs === 'number' && retryMs > 0
            ? { retryMs: TcpSender.wait({ ms: retryMs }) }
            : {}),
        });
  }

  private failed(opts: { error: string }): TShipOutcome {
    const { token } = this.opts;
    const text = token === undefined ? opts.error : opts.error.split(token).join('[token]');

    return { status: ShipStatuses.RETRY, error: text.slice(0, 200) };
  }

  private static wait(opts: { ms: number }): number {
    return Math.min(
      Math.max(opts.ms, TransportLimits.RETRY_AFTER_MIN_MS),
      ShipperConstants.BACKOFF_CAP_MS,
    );
  }

  private static frame(opts: { body: unknown }): Buffer {
    const text = Buffer.from(JSON.stringify(opts.body), 'utf8');
    const head = Buffer.alloc(4);

    head.writeUInt32BE(text.length);

    return Buffer.concat([head, text]);
  }
}
