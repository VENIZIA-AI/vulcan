import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { closeSync, openSync, unlinkSync, writeFileSync } from 'node:fs';
import { getError } from '@venizia/ignis-helpers/core';
import { TextValue } from '@venizia/vulcan/board';
import { IngestTlsFile } from './tls-file.ts';

/** The Ed25519 key a udp server signs its handshakes with. Its public half, in base64, is the `serverKey` of a client. */
export class IngestUdpKey {
  /** Makes the key file, closed to other users, and returns the public half. It writes over nothing. */
  static make(opts: { file: string }): string {
    const { privateKey } = generateKeyPairSync('ed25519');
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    const descriptor = IngestUdpKey.create(opts);

    try {
      writeFileSync(descriptor, pem);
    } catch (error) {
      // Half a key would stand in the way of the next one.
      unlinkSync(opts.file);
      throw error;
    } finally {
      closeSync(descriptor);
    }

    return IngestUdpKey.publicOf({ key: privateKey }).toString('base64');
  }

  /** A new file, closed to other users, open to be written. */
  private static create(opts: { file: string }): number {
    try {
      return openSync(opts.file, 'wx', 0o600);
    } catch (error) {
      const isThere = error instanceof Error && 'code' in error && error.code === 'EEXIST';

      throw getError({
        message: isThere
          ? `${opts.file} is there already: a key is never written over`
          : `${opts.file} cannot be written: ${TextValue.messageOf({ error })}`,
      });
    }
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
