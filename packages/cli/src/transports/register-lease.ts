import { randomBytes } from 'node:crypto';
import { EventStoreConstants } from '../events/common/index.ts';
import type { EventStore } from '../events/store.ts';
import { AllocatorConstants } from './constants.ts';

/** One register of a database runs at a time: the lease is kept in `meta`, and ends by itself when its holder died. */
export class RegisterLease {
  /** The lease, taken when none is held or the held one is past its time. */
  static take(opts: { store: EventStore }): string | undefined {
    const { store } = opts;
    const key = EventStoreConstants.REGISTERING_KEY;

    return store
      .database()
      .transaction(() => {
        const [, until] = (store.metaRead({ key }) ?? '').split(' ');

        if (Number(until ?? 0) > Date.now()) {
          return undefined;
        }

        const token = randomBytes(8).toString('hex');
        const lease = `${process.pid}.${token} ${Date.now() + AllocatorConstants.LEASE_MS}`;

        store.metaWrite({ key, value: lease });

        return lease;
      })
      .immediate();
  }

  /** Gives the lease back, only while it is still the one taken. */
  static release(opts: { store: EventStore; lease: string }): void {
    const { store, lease } = opts;
    const key = EventStoreConstants.REGISTERING_KEY;

    store
      .database()
      .transaction(() => {
        if (store.metaRead({ key }) === lease) {
          store.metaWrite({ key, value: undefined });
        }
      })
      .immediate();
  }
}
