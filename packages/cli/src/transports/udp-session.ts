import { createCipheriv, createDecipheriv } from 'node:crypto';
import { Fallback } from '../common/fallback.ts';
import { UdpConstants, UdpSealRefusals } from './constants.ts';
import type { TUdpSealRefusal } from './types.ts';
import type { IUdpSessionKeys } from './udp-keys.ts';
import { UdpReplayWindow } from './udp-replay.ts';
import { UdpWire } from './udp-wire.ts';

/**
 * The keys of one end of a session, its send counter and the window of what it has received. It is never stored or
 * resumed: a counter that went back would use a nonce twice under the same key.
 */
export class UdpSession {
  private counter = 0;
  private readonly replay = new UdpReplayWindow();

  constructor(private readonly keys: IUdpSessionKeys) {}

  /** The server's end: it sends under the key the client reads with, and reads under the other. */
  static ofServer(opts: { keys: IUdpSessionKeys }): UdpSession {
    const { sessionId, clientToServer, serverToClient } = opts.keys;

    return new UdpSession({
      sessionId,
      clientToServer: serverToClient,
      serverToClient: clientToServer,
    });
  }

  /**
   * One DATA datagram under the next counter. `refused` says why there is none: a plaintext too big for a datagram, or a key
   * that has sent all it may and must be renewed.
   */
  seal(opts: { plaintext: Buffer }): { datagram: Buffer } | { refused: TUdpSealRefusal } {
    if (!UdpWire.fits(opts)) {
      return { refused: UdpSealRefusals.TOO_BIG };
    }

    if (this.counter >= UdpConstants.COUNTER_LIMIT - 1) {
      return { refused: UdpSealRefusals.SPENT };
    }

    const header = UdpWire.header({ sessionId: this.keys.sessionId, counter: this.counter });
    const cipher = createCipheriv(
      'aes-256-gcm',
      this.keys.clientToServer,
      UdpSession.nonce({ counter: this.counter }),
      { authTagLength: UdpConstants.TAG_BYTES },
    );

    this.counter += 1;
    cipher.setAAD(header);

    return {
      datagram: Buffer.concat([
        header,
        cipher.update(opts.plaintext),
        cipher.final(),
        cipher.getAuthTag(),
      ]),
    };
  }

  /**
   * What the other end sent under this session, each counter once; `undefined` for any other datagram. The window is asked
   * before the GCM and moved only after the tag verified.
   */
  open(opts: { datagram: Buffer }): { counter: number; plaintext: Buffer } | undefined {
    const data = UdpWire.dataOf(opts);

    if (
      data === undefined ||
      !data.sessionId.equals(this.keys.sessionId) ||
      !this.replay.isFresh({ counter: data.counter })
    ) {
      return undefined;
    }

    const opened = Fallback.of({
      read: () => {
        const decipher = createDecipheriv(
          'aes-256-gcm',
          this.keys.serverToClient,
          UdpSession.nonce({ counter: data.counter }),
          { authTagLength: UdpConstants.TAG_BYTES },
        );

        decipher.setAAD(data.header);
        decipher.setAuthTag(data.sealed.subarray(-UdpConstants.TAG_BYTES));

        const plaintext = Buffer.concat([
          decipher.update(data.sealed.subarray(0, -UdpConstants.TAG_BYTES)),
          decipher.final(),
        ]);

        return { counter: data.counter, plaintext };
      },
      orElse: undefined,
    });

    if (opened !== undefined) {
      this.replay.mark({ counter: opened.counter });
    }

    return opened;
  }

  /** Four zero bytes, then the counter. */
  private static nonce(opts: { counter: number }): Buffer {
    const nonce = Buffer.alloc(12);

    nonce.writeBigUInt64BE(BigInt(opts.counter), 4);

    return nonce;
  }
}
