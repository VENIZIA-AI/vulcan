import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { UdpConstants } from '../transports/constants.ts';
import { IngestUdpLimits } from './constants.ts';
import type { IUdpSource } from './types.ts';

/**
 * The stateless proof of a source address: an HMAC of it and the client random under a secret that changes, the one before
 * still taken.
 */
export class UdpCookies {
  private current: Buffer;
  private previous: Buffer | undefined;
  private since: number;

  /** `secret` is for a fixed test vector; a server gives none. */
  constructor(opts: { now: number; secret?: Buffer }) {
    this.current = opts.secret ?? randomBytes(UdpConstants.KEY_BYTES);
    this.since = opts.now;
  }

  make(opts: { source: IUdpSource; random: Buffer; now: number }): Buffer {
    this.rotate(opts);

    return UdpCookies.of({ ...opts, secret: this.current });
  }

  isValid(opts: { cookie: Buffer; source: IUdpSource; random: Buffer; now: number }): boolean {
    this.rotate(opts);

    return [this.current, this.previous].some((secret) => {
      return (
        secret !== undefined &&
        opts.cookie.length === UdpConstants.COOKIE_BYTES &&
        timingSafeEqual(opts.cookie, UdpCookies.of({ ...opts, secret }))
      );
    });
  }

  private rotate(opts: { now: number }): void {
    const age = opts.now - this.since;

    if (age < IngestUdpLimits.COOKIE_ROTATE_MS) {
      return;
    }

    // Idle for two turns, the old secret is as old as one that was left behind.
    this.previous = age < 2 * IngestUdpLimits.COOKIE_ROTATE_MS ? this.current : undefined;
    this.current = randomBytes(UdpConstants.KEY_BYTES);
    this.since = opts.now - (age % IngestUdpLimits.COOKIE_ROTATE_MS);
  }

  private static of(opts: { secret: Buffer; source: IUdpSource; random: Buffer }): Buffer {
    const port = Buffer.alloc(2);

    port.writeUInt16BE(opts.source.port);

    return createHmac('sha256', opts.secret)
      .update(Buffer.concat([opts.source.address, port, opts.random]))
      .digest();
  }
}
