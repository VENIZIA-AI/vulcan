import type { TUdpAck } from '../../transports/udp-batches.ts';
import type { TUdpUnit } from '../../transports/types.ts';
import { UdpBatchLedger } from '../../ingest/index.ts';
import type { UdpReassembly } from '../../ingest/index.ts';

export { UdpReassembly } from '../../ingest/index.ts';

/** The server's batch ledger over a store in memory. */
export class UdpServerModel {
  readonly stored = new Map<number, string>();

  private readonly ledger: UdpBatchLedger;

  constructor(
    refuses: (seq: number) => string | undefined = () => {
      return undefined;
    },
  ) {
    this.ledger = new UdpBatchLedger({
      store: ({ entries }) => {
        return entries.flatMap(({ seq, line }) => {
          const reason = refuses(seq);

          if (reason !== undefined) {
            return [{ seq, reason }];
          }

          this.stored.set(seq, line);

          return [];
        });
      },
    });
  }

  get reassembly(): UdpReassembly {
    return this.ledger.reassembly;
  }

  receive(opts: { batch: number; unit: TUdpUnit; now?: number }): TUdpAck | undefined {
    return this.ledger.receive({ origin: '0123456789abcdef', ...opts });
  }
}
