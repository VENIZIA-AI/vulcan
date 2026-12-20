import { createHash, X509Certificate } from 'node:crypto';
import { checkServerIdentity } from 'node:tls';
import type { PeerCertificate } from 'node:tls';
import { TransportLimits } from './constants.ts';

/** What a connection trusts, as both stream senders pass it to Bun. */
export interface ITlsTrust {
  ca?: string;
  pins?: string[];
  cert?: string;
  key?: string;
}

/** The pinned keys of a server: a connection to one with another key is refused before anything is sent. */
export class ServerPins {
  /** The pin of a certificate: sha256 of the DER of its public key (SPKI), lowercase hex. */
  static pinOf(opts: { raw: Buffer }): string {
    const key = new X509Certificate(opts.raw).publicKey.export({ type: 'spki', format: 'der' });

    return createHash('sha256').update(key).digest('hex');
  }

  /** The TLS options of a stream sender: the floor, the trust and the pin check; `fetch` and `node:tls` take the same ones. */
  static options(opts: { tls: ITlsTrust; onMismatch: () => void }) {
    const { ca, cert, key, pins = [] } = opts.tls;

    return {
      minVersion: TransportLimits.TLS_FLOOR.NAME,
      // Said here, or `NODE_TLS_REJECT_UNAUTHORIZED=0` in the environment turns verification and the pin check off.
      rejectUnauthorized: true,
      ...(ca === undefined ? {} : { ca }),
      ...(cert === undefined ? {} : { cert }),
      ...(key === undefined ? {} : { key }),
      ...(pins.length === 0
        ? {}
        : { checkServerIdentity: ServerPins.check({ pins, onMismatch: opts.onMismatch }) }),
    };
  }

  /** The `checkServerIdentity` of a connection with pins; `onMismatch` tells the caller that a pin is why it failed. */
  static check(opts: { pins: string[]; onMismatch: () => void }) {
    return (host: string, cert: PeerCertificate) => {
      const failed = checkServerIdentity(host, cert);

      if (failed !== undefined) {
        return failed;
      }

      if (opts.pins.includes(ServerPins.pinOf({ raw: cert.raw }))) {
        return undefined;
      }

      opts.onMismatch();

      // eslint-disable-next-line @venizia/no-new-error -- checkServerIdentity refuses by returning an Error
      return new Error('tls pin mismatch');
    };
  }
}
