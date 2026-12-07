import { createCipheriv, createDecipheriv } from 'node:crypto';
import { Fallback } from '../common/fallback.ts';
import { UdpConstants } from './constants.ts';
import type { IUdpSessionKeys } from './udp-keys.ts';
import { UdpWire } from './udp-wire.ts';

/**
 * The keys of one session on the client, and its send counter. It is never stored or resumed: a counter that went back would
 * use a nonce twice under the same key.
 */
export class UdpSession {
  private counter = 0;

  constructor(private readonly keys: IUdpSessionKeys) {}

  /** One DATA datagram under the next counter; `undefined` once the key has sent all it may. */
  seal(opts: { plaintext: Buffer }): Buffer | undefined {
    if (this.counter >= UdpConstants.COUNTER_LIMIT - 1 || !UdpWire.fits(opts)) {
      return undefined;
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

    return Buffer.concat([
      header,
      cipher.update(opts.plaintext),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
  }

  /** What the server sent under this session; `undefined` for any other datagram. Repeats are not told apart here. */
  open(opts: { datagram: Buffer }): { counter: number; plaintext: Buffer } | undefined {
    const data = UdpWire.dataOf(opts);

    if (data === undefined || !data.sessionId.equals(this.keys.sessionId)) {
      return undefined;
    }

    return Fallback.of({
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
  }

  /** Four zero bytes, then the counter. */
  private static nonce(opts: { counter: number }): Buffer {
    const nonce = Buffer.alloc(12);

    nonce.writeBigUInt64BE(BigInt(opts.counter), 4);

    return nonce;
  }
}
