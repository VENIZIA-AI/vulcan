import assert from 'node:assert/strict';
import { UdpConstants, UdpMessageTypes, UdpPayloadTypes } from './constants.ts';

/** A DATA datagram taken apart, not yet opened: `header` is the additional data of its GCM. */
export interface IUdpData {
  header: Buffer;
  sessionId: Buffer;
  counter: number;
  /** The ciphertext and the tag. */
  sealed: Buffer;
}

/** The bytes of the udp protocol, as both ends write and read them; integers are big-endian. */
export class UdpWire {
  static hello0(opts: { random: Buffer }): Buffer {
    assert(opts.random.length === UdpConstants.RANDOM_BYTES, 'the client random is 16 bytes');

    return UdpWire.padded({ type: UdpMessageTypes.HELLO0, parts: [opts.random] });
  }

  static hello(opts: { cookie: Buffer; ephemeral: Buffer; random: Buffer }): Buffer {
    assert(opts.cookie.length === UdpConstants.COOKIE_BYTES, 'the cookie is 32 bytes');
    assert(opts.ephemeral.length === UdpConstants.PUBLIC_KEY_BYTES, 'a public key is 32 bytes');
    assert(opts.random.length === UdpConstants.RANDOM_BYTES, 'the client random is 16 bytes');

    return UdpWire.padded({
      type: UdpMessageTypes.HELLO,
      parts: [opts.cookie, opts.ephemeral, opts.random],
    });
  }

  /** The cookie of a COOKIE that answers the HELLO0 sent with `random`; `undefined` for any other datagram. */
  static cookieOf(opts: { datagram: Buffer; random: Buffer }): Buffer | undefined {
    const { datagram } = opts;
    const echoed = 2 + UdpConstants.RANDOM_BYTES;

    return datagram.length === UdpConstants.COOKIE_MESSAGE_BYTES &&
      UdpWire.isOpening({ datagram, type: UdpMessageTypes.COOKIE }) &&
      datagram.subarray(2, echoed).equals(opts.random)
      ? datagram.subarray(echoed)
      : undefined;
  }

  /** The client random of a HELLO0, exactly as long, padded and versioned as one is. */
  static hello0Of(opts: { datagram: Buffer }): Buffer | undefined {
    return UdpWire.paddedOf({
      datagram: opts.datagram,
      type: UdpMessageTypes.HELLO0,
      length: UdpConstants.RANDOM_BYTES,
    });
  }

  static helloOf(opts: {
    datagram: Buffer;
  }): { cookie: Buffer; ephemeral: Buffer; random: Buffer } | undefined {
    const afterCookie = UdpConstants.COOKIE_BYTES;
    const afterKey = afterCookie + UdpConstants.PUBLIC_KEY_BYTES;
    const body = UdpWire.paddedOf({
      datagram: opts.datagram,
      type: UdpMessageTypes.HELLO,
      length: afterKey + UdpConstants.RANDOM_BYTES,
    });

    return body === undefined
      ? undefined
      : {
          cookie: body.subarray(0, afterCookie),
          ephemeral: body.subarray(afterCookie, afterKey),
          random: body.subarray(afterKey),
        };
  }

  static cookie(opts: { random: Buffer; cookie: Buffer }): Buffer {
    return Buffer.concat([
      Buffer.from([UdpMessageTypes.COOKIE, UdpConstants.VERSION]),
      opts.random,
      opts.cookie,
    ]);
  }

  static reply(opts: { ephemeral: Buffer; random: Buffer; signature: Buffer }): Buffer {
    return Buffer.concat([
      Buffer.from([UdpMessageTypes.REPLY, UdpConstants.VERSION]),
      opts.ephemeral,
      opts.random,
      opts.signature,
    ]);
  }

  /** The parts of a REPLY; its signature is not checked here. */
  static replyOf(opts: {
    datagram: Buffer;
  }): { ephemeral: Buffer; random: Buffer; signature: Buffer } | undefined {
    const { datagram } = opts;

    if (
      datagram.length !== UdpConstants.REPLY_BYTES ||
      !UdpWire.isOpening({ datagram, type: UdpMessageTypes.REPLY })
    ) {
      return undefined;
    }

    const afterKey = 2 + UdpConstants.PUBLIC_KEY_BYTES;
    const afterRandom = afterKey + UdpConstants.RANDOM_BYTES;

    return {
      ephemeral: datagram.subarray(2, afterKey),
      random: datagram.subarray(afterKey, afterRandom),
      signature: datagram.subarray(afterRandom),
    };
  }

  static header(opts: { sessionId: Buffer; counter: number }): Buffer {
    assert(opts.sessionId.length === UdpConstants.SESSION_ID_BYTES, 'a session id is 8 bytes');
    assert(
      opts.counter >= 0 && opts.counter < UdpConstants.COUNTER_LIMIT,
      'a counter is below 2^32: the key is retired before it',
    );

    const header = Buffer.alloc(UdpConstants.HEADER_BYTES);

    header.writeUInt8(UdpMessageTypes.DATA, 0);
    opts.sessionId.copy(header, 1, 0, UdpConstants.SESSION_ID_BYTES);
    header.writeBigUInt64BE(BigInt(opts.counter), 1 + UdpConstants.SESSION_ID_BYTES);

    return header;
  }

  static dataOf(opts: { datagram: Buffer }): IUdpData | undefined {
    const { datagram } = opts;

    if (
      datagram.length < UdpConstants.MIN_DATA_BYTES ||
      datagram.length > UdpConstants.MAX_DATAGRAM_BYTES ||
      datagram[0] !== UdpMessageTypes.DATA
    ) {
      return undefined;
    }

    const afterId = 1 + UdpConstants.SESSION_ID_BYTES;
    const counter = datagram.readBigUInt64BE(afterId);

    if (counter >= BigInt(UdpConstants.COUNTER_LIMIT)) {
      return undefined;
    }

    return {
      header: datagram.subarray(0, UdpConstants.HEADER_BYTES),
      sessionId: datagram.subarray(1, afterId),
      counter: Number(counter),
      sealed: datagram.subarray(UdpConstants.HEADER_BYTES),
    };
  }

  /** What goes under the seal: the payload type, then JSON. */
  static plaintext(opts: { type: number; body: unknown }): Buffer {
    return Buffer.concat([
      Buffer.from([opts.type]),
      Buffer.from(JSON.stringify(opts.body), 'utf8'),
    ]);
  }

  /** Whether a plaintext of this length makes a datagram that may be sent. */
  static fits(opts: { plaintext: Buffer }): boolean {
    return (
      UdpConstants.HEADER_BYTES + opts.plaintext.length + UdpConstants.TAG_BYTES <=
      UdpConstants.MAX_DATAGRAM_BYTES
    );
  }

  /** The AUTH plaintext, padded so its datagram is not shorter than the answer; `undefined` when the token does not fit. */
  static auth(opts: { token: string }): Buffer | undefined {
    const body = { v: UdpConstants.VERSION, token: opts.token, pad: '' };
    const bare = UdpWire.plaintext({ type: UdpPayloadTypes.AUTH, body });
    const least =
      UdpConstants.AUTH_MIN_DATAGRAM_BYTES - UdpConstants.HEADER_BYTES - UdpConstants.TAG_BYTES;
    const plaintext = UdpWire.plaintext({
      type: UdpPayloadTypes.AUTH,
      body: { ...body, pad: '0'.repeat(Math.max(0, least - bare.length)) },
    });

    return UdpWire.fits({ plaintext }) ? plaintext : undefined;
  }

  private static padded(opts: { type: number; parts: Buffer[] }): Buffer {
    const message = Buffer.alloc(UdpConstants.HELLO_BYTES);

    message.writeUInt8(opts.type, 0);
    message.writeUInt8(UdpConstants.VERSION, 1);
    Buffer.concat(opts.parts).copy(message, 2);

    return message;
  }

  private static paddedOf(opts: {
    datagram: Buffer;
    type: number;
    length: number;
  }): Buffer | undefined {
    const { datagram } = opts;
    const end = 2 + opts.length;

    return datagram.length === UdpConstants.HELLO_BYTES &&
      UdpWire.isOpening(opts) &&
      datagram.subarray(end).every((byte) => {
        return byte === 0;
      })
      ? datagram.subarray(2, end)
      : undefined;
  }

  private static isOpening(opts: { datagram: Buffer; type: number }): boolean {
    return opts.datagram[0] === opts.type && opts.datagram[1] === UdpConstants.VERSION;
  }
}
