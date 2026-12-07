import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import type { Database } from 'bun:sqlite';
import { Fallback } from '../common/fallback.ts';
import { ConfigLoader } from '../config/index.ts';
import { OwnerProfile } from '../owner/profile.ts';
import { HaltFingerprint } from './fingerprint.ts';
import { HttpSender } from './http-sender.ts';
import { ShipStatuses, TransportTypes } from './constants.ts';
import { TransportResolver } from './resolver.ts';
import type { IResolvedTransport } from './resolver.ts';
import { TransportSecrets } from './secrets.ts';
import type { IShipSender, TShipOutcome } from './types.ts';

/** What a shipper process needs of one entry that is not a parent: its sender, its batch limits and the halt fingerprint. */
export interface IBuiltSender {
  sender: IShipSender;
  batch: { events: number; bytes: number };
  fingerprint: string;
}

/** A sender that only says why the entry cannot send: a halt, so the owner sees it once and fixes it. */
class RefusingSender implements IShipSender {
  constructor(private readonly reason: string) {}

  async send(): Promise<TShipOutcome> {
    return { status: ShipStatuses.HALT, error: this.reason };
  }
}

/** Builds the sender of an http entry from the tracked config and this machine's profile. Only a shipper process loads this. */
export class TransportSenders {
  /** The entry of `name` as the full config and the profile resolve it, or `undefined` when it is not active. */
  static async resolve(opts: {
    root: string;
    name: string;
  }): Promise<IResolvedTransport | undefined> {
    const loaded = await ConfigLoader.load({ root: opts.root });

    if (!loaded.ok) {
      return undefined;
    }

    const read = OwnerProfile.read({ root: opts.root });
    const local: unknown = read.ok ? read.profile?.board?.events?.transports : undefined;

    return TransportResolver.resolve({
      tracked: loaded.config.events.transports,
      local,
    }).entries.find((entry) => entry.name === opts.name && entry.isActive);
  }

  static http(opts: {
    root: string;
    db: Database;
    entry: IResolvedTransport;
    origin: string;
  }): IBuiltSender | undefined {
    const { entry } = opts;
    const { tracked, local } = entry;

    if (
      !tracked.use ||
      tracked.type !== TransportTypes.HTTP ||
      !local?.use ||
      local.type !== TransportTypes.HTTP
    ) {
      return undefined;
    }

    const batch = tracked.batch;
    const fingerprint = HaltFingerprint.of({ root: opts.root, db: opts.db, name: entry.name });
    const text = (file: string): string | undefined =>
      Fallback.of({
        read: () => readFileSync(isAbsolute(file) ? file : resolve(opts.root, file), 'utf8'),
        orElse: undefined,
      });
    const refuse = (reason: string): IBuiltSender => ({
      sender: new RefusingSender(reason),
      batch,
      fingerprint,
    });
    let token: string | undefined;

    if (local.token.use) {
      token = TransportSecrets.read({ root: opts.root, ref: local.token.secret });

      if (token === undefined) {
        return refuse('the token secret is missing, empty or not a regular file');
      }
    }

    const ca = tracked.tls.ca === undefined ? undefined : text(tracked.tls.ca.file);

    if (tracked.tls.ca !== undefined && ca === undefined) {
      return refuse(`the CA file ${tracked.tls.ca.file} cannot be read`);
    }

    let cert: string | undefined;
    let key: string | undefined;

    if (local.mtls.use) {
      cert = text(local.mtls.certificate.file);
      key = TransportSecrets.read({ root: opts.root, ref: local.mtls.key });

      if (cert === undefined || key === undefined) {
        return refuse('the client certificate or its key cannot be read');
      }
    }

    return {
      sender: new HttpSender({
        url: tracked.url,
        origin: opts.origin,
        timeoutMs: tracked.timeoutMs,
        ...(token === undefined ? {} : { token }),
        tls: {
          ...(ca === undefined ? {} : { ca }),
          ...(tracked.tls.pins === undefined ? {} : { pins: tracked.tls.pins }),
          ...(cert === undefined || key === undefined ? {} : { cert, key }),
        },
      }),
      batch,
      fingerprint,
    };
  }
}
