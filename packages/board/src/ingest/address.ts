import { isIPv4 } from 'node:net';
import { UdpHandshakeLimiter } from '@venizia/vulcan/ingest';

/** The addresses a listener hears from. */
export class IngestAddress {
  /** An address in 16 bytes, an IPv4 one mapped, so both ways of writing it give the same bytes. */
  static bytesOf(opts: { address: string }): Buffer {
    const [plain] = opts.address.split('%');
    const text = isIPv4(plain) ? `::ffff:${plain}` : plain;
    const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
    // A dotted tail is the last two groups.
    const hex =
      dotted === null
        ? text
        : `${text.slice(0, dotted.index)}${IngestAddress.groupsOf({ dotted: dotted.slice(1) })}`;
    const [head, tail] = hex.split('::');
    const first = head === '' ? [] : head.split(':');
    const last = tail === undefined || tail === '' ? [] : tail.split(':');
    const groups = [...first, ...Array<string>(8 - first.length - last.length).fill('0'), ...last];

    return Buffer.from(groups.map((group) => group.padStart(4, '0')).join(''), 'hex');
  }

  /** What one source is: an IPv4 address, or the /64 an IPv6 host is given. The rule of the udp handshakes. */
  static sourceOf(opts: { address: string }): string {
    return UdpHandshakeLimiter.sourceOf({ address: IngestAddress.bytesOf(opts) });
  }

  private static groupsOf(opts: { dotted: string[] }): string {
    const [a, b, c, d] = opts.dotted.map(Number);

    return `${(a * 256 + b).toString(16)}:${(c * 256 + d).toString(16)}`;
  }
}
