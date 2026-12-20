import type { IReleaseTable } from '#src/releases/common/index';
import { createHash, sign, verify } from 'node:crypto';
import { z } from 'zod';
import { MissReasons, PrebuiltConstants } from './constants.ts';
import { PrebuiltKeys } from './keys.ts';

/** What a pair says about itself. Signed as the exact bytes it is serialised to, never re-encoded. */
export interface IIndexPayload {
  /** `AtlasConstants.INDEX_FORMAT` of the atlas that built the index. */
  format: number;
  /** The commit the index was built from. */
  sha: string;
  /** `owner/name`, lowercase: a pair is never valid for another repository. */
  repo: string;
  /** The atlas version that built it; informational. */
  atlas: string;
  /** When it was built; informational. */
  builtAt: string;
  /** The size of the decompressed index. */
  bytes: number;
  /** sha256 of the gz, hex. */
  digest: string;
  /** The fingerprint of the repository's tags when it was built (what `GitRepository.lsRemote` computes). */
  tags: string;
  history: boolean;
  releases: IReleaseTable;
}

const isReleaseTable = (value: unknown): value is IReleaseTable => {
  return (
    typeof value === 'object' &&
    value !== null &&
    'releases' in value &&
    typeof value.releases === 'object' &&
    value.releases !== null &&
    'changelogs' in value &&
    Array.isArray(value.changelogs) &&
    'livePackages' in value &&
    Array.isArray(value.livePackages) &&
    'packageMap' in value &&
    Array.isArray(value.packageMap)
  );
};

const PayloadSchema = z.strictObject({
  format: z.number().int().positive(),
  sha: z.string().regex(/^[0-9a-f]{40}$/),
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  atlas: z.string().min(1),
  builtAt: z.string().min(1),
  bytes: z.number().int().positive(),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  tags: z.string(),
  history: z.boolean(),
  // The table as written: a schema object would put its own keys first, and the order is the signed bytes'.
  releases: z.custom<IReleaseTable>(isReleaseTable),
});

const EnvelopeSchema = z.strictObject({ payload: z.string(), signature: z.string() });

export type TPairCheck = { ok: true; payload: IIndexPayload } | { ok: false; reason: string };

const miss = (opts: { reason: string }): TPairCheck => {
  return { ok: false, reason: opts.reason };
};

export class Envelope {
  /** The envelope's text: the payload as base64 of the bytes signed, and the ed25519 signature over them. */
  static sign(opts: { payload: IIndexPayload; privateKey: string }): string {
    const bytes = Buffer.from(JSON.stringify(opts.payload));
    const signature = sign(null, bytes, PrebuiltKeys.privateKeyOf({ base64: opts.privateKey }));

    return `${JSON.stringify({ payload: bytes.toString('base64'), signature: signature.toString('base64') })}\n`;
  }

  /**
   * An envelope is usable only when a listed key verifies the signature over the payload bytes and the
   * payload has the shape of one. What it says about the commit, the repository and the format is the
   * reader's to compare, and the gz it names is checked by `Envelope.verifyPair`.
   */
  static verify(opts: { envelope: string; keys: string[] }): TPairCheck {
    let text: unknown;

    try {
      text = JSON.parse(opts.envelope);
    } catch {
      return miss({ reason: MissReasons.MALFORMED });
    }

    const parsed = EnvelopeSchema.safeParse(text);

    if (!parsed.success) {
      return miss({ reason: MissReasons.MALFORMED });
    }

    const payloadBytes = Buffer.from(parsed.data.payload, 'base64');
    const signature = Buffer.from(parsed.data.signature, 'base64');

    if (signature.length !== PrebuiltConstants.SIGNATURE_BYTES) {
      return miss({ reason: MissReasons.MALFORMED });
    }

    const signed = opts.keys.some((base64) => {
      const key = PrebuiltKeys.publicKeyOf({ base64 });

      return key !== undefined && verify(null, payloadBytes, key, signature);
    });

    if (!signed) {
      return miss({ reason: MissReasons.SIGNATURE });
    }

    let payload: ReturnType<typeof PayloadSchema.safeParse>;

    try {
      payload = PayloadSchema.safeParse(JSON.parse(payloadBytes.toString('utf8')));
    } catch {
      return miss({ reason: MissReasons.MALFORMED });
    }

    if (!payload.success) {
      return miss({ reason: MissReasons.MALFORMED });
    }

    // The schema checks the parts a reader relies on; the release table is read as JSON by its own store.
    return { ok: true, payload: payload.data };
  }

  /** An envelope that verifies, and a gz whose sha256 is the digest the payload signed. */
  static verifyPair(opts: { envelope: string; gz: Uint8Array; keys: string[] }): TPairCheck {
    const checked = Envelope.verify(opts);

    if (!checked.ok) {
      return checked;
    }

    return createHash('sha256').update(opts.gz).digest('hex') === checked.payload.digest
      ? checked
      : miss({ reason: MissReasons.DIGEST });
  }
}
