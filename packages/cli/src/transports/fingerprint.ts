import { createHmac } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import type { Database } from 'bun:sqlite';
import { Fallback } from '../common/fallback.ts';
import { RecordValue } from '../common/record.ts';
import { ActiveTransports } from './active.ts';

/**
 * What a halt is tied to: it ends when this changes. The HMAC, under the random key of the database, of the entry as the manifest
 * lists it (its `digest` stands for the whole tracked entry), its profile part, and what a replaced secret changes (the stat of its
 * file, or the env value). No secret file is read, and no other entry takes part. A hook computes it for a halted name, so this
 * is plain JSON and loads no package.
 */
export class HaltFingerprint {
  static of(opts: { root: string; db: Database; name: string }): string {
    const key =
      opts.db
        .query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'fingerprint_key'")
        .get()?.value ?? '';
    const { tracked, local } = ActiveTransports.rawOf({ root: opts.root, name: opts.name });
    const stamps = HaltFingerprint.refsOf({ local }).map((ref) =>
      HaltFingerprint.stampOf({ root: opts.root, ref }),
    );

    return createHmac('sha256', key)
      .update(JSON.stringify({ tracked, local, stamps }))
      .digest('hex');
  }

  /** The secret references of a profile entry that is used: the token's secret and the client key. */
  private static refsOf(opts: { local: unknown }): Record<string, unknown>[] {
    const { local } = opts;

    if (!RecordValue.isRecord(local)) {
      return [];
    }

    const { token, mtls } = local;

    return [
      RecordValue.isRecord(token) ? (token['secret'] ?? token) : undefined,
      RecordValue.isRecord(mtls) ? mtls['key'] : undefined,
    ].filter((ref) => RecordValue.isRecord(ref));
  }

  private static stampOf(opts: { root: string; ref: Record<string, unknown> }): string {
    const { env, file } = opts.ref;

    if (typeof env === 'string') {
      return `env:${process.env[env] ?? ''}`;
    }

    if (typeof file !== 'string') {
      return '';
    }

    return Fallback.of({
      read: () => {
        const stat = lstatSync(isAbsolute(file) ? file : resolve(opts.root, file));

        return `file:${stat.dev}:${stat.ino}:${stat.mtimeMs}:${stat.size}`;
      },
      orElse: 'file:missing',
    });
  }
}
