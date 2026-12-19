import { createCipheriv, createDecipheriv, createHmac, createPrivateKey, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { UdpKeys } from '../../transports/udp-keys.ts';
import type { IUdpEphemeral, IUdpSessionKeys } from '../../transports/udp-keys.ts';
import { UdpWire } from '../../transports/udp-wire.ts';

/** RFC 8032 TEST 1: a server key for tests, its seed and its public key. */
export const SERVER_SEED = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';

export const SERVER_PUBLIC = Buffer.from(
  'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
  'hex',
);

const privateOf = (opts: { crv: 'X25519' | 'Ed25519'; d: Buffer; x: Buffer }): KeyObject => {
  return createPrivateKey({
    key: {
      kty: 'OKP',
      crv: opts.crv,
      d: opts.d.toString('base64url'),
      x: opts.x.toString('base64url'),
    },
    format: 'jwk',
  });
};

export const serverSigningKey = (): KeyObject => {
  return privateOf({ crv: 'Ed25519', d: Buffer.from(SERVER_SEED, 'hex'), x: SERVER_PUBLIC });
};

/** A fixed X25519 pair, from both of its raw halves. */
export const ephemeralOf = (opts: { privateHex: string; publicHex: string }): IUdpEphemeral => {
  const publicKey = Buffer.from(opts.publicHex, 'hex');
  const d = Buffer.from(opts.privateHex, 'hex');

  return { publicKey, privateKey: privateOf({ crv: 'X25519', d, x: publicKey }) };
};

/** What a server answers in a handshake, from the protocol's side of the other end. */
export const cookieOf = (opts: {
  secret: Buffer;
  address: Buffer;
  port: number;
  random: Buffer;
}): Buffer => {
  const port = Buffer.alloc(2);

  port.writeUInt16BE(opts.port);

  return createHmac('sha256', opts.secret)
    .update(Buffer.concat([opts.address, port, opts.random]))
    .digest();
};

export const cookieMessage = (opts: { random: Buffer; cookie: Buffer }): Buffer => {
  return Buffer.concat([Buffer.from([2, 1]), opts.random, opts.cookie]);
};

export const replyTo = (opts: {
  hello: Buffer;
  ephemeral: IUdpEphemeral;
  random: Buffer;
  signing?: KeyObject;
  /** What the REPLY carries and signs in place of the ephemeral's public key. */
  publicKey?: Buffer;
}): { datagram: Buffer; keys: IUdpSessionKeys | undefined } => {
  const clientEphemeral = opts.hello.subarray(34, 66);
  const clientRandom = opts.hello.subarray(66, 82);
  const serverEphemeral = opts.publicKey ?? opts.ephemeral.publicKey;
  const transcript = UdpKeys.transcript({
    serverKey: SERVER_PUBLIC,
    clientEphemeral,
    clientRandom,
    serverEphemeral,
    serverRandom: opts.random,
  });
  const signature = sign(null, transcript, opts.signing ?? serverSigningKey());
  const shared = UdpKeys.shared({ privateKey: opts.ephemeral.privateKey, peer: clientEphemeral });

  return {
    datagram: Buffer.concat([Buffer.from([4, 1]), serverEphemeral, opts.random, signature]),
    keys:
      shared === undefined
        ? undefined
        : UdpKeys.schedule({ shared, clientRandom, serverRandom: opts.random, transcript }),
  };
};

export const serverSeal = (opts: {
  keys: IUdpSessionKeys;
  counter: number;
  plaintext: Buffer;
}): Buffer => {
  const header = UdpWire.header({ sessionId: opts.keys.sessionId, counter: opts.counter });
  const nonce = Buffer.concat([Buffer.alloc(4), header.subarray(9)]);
  const cipher = createCipheriv('aes-256-gcm', opts.keys.serverToClient, nonce, {
    authTagLength: 16,
  });

  cipher.setAAD(header);

  return Buffer.concat([
    header,
    cipher.update(opts.plaintext),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
};

export const serverOpen = (opts: { keys: IUdpSessionKeys; datagram: Buffer }): Buffer => {
  const header = opts.datagram.subarray(0, 17);
  const nonce = Buffer.concat([Buffer.alloc(4), header.subarray(9)]);
  const decipher = createDecipheriv('aes-256-gcm', opts.keys.clientToServer, nonce, {
    authTagLength: 16,
  });

  decipher.setAAD(header);
  decipher.setAuthTag(opts.datagram.subarray(-16));

  return Buffer.concat([decipher.update(opts.datagram.subarray(17, -16)), decipher.final()]);
};
