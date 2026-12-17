import { createHash, createHmac } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import type { Database } from 'bun:sqlite';
import { Fallback } from '../common/fallback.ts';
import { RecordValue } from '../common/record.ts';
import { ActiveTransports } from './active.ts';
import { TransportLimits } from './constants.ts';

/**
 * What a halt is tied to: it ends when this changes. The HMAC, under the random key of the database, of the entry as the manifest
 * lists it (its `digest` stands for the whole tracked entry), its profile part, and what a replaced file changes: its stat, and for
 * the public files (CA, client certificate) a hash of the content too; or the env value. A secret file is never read. No other
 * entry takes part. A hook computes it for a halted name, so this is plain JSON and loads no package.
 */
export class HaltFingerprint {
  static of(opts: { root: string; db: Database; name: string }): string {
    const key =
      opts.db
        .query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'fingerprint_key'")
        .get()?.value ?? '';
    const { tracked, local } = ActiveTransports.rawOf({ root: opts.root, name: opts.name });
    const { secrets, certificates } = HaltFingerprint.refsOf({ tracked, local });
    const stamps = [
      ...secrets.map((ref) => {
        return HaltFingerprint.stampOf({ root: opts.root, ref, isPublic: false });
      }),
      ...certificates.map((ref) => {
        return HaltFingerprint.stampOf({ root: opts.root, ref, isPublic: true });
      }),
    ];

    return createHmac('sha256', key)
      .update(JSON.stringify({ tracked, local, stamps }))
      .digest('hex');
  }

  /** What an entry reads: its secrets (the token's and the client key) and its public files (the client certificate and the CA). */
  private static refsOf(opts: { tracked: unknown; local: unknown }): {
    secrets: Record<string, unknown>[];
    certificates: Record<string, unknown>[];
  } {
    const { tracked, local } = opts;
    const ca = RecordValue.isRecord(tracked) ? tracked['ca'] : undefined;
    const token = RecordValue.isRecord(local) ? local['token'] : undefined;
    const mtls = RecordValue.isRecord(local) ? local['mtls'] : undefined;

    const found = (refs: unknown[]): Record<string, unknown>[] => {
      return refs.filter((ref) => {
        return RecordValue.isRecord(ref);
      });
    };

    return {
      secrets: found([
        RecordValue.isRecord(token) ? (token['secret'] ?? token) : undefined,
        RecordValue.isRecord(mtls) ? mtls['key'] : undefined,
      ]),
      certificates: found([
        RecordValue.isRecord(mtls) ? mtls['certificate'] : undefined,
        typeof ca === 'string' ? { file: ca } : undefined,
      ]),
    };
  }

  private static stampOf(opts: {
    root: string;
    ref: Record<string, unknown>;
    isPublic: boolean;
  }): string {
    const { env, file } = opts.ref;

    if (typeof env === 'string') {
      return `env:${process.env[env] ?? ''}`;
    }

    if (typeof file !== 'string') {
      return '';
    }

    return Fallback.of({
      read: () => {
        const path = isAbsolute(file) ? file : resolve(opts.root, file);
        const stat = lstatSync(path);
        // Only a regular file of a usual size is opened: a pipe would hold the hook.
        const content =
          opts.isPublic && stat.isFile() && stat.size <= TransportLimits.MAX_HASHED_FILE_BYTES
            ? createHash('sha256').update(readFileSync(path)).digest('hex')
            : '';

        return `file:${stat.dev}:${stat.ino}:${stat.mtimeMs}:${stat.size}:${content}`;
      },
      orElse: 'file:missing',
    });
  }
}
