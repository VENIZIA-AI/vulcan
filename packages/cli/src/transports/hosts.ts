import type { TTrackedEntry } from '../config/sections/events/transports.ts';
import { TransportTypes } from './constants.ts';

/** The host a tracked entry points to, and the comparison with the host a secret is pinned to. */
export class TransportHosts {
  /** A host in lower case with the brackets of an IPv6 literal taken off, so `[::1]` and `::1` are one host. */
  static bare(opts: { host: string }): string {
    const host = opts.host.trim().toLowerCase();

    return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  }

  /** The host of an active http, tcp or udp entry, bare; empty for any other. */
  static of(opts: { entry: TTrackedEntry }): string {
    const { entry: one } = opts;

    if (!one.use) {
      return '';
    }

    switch (one.type) {
      case TransportTypes.HTTP: {
        return TransportHosts.bare({ host: URL.parse(one.url)?.hostname ?? '' });
      }
      case TransportTypes.TCP:
      case TransportTypes.UDP: {
        return TransportHosts.bare({ host: one.host });
      }
      default: {
        return '';
      }
    }
  }
}
