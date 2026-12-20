import { z } from 'zod';
import { TransportTypes } from './constants.ts';
import { ServerKey } from './server-key.ts';
import type { TTransportType } from './types.ts';

const SecretRefSchema = z.union([
  z.strictObject({ env: z.string().min(1) }),
  z.strictObject({ file: z.string().min(1) }),
]);

/** The host a secret may be sent to; the shipper compares it with the host of the tracked entry. */
const SendToSchema = z.string().min(1);

const ServerKeySchema = z.string().refine(
  (value) => {
    return ServerKey.isValid({ value });
  },
  {
    message:
      'the 32 raw bytes of the server Ed25519 public key, in base64, and not a weak (small-order) one',
  },
);

const off = <TType extends TTransportType>(type: TType) => {
  return z.strictObject({ type: z.literal(type), use: z.literal(false) });
};

const LocalParentSchema = z.discriminatedUnion('use', [
  off(TransportTypes.PARENT),
  z.strictObject({
    type: z.literal(TransportTypes.PARENT),
    use: z.literal(true),
    /** The absolute path of the parent's `vulz.db`, as written: the cursor's destination. */
    path: z.string().refine(
      (path) => {
        return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path);
      },
      {
        message: 'an absolute path to the vulz.db of the parent project',
      },
    ),
  }),
]);

const streamSchema = <TType extends TTransportType>(type: TType) => {
  return z.discriminatedUnion('use', [
    off(type),
    z.strictObject({
      type: z.literal(type),
      use: z.literal(true),
      token: z
        .discriminatedUnion('use', [
          z.strictObject({ use: z.literal(false) }),
          z.strictObject({ use: z.literal(true), secret: SecretRefSchema, sendTo: SendToSchema }),
        ])
        .default({ use: false }),
      mtls: z
        .discriminatedUnion('use', [
          z.strictObject({ use: z.literal(false) }),
          z.strictObject({
            use: z.literal(true),
            certificate: z.strictObject({ file: z.string().min(1) }),
            key: SecretRefSchema,
            sendTo: SendToSchema,
          }),
        ])
        .default({ use: false }),
    }),
  ]);
};

const LocalUdpSchema = z.discriminatedUnion('use', [
  off(TransportTypes.UDP),
  z.strictObject({
    type: z.literal(TransportTypes.UDP),
    use: z.literal(true),
    token: SecretRefSchema,
    sendTo: SendToSchema,
    /** The 32 raw bytes of the server's Ed25519 public key, in base64: the key the handshake is checked against. */
    serverKey: ServerKeySchema,
  }),
]);

/** The profile entry of each type of transport: this machine's switch, secret references and the parent's path. */
export class TransportLocalSchemas {
  static of(opts: { type: TTransportType }) {
    switch (opts.type) {
      case TransportTypes.PARENT: {
        return LocalParentSchema;
      }
      case TransportTypes.HTTP: {
        return streamSchema(TransportTypes.HTTP);
      }
      case TransportTypes.TCP: {
        return streamSchema(TransportTypes.TCP);
      }
      default: {
        return LocalUdpSchema;
      }
    }
  }
}

export type TLocalParent = z.output<typeof LocalParentSchema>;

export type TLocalUdp = z.output<typeof LocalUdpSchema>;

export type TLocalStream = z.output<ReturnType<typeof streamSchema>>;

export type TLocalEntry = TLocalParent | TLocalStream | TLocalUdp;
