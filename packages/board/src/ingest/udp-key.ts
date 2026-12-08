import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { lstatSync, writeFileSync } from 'node:fs';
import { getError } from '@venizia/ignis-helpers/core';
import { Fallback } from '@venizia/vulcan/board/shared';
import { IngestTlsFile } from './tls-file.ts';

/** The Ed25519 key a udp server signs its handshakes with. Its public half, in base64, is the `serverKey` of a client. */
export class IngestUdpKey {
  /** Makes the key file, closed to other users, and returns the public half. It writes over nothing. */
  static make(opts: { file: string }): string {
    const { privateKey } = generateKeyPairSync('ed25519');
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    const isWritten = Fallback.of({
      read: () => {
        writeFileSync(opts.file, pem, { flag: 'wx', mode: 0o600 });

        return true;
      },
      orElse: false,
    });

    if (!isWritten) {
      const isThere = Fallback.of({ read: () => lstatSync(opts.file), orElse: undefined });

      throw getError({
        message:
          isThere === undefined
            ? `${opts.file} cannot be written: does its folder exist?`
            : `${opts.file} is there already: a key is never written over`,
      });
    }

    return IngestUdpKey.publicOf({ key: privateKey }).toString('base64');
  }

  /** A plain file, no link, that no one else can read. */
  static load(opts: { file: string }): { signingKey: KeyObject; serverKey: Buffer } {
    const signingKey = createPrivateKey(IngestTlsFile.key({ ...opts, isLinkRefused: true }));

    if (signingKey.asymmetricKeyType !== 'ed25519') {
      throw getError({ message: `${opts.file} is not an Ed25519 key: make one with key new` });
    }

    return { signingKey, serverKey: IngestUdpKey.publicOf({ key: signingKey }) };
  }

  /** The 32 raw bytes of the public half. */
  private static publicOf(opts: { key: KeyObject }): Buffer {
    const { x = '' } = createPublicKey(opts.key).export({ format: 'jwk' });

    return Buffer.from(x, 'base64url');
  }
}
