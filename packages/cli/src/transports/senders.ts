import { X509Certificate, createHash, createPrivateKey } from 'node:crypto';
import type { Database } from 'bun:sqlite';
import { DurationMultipliers } from '@venizia/vulcan-okf';
import { Fallback } from '../common/fallback.ts';
import { RecordValue } from '../common/record.ts';
import { ConfigLoader } from '../config/index.ts';
import { OwnerProfile } from '../owner/profile.ts';
import { ActiveTransports } from './active.ts';
import { HaltFingerprint } from './fingerprint.ts';
import { HTTPSender } from './http-sender.ts';
import { TcpSender } from './tcp-sender.ts';
import { UdpSender } from './udp-sender.ts';
import type { IHTTPSenderOptions } from './http-sender.ts';
import { ShipStatuses, TransportLimits, TransportTypes } from './constants.ts';
import { TransportResolver } from './resolver.ts';
import type { IResolvedTransport } from './resolver.ts';
import { TransportSecrets } from './secrets.ts';
import type { IShipSender, TShipOutcome } from './types.ts';

/** What a shipper process needs of one entry that is not a parent: its sender, its batch limits and the halt fingerprint. */
export interface IBuiltSender {
  sender: IShipSender;
  batch: { events: number; bytes: number };
  fingerprint: string;
  /** The entry it was built from, when it passed every check. */
  entry?: IResolvedTransport;
}

/** A sender that only says why the entry cannot send: a halt, so the owner sees it once and fixes it. */
class RefusingSender implements IShipSender {
  constructor(private readonly reason: string) {}

  async send(): Promise<TShipOutcome> {
    return { status: ShipStatuses.HALT, error: this.reason };
  }
}

/** Builds the sender of an http, tcp or udp entry from the tracked config and this machine's profile. Only a shipper process loads this. */
export class TransportSenders {
  /** Every entry as the full config and the profile resolve it; none when the config cannot be read. */
  static async entries(opts: { root: string }): Promise<IResolvedTransport[]> {
    const loaded = await ConfigLoader.load({ root: opts.root });

    if (!loaded.ok) {
      return [];
    }

    const read = OwnerProfile.read({ root: opts.root });
    const local: unknown = read.ok ? read.profile?.board?.events?.transports : undefined;

    return TransportResolver.resolve({ tracked: loaded.config.events.transports, local }).entries;
  }

  /** The entry of `name`, or `undefined` when it is not active. */
  static async resolve(opts: {
    root: string;
    name: string;
  }): Promise<IResolvedTransport | undefined> {
    const entries = await TransportSenders.entries(opts);

    return entries.find((entry) => {
      return entry.name === opts.name && entry.isActive;
    });
  }

  /**
   * The sender of the http, tcp or udp entry `name` for a shipper process. One that cannot be built is a sender that only says why, so the
   * name halts with one note instead of a new process failing at every hook.
   */
  static async build(opts: {
    root: string;
    db: Database;
    name: string;
    origin: string;
  }): Promise<IBuiltSender> {
    const { root, db, name } = opts;
    const fingerprint = HaltFingerprint.of({ root, db, name });

    const refuse = (reason: string): IBuiltSender => {
      return {
        sender: new RefusingSender(reason),
        batch: { events: TransportLimits.BATCH_EVENTS, bytes: TransportLimits.BATCH_BYTES },
        fingerprint,
      };
    };

    const loaded = await ConfigLoader.load({ root });

    if (!loaded.ok) {
      return refuse('the config cannot be loaded: run vulcan project doctor');
    }

    const read = OwnerProfile.read({ root });
    const local: unknown = read.ok ? read.profile?.board?.events?.transports : undefined;
    const { entries, problems } = TransportResolver.resolve({
      tracked: loaded.config.events.transports,
      local,
    });
    const entry = entries.find((one) => {
      return one.name === name && one.isActive;
    });

    if (entry === undefined) {
      const said = problems.find((problem) => {
        return problem.name === name;
      })?.message;

      return refuse(said ?? 'the config and the profile do not have it as an active entry');
    }

    if (!TransportSenders.isSynced({ root, entry })) {
      return refuse('the config changed since the last sync: run vulcan project sync');
    }

    const built =
      entry.tracked.type === TransportTypes.UDP
        ? TransportSenders.datagram({ root, db, entry, origin: opts.origin })
        : TransportSenders.stream({ root, db, entry, origin: opts.origin });

    return built === undefined
      ? refuse('it is not an http, tcp or udp entry')
      : { ...built, entry };
  }

  /** The sender of a udp entry: the token and the pinned server key of the profile, the rest from the config. */
  static datagram(opts: {
    root: string;
    db: Database;
    entry: IResolvedTransport;
    origin: string;
  }): IBuiltSender | undefined {
    const { entry } = opts;
    const { tracked, local } = entry;

    if (
      !tracked.use ||
      tracked.type !== TransportTypes.UDP ||
      !local?.use ||
      !('serverKey' in local)
    ) {
      return undefined;
    }

    const batch = { events: TransportLimits.BATCH_EVENTS, bytes: TransportLimits.BATCH_BYTES };
    const fingerprint = HaltFingerprint.of({ root: opts.root, db: opts.db, name: entry.name });
    const found = TransportSecrets.read({ root: opts.root, ref: local.token });

    if ('problem' in found) {
      return {
        sender: new RefusingSender(`the token cannot be used: ${found.problem}`),
        batch,
        fingerprint,
      };
    }

    const sender = new UdpSender({
      host: tracked.host,
      port: tracked.port,
      family: tracked.family,
      window: tracked.window,
      rotate: {
        ms: DurationMultipliers.toMilliseconds(tracked.rotate.interval),
        packets: tracked.rotate.packets,
      },
      origin: opts.origin,
      token: found.text,
      serverKey: local.serverKey,
    });

    return { sender, batch, fingerprint };
  }

  /**
   * Whether the entry of the config is the one the last sync saw. The cursor and the halt follow the manifest and a request follows
   * the config, so a request goes out only when they are the same.
   */
  static isSynced(opts: { root: string; entry: IResolvedTransport }): boolean {
    const held = ActiveTransports.rawOf({ root: opts.root, name: opts.entry.name }).tracked;
    const digest = createHash('sha256').update(JSON.stringify(opts.entry.tracked)).digest('hex');

    return RecordValue.isRecord(held) && held['digest'] === digest;
  }

  private static isCertificate(opts: { text: string }): boolean {
    return Fallback.of({
      read: () => {
        return new X509Certificate(opts.text).raw.length > 0;
      },
      orElse: false,
    });
  }

  private static isPair(opts: { cert: string; key: string }): boolean {
    return Fallback.of({
      read: () => {
        return new X509Certificate(opts.cert).checkPrivateKey(createPrivateKey(opts.key));
      },
      orElse: false,
    });
  }

  /** The sender of a stream entry, http or tcp: both take the same token, CA, pins and client certificate. */
  static stream(opts: {
    root: string;
    db: Database;
    entry: IResolvedTransport;
    origin: string;
    /** A test replaces the network of an http entry. */
    fetcher?: IHTTPSenderOptions['fetcher'];
  }): IBuiltSender | undefined {
    const { entry } = opts;
    const { tracked, local } = entry;

    if (
      !tracked.use ||
      (tracked.type !== TransportTypes.HTTP && tracked.type !== TransportTypes.TCP) ||
      !local?.use ||
      (local.type !== TransportTypes.HTTP && local.type !== TransportTypes.TCP)
    ) {
      return undefined;
    }

    const batch = tracked.batch;
    const fingerprint = HaltFingerprint.of({ root: opts.root, db: opts.db, name: entry.name });

    const refuse = (reason: string): IBuiltSender => {
      return {
        sender: new RefusingSender(reason),
        batch,
        fingerprint,
      };
    };

    let token: string | undefined;

    if (local.token.use) {
      const found = TransportSecrets.read({ root: opts.root, ref: local.token.secret });

      if ('problem' in found) {
        return refuse(`the token cannot be used: ${found.problem}`);
      }

      // A header cannot carry these, and a request that fails for it would be tried again for good.
      if (
        ['\r', '\n', '\0'].some((character) => {
          return found.text.includes(character);
        })
      ) {
        return refuse('the token holds a line break or a NUL');
      }

      token = found.text;
    }

    let ca: string | undefined;

    if (tracked.tls.ca !== undefined) {
      const { file } = tracked.tls.ca;
      const found = TransportSecrets.file({ root: opts.root, file, isSecret: false });

      if ('problem' in found) {
        return refuse(`the CA file ${file} cannot be used: it ${found.problem}`);
      }

      if (!TransportSenders.isCertificate({ text: found.text })) {
        return refuse(`the CA file ${file} is not a PEM certificate`);
      }

      ca = found.text;
    }

    let cert: string | undefined;
    let key: string | undefined;

    if (local.mtls.use) {
      const certificate = TransportSecrets.file({
        root: opts.root,
        file: local.mtls.certificate.file,
        isSecret: false,
      });

      if ('problem' in certificate) {
        return refuse(`the client certificate cannot be used: the file ${certificate.problem}`);
      }

      const found = TransportSecrets.read({ root: opts.root, ref: local.mtls.key });

      if ('problem' in found) {
        return refuse(`the client key cannot be used: ${found.problem}`);
      }

      cert = certificate.text;
      key = found.text;

      if (!TransportSenders.isPair({ cert, key })) {
        return refuse(
          'the client certificate and its key are not a PEM pair that belongs together',
        );
      }
    }

    const shared = {
      origin: opts.origin,
      timeoutMs: DurationMultipliers.toMilliseconds(tracked.timeout),
      ...(token === undefined ? {} : { token }),
      tls: {
        ...(ca === undefined ? {} : { ca }),
        ...(tracked.tls.pins === undefined ? {} : { pins: tracked.tls.pins }),
        ...(cert === undefined || key === undefined ? {} : { cert, key }),
      },
    };
    const sender =
      tracked.type === TransportTypes.HTTP
        ? new HTTPSender({
            ...shared,
            url: tracked.url,
            ...(opts.fetcher === undefined ? {} : { fetcher: opts.fetcher }),
          })
        : new TcpSender({ ...shared, host: tracked.host, port: tracked.port });

    return { sender, batch, fingerprint };
  }
}
