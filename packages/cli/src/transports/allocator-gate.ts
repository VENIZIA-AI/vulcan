import { EventStoreConstants } from '../events/common/index.ts';
import type { EventStore } from '../events/store.ts';
import { TransportTypes } from './constants.ts';
import { ShipOutbox } from './outbox.ts';
import { TransportSenders } from './senders.ts';

/**
 * A server takes a line of a copy that has not registered only for a number nobody else owns. So the tcp and udp shippers of a
 * project with an allocating entry wait until its numbers are registered there, which that entry's shipper does.
 */
export class AllocatorGate {
  /**
   * Whether the shipper of `name` is to wait, asked before each batch; `undefined` when it never waits. A halted allocating entry
   * registers nothing, so there is no wait for it; the shipper bounds the rest.
   */
  static async of(opts: {
    root: string;
    /** The flow key of the project; with none, nothing is numbered. */
    key: string | undefined;
    name: string;
  }): Promise<((asked: { store: EventStore }) => boolean) | undefined> {
    const entries = await TransportSenders.entries(opts);
    const type = entries.find((one) => {
      return one.name === opts.name;
    })?.type;
    const allocator = entries.find((one) => {
      return one.isAllocator && one.isActive;
    });

    if (
      opts.key === undefined ||
      (type !== TransportTypes.TCP && type !== TransportTypes.UDP) ||
      !allocator?.tracked.use ||
      allocator.tracked.type !== TransportTypes.HTTP
    ) {
      return undefined;
    }

    const registered = `${new URL(allocator.tracked.url).href} ${opts.key}`;

    return ({ store }) => {
      return (
        store.metaRead({ key: EventStoreConstants.REGISTERED_KEY }) !== registered &&
        (ShipOutbox.cursor({ db: store.database(), name: allocator.name })?.halted ?? null) === null
      );
    };
  }
}
