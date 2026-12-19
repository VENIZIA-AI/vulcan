import { isIP } from 'node:net';
import { z } from 'zod';
import { DurationUnits } from '@venizia/vulcan-okf';
import type { IDuration } from '@venizia/vulcan-okf';
import { QuantitySchemas, RemovedKeySchema } from '../../common/schema.ts';
import { TransportLimits, TransportTypes, UdpFamilies } from '../../../transports/constants.ts';

/** The lengths of time of a transport entry, as the config states them: the defaults and the bounds. */
class TransportDurations {
  static readonly TIMEOUT: IDuration = { value: 10, unit: DurationUnits.SECOND };
  static readonly TIMEOUT_MIN: IDuration = { value: 1, unit: DurationUnits.SECOND };
  static readonly TIMEOUT_MAX: IDuration = { value: 120, unit: DurationUnits.SECOND };
  static readonly ROTATE: IDuration = { value: 10, unit: DurationUnits.MINUTE };
  static readonly ROTATE_MIN: IDuration = { value: 1, unit: DurationUnits.MINUTE };
}

const LABEL = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?';

const HOSTNAME = new RegExp(`^${LABEL}(?:\\.${LABEL})*$`);

const NUMERIC = /^[0-9.]+$/;

/** The name of an entry: its key in the profile and in the cursor table. */
const NameSchema = z
  .string()
  .regex(TransportLimits.NAME, 'a-z, 0-9 and "-", 1 to 24 characters, starting with a letter')
  .refine(
    (name) => {
      return !TransportLimits.RESERVED_NAMES.includes(name);
    },
    {
      message: `not one of: ${TransportLimits.RESERVED_NAMES.join(', ')} (words of \`vulcan event ship\`)`,
    },
  );

/** A host name or an IP address, never a URL: no scheme, no port, no path, no brackets. */
const HostSchema = z
  .string()
  .max(253)
  .refine(
    (host) => {
      return isIP(host) !== 0 || (HOSTNAME.test(host) && !NUMERIC.test(host));
    },
    {
      message: 'a host name or an IP address, with no scheme, port, path or brackets',
    },
  );

const PortSchema = z.number().int().min(1).max(65_535);

/** A file inside the project: relative, no `..` segment, no backslash. */
const ProjectFileSchema = z.string().refine(
  (file) => {
    return (
      file.length > 0 &&
      !file.startsWith('/') &&
      !file.includes('\\') &&
      !file.split('/').some((part) => {
        return part === '..' || part === '';
      })
    );
  },
  { message: 'a path inside the project: relative, with no .. segment' },
);

const TlsSchema = z
  .strictObject({
    /** A CA file, inside the project, trusted instead of the system's for this destination. */
    ca: z.strictObject({ file: ProjectFileSchema }).optional(),
    /** sha256 of the SPKI DER of the server's leaf certificate, lowercase hex; the connection fails when none matches. */
    pins: z
      .array(z.string().regex(TransportLimits.PIN, '64 lowercase hex characters'))
      .min(1)
      .max(TransportLimits.PINS_MAX)
      .optional(),
  })
  .default({});

const BatchSchema = z
  .strictObject({
    /** The most events in one batch. */
    events: z
      .number()
      .int()
      .min(1)
      .max(TransportLimits.BATCH_EVENTS_MAX)
      .default(TransportLimits.BATCH_EVENTS),
    /** The most bytes in one batch. */
    bytes: z
      .number()
      .int()
      .min(1024)
      .max(TransportLimits.BATCH_BYTES_MAX)
      .default(TransportLimits.BATCH_BYTES),
  })
  .default({ events: TransportLimits.BATCH_EVENTS, bytes: TransportLimits.BATCH_BYTES });

const TimeoutSchema = QuantitySchemas.duration({
  min: TransportDurations.TIMEOUT_MIN,
  max: TransportDurations.TIMEOUT_MAX,
  example: `{ value: 10, unit: '${DurationUnits.SECOND}' }`,
}).default(TransportDurations.TIMEOUT);

/** The key it replaces is refused with what to do. */
const TimeoutMsGone = RemovedKeySchema.of({
  message:
    "renamed: write `timeout: { value: <the same number>, unit: 'millisecond' }`; `bun node_modules/.bin/vulcan config codemod quantities . --write` (or `bun node_modules/.bin/vulcan migrate apply`) rewrites the file",
});

const HTTPURLSchema = z.string().superRefine((text, context) => {
  const parsed = URL.parse(text);

  if (parsed === null || parsed.protocol !== 'https:') {
    context.addIssue({ code: 'custom', message: 'an https:// URL' });

    return;
  }

  if (parsed.username !== '' || parsed.password !== '') {
    context.addIssue({ code: 'custom', message: 'a URL with no user or password' });
  }

  if (parsed.hash !== '') {
    context.addIssue({ code: 'custom', message: 'a URL with no #fragment' });
  }
});

/** The key a udp server is trusted by is this machine's, not the repository's: a pull request must not choose whom to trust. */
const misplaced = (opts: {
  issue: { code?: string; keys?: unknown };
  type: string;
}): string | undefined => {
  const { code, keys } = opts.issue;

  if (
    opts.type !== TransportTypes.UDP ||
    code !== 'unrecognized_keys' ||
    !Array.isArray(keys) ||
    !keys.includes('serverKey')
  ) {
    return undefined;
  }

  const others = keys.filter((key) => {
    return key !== 'serverKey';
  });
  const rest = others.length > 0 ? `; also unknown: ${others.join(', ')}` : '';

  return `serverKey is not a setting of the tracked file: remove it here and put it in the udp entry of .agents/local/profile.json, next to sendTo${rest}`;
};

/** The two shapes of an entry: `use: false` carries the name and the type only. */
const entry = <TType extends string, TShape extends z.ZodRawShape>(opts: {
  type: TType;
  shape: TShape;
}) => {
  return z.discriminatedUnion('use', [
    z.strictObject(
      {
        /** The name of the entry, unique in the list: `a-z`, `0-9` and `-`, up to 24 characters, starting with a letter. */
        name: NameSchema,
        /** What kind of destination this is: `parent`, `http`, `tcp` or `udp`; the profile entry of the same name must say the same. */
        type: z.literal(opts.type),
        /** `false` switches the entry off for everyone; an off entry has no other field. */
        use: z.literal(false),
      },
      {
        error: (issue) => {
          return misplaced({ issue, type: opts.type });
        },
      },
    ),
    z.strictObject(
      {
        /** The name of the entry, unique in the list: `a-z`, `0-9` and `-`, up to 24 characters, starting with a letter. */
        name: NameSchema,
        /** What kind of destination this is: `parent`, `http`, `tcp` or `udp`; the profile entry of the same name must say the same. */
        type: z.literal(opts.type),
        /** `true` lists the entry as a destination; it ships on a machine only when that machine's profile also says `use: true`. */
        use: z.literal(true),
        ...opts.shape,
      },
      {
        error: (issue) => {
          return misplaced({ issue, type: opts.type });
        },
      },
    ),
  ]);
};

const ParentSchema = entry({ type: TransportTypes.PARENT, shape: {} });

const HTTPSchema = entry({
  type: TransportTypes.HTTP,
  shape: {
    /** The address events are posted to: `https://` only, no user, password or `#fragment`; a query is part of the address and must not hold a secret. */
    url: HTTPURLSchema,
    /** How the server is trusted: a CA file inside the project and, or, pinned keys. */
    tls: TlsSchema,
    /** How many events and bytes go in one request. */
    batch: BatchSchema,
    /** How long one request may take, from 1 to 120 seconds; default 10 seconds. */
    timeout: TimeoutSchema,
    /** Renamed to `timeout`. */
    timeoutMs: TimeoutMsGone,
    /** `{ use: true }` makes this entry the one that hands out flow numbers; at most one entry may. */
    allocate: z
      .discriminatedUnion('use', [
        z.strictObject({ use: z.literal(false) }),
        z.strictObject({ use: z.literal(true) }),
      ])
      .default({ use: false }),
  },
});

const TcpSchema = entry({
  type: TransportTypes.TCP,
  shape: {
    /** The server's host name or IP address, with no scheme, port or brackets. */
    host: HostSchema,
    /** The server's port. */
    port: PortSchema,
    /** How the server is trusted: a CA file inside the project and, or, pinned keys. */
    tls: TlsSchema,
    /** How many events and bytes go in one batch. */
    batch: BatchSchema,
    /** How long one batch may take, from 1 to 120 seconds; default 10 seconds. */
    timeout: TimeoutSchema,
    /** Renamed to `timeout`. */
    timeoutMs: TimeoutMsGone,
  },
});

const UdpSchema = entry({
  type: TransportTypes.UDP,
  shape: {
    /** The server's host name or IP address, with no scheme, port or brackets. */
    host: HostSchema,
    /** The server's port. */
    port: PortSchema,
    /** The address family to send over: `ip4` or `ip6`; an IP literal in `host` must be of this family. */
    family: z.enum([UdpFamilies.IP4, UdpFamilies.IP6]),
    /** When the session key is renewed: after this long or this many packets, whichever comes first. */
    rotate: z
      .strictObject(
        {
          /** The time between renewals, at least 1 minute; default 10 minutes. */
          interval: QuantitySchemas.duration({
            min: TransportDurations.ROTATE_MIN,
            example: `{ value: 10, unit: '${DurationUnits.MINUTE}' }`,
          }).default(TransportDurations.ROTATE),
          /** Renamed to `interval`. */
          ms: RemovedKeySchema.of({
            message:
              "renamed: write `interval: { value: <the same number>, unit: 'millisecond' }`; `bun node_modules/.bin/vulcan config codemod quantities . --write` (or `bun node_modules/.bin/vulcan migrate apply`) rewrites the file",
          }),
          /** Packets between renewals, 1000 to 2147483648; default 100000. */
          packets: z
            .number()
            .int()
            .min(1000)
            .max(TransportLimits.ROTATE_PACKETS_MAX)
            .default(TransportLimits.ROTATE_PACKETS),
        },
        {
          error: (issue) => {
            return misplaced({ issue, type: TransportTypes.UDP });
          },
        },
      )
      .default({ interval: TransportDurations.ROTATE, packets: TransportLimits.ROTATE_PACKETS }),
    /** How many batches may be on the way at once, 1 to 64; default 32. */
    window: z.number().int().min(1).max(TransportLimits.WINDOW_MAX).default(TransportLimits.WINDOW),
  },
});

const TrackedEntrySchema = z.discriminatedUnion('type', [
  ParentSchema,
  HTTPSchema,
  TcpSchema,
  UdpSchema,
]);

export type TTrackedEntry = z.output<typeof TrackedEntrySchema>;

export type TTrackedTransports = TTrackedEntry[];

/** What two entries of one type are compared by to find a duplicate: http by origin and path (a trailing slash trimmed), tcp and udp by host and port. A parent has none here: its path is per machine. */
export class TransportDestination {
  static duplicateKeyOf(opts: { entry: TTrackedEntry }): string | undefined {
    const { entry: one } = opts;

    if (!one.use) {
      return undefined;
    }

    switch (one.type) {
      case TransportTypes.HTTP: {
        const parsed = URL.parse(one.url);

        return parsed === null ? one.url : `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
      }
      case TransportTypes.TCP:
      case TransportTypes.UDP: {
        return `${one.host.toLowerCase()}:${one.port}`;
      }
      default: {
        return undefined;
      }
    }
  }
}

/**
 * What an entry's cursor is bound to, in the form the writer and the shipper compare byte for byte: http `URL.href` (the query
 * included, so a changed query is a new destination), tcp and udp `<type>:host:port` with the host in lower case and only an IPv6
 * literal in brackets (the type is part of it: a tcp cursor is never taken over by a udp entry). A parent's path is per machine, so
 * it is empty here.
 */
export class TransportCursor {
  static of(opts: { entry: TTrackedEntry }): string {
    const { entry: one } = opts;

    if (!one.use) {
      return '';
    }

    switch (one.type) {
      case TransportTypes.HTTP: {
        return URL.parse(one.url)?.href ?? one.url;
      }
      case TransportTypes.TCP:
      case TransportTypes.UDP: {
        const host = one.host.toLowerCase();

        return `${one.type}:${isIP(host) === 6 ? `[${host}]` : host}:${one.port}`;
      }
      default: {
        return '';
      }
    }
  }
}

/**
 * The transports of the event log, one entry per destination, each with a name (see `TransportLimits.NAME`). An entry is
 * `{ name, type, use: false }`, or `{ name, type, use: true, ...the fields of its type }`; `parent`, `http`, `tcp` and `udp` may each
 * appear several times. Secrets and the parent's path are not here: they live in `.agents/local/profile.json`, joined by name. At
 * most 8 entries, one `http` entry at most with `allocate: { use: true }`, and no two entries of a type with the same destination.
 */
export const TransportsSchema = z
  .array(TrackedEntrySchema)
  .max(TransportLimits.MAX_ENTRIES)
  .default([])
  .superRefine((list, context) => {
    const names = new Set<string>();
    const destinations = new Map<string, string>();
    let allocator: string | undefined;

    list.forEach((one, index) => {
      if (names.has(one.name)) {
        context.addIssue({
          code: 'custom',
          path: [index, 'name'],
          message: `the name "${one.name}" is used twice; a name is unique in the list`,
        });
      }

      names.add(one.name);

      if (one.use && one.type === TransportTypes.HTTP && one.allocate.use) {
        if (allocator !== undefined) {
          context.addIssue({
            code: 'custom',
            path: [index, 'allocate'],
            message: `"${allocator}" already allocates flow numbers; at most one http entry may`,
          });
        }

        allocator ??= one.name;
      }

      if (one.use && one.type === TransportTypes.UDP) {
        const family = isIP(one.host);

        if (family !== 0 && family !== (one.family === UdpFamilies.IP6 ? 6 : 4)) {
          context.addIssue({
            code: 'custom',
            path: [index, 'family'],
            message: `"${one.name}" has an IPv${family} host but family "${one.family}"`,
          });
        }
      }

      const destination = TransportDestination.duplicateKeyOf({ entry: one });

      if (destination === undefined) {
        return;
      }

      const key = `${one.type} ${destination}`;
      const first = destinations.get(key);

      if (first !== undefined) {
        context.addIssue({
          code: 'custom',
          path: [index],
          message: `"${one.name}" ships to the same destination as "${first}"; every event would be sent twice`,
        });
      }

      destinations.set(key, one.name);
    });
  });
