import { isIP } from 'node:net';
import { z } from 'zod';
import {
  TransportLimits,
  TransportTypes,
  UdpFamilies,
} from '../../../events/transports/constants.ts';

const HOSTNAME = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;

const NameSchema = z
  .string()
  .regex(TransportLimits.NAME, 'a-z, 0-9 and "-", 1 to 24 characters, starting with a letter')
  .refine((name) => !TransportLimits.RESERVED_NAMES.includes(name), {
    message: `not one of: ${TransportLimits.RESERVED_NAMES.join(', ')} (words of \`vulcan event ship\`)`,
  });

/** A host name or an IP address, never a URL: no scheme, no port, no path, no brackets. */
const HostSchema = z.string().refine((host) => isIP(host) !== 0 || HOSTNAME.test(host), {
  message: 'a host name or an IP address, with no scheme, port, path or brackets',
});

const PortSchema = z.number().int().min(1).max(65_535);

/** A file inside the project: relative, no `..` segment, no backslash. */
const ProjectFileSchema = z
  .string()
  .refine(
    (file) =>
      file.length > 0 &&
      !file.startsWith('/') &&
      !file.includes('\\') &&
      !file.split('/').some((part) => part === '..' || part === ''),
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

const TimeoutSchema = z
  .number()
  .int()
  .min(TransportLimits.TIMEOUT_MS_MIN)
  .max(TransportLimits.TIMEOUT_MS_MAX)
  .default(TransportLimits.TIMEOUT_MS);

const HttpUrlSchema = z.string().superRefine((text, context) => {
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

const ServerKeySchema = z.string().refine(
  (key) => {
    const bytes = Buffer.from(key, 'base64');

    return bytes.length === TransportLimits.SERVER_KEY_BYTES && bytes.toString('base64') === key;
  },
  { message: 'the 32 raw bytes of the server Ed25519 public key, in base64' },
);

/** The two shapes of an entry: `use: false` carries the name and the type only. */
const entry = <TType extends string, TShape extends z.ZodRawShape>(opts: {
  type: TType;
  shape: TShape;
}) =>
  z.discriminatedUnion('use', [
    z.strictObject({ name: NameSchema, type: z.literal(opts.type), use: z.literal(false) }),
    z.strictObject({
      name: NameSchema,
      type: z.literal(opts.type),
      use: z.literal(true),
      ...opts.shape,
    }),
  ]);

const ParentSchema = entry({ type: TransportTypes.PARENT, shape: {} });

const HttpSchema = entry({
  type: TransportTypes.HTTP,
  shape: {
    url: HttpUrlSchema,
    tls: TlsSchema,
    batch: BatchSchema,
    timeoutMs: TimeoutSchema,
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
    host: HostSchema,
    port: PortSchema,
    tls: TlsSchema,
    batch: BatchSchema,
    timeoutMs: TimeoutSchema,
  },
});

const UdpSchema = entry({
  type: TransportTypes.UDP,
  shape: {
    host: HostSchema,
    port: PortSchema,
    family: z.enum([UdpFamilies.IP4, UdpFamilies.IP6]),
    serverKey: ServerKeySchema,
    rotate: z
      .strictObject({
        ms: z.number().int().min(60_000).default(TransportLimits.ROTATE_MS),
        packets: z.number().int().min(1000).default(TransportLimits.ROTATE_PACKETS),
      })
      .default({ ms: TransportLimits.ROTATE_MS, packets: TransportLimits.ROTATE_PACKETS }),
    window: z.number().int().min(1).max(TransportLimits.WINDOW_MAX).default(TransportLimits.WINDOW),
  },
});

const TrackedEntrySchema = z.discriminatedUnion('type', [
  ParentSchema,
  HttpSchema,
  TcpSchema,
  UdpSchema,
]);

export type TTrackedEntry = z.output<typeof TrackedEntrySchema>;
export type TTrackedTransports = TTrackedEntry[];

/** The destination of an active tracked entry: what a duplicate is judged by. A parent has none here: its path is per machine. */
export class TransportDestination {
  static of(opts: { entry: TTrackedEntry }): string | undefined {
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
        return `[${one.host.toLowerCase()}]:${one.port}`;
      }
      default: {
        return undefined;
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

      const destination = TransportDestination.of({ entry: one });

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
