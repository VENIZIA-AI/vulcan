import { describe, expect, test } from 'bun:test';
import { UdpBatchLedger } from '../../ingest/index.ts';
import type { IUdpEntry, TUdpStore } from '../../ingest/index.ts';
import type { IUdpPart } from '../../transports/types.ts';

const events = (...seqs: number[]) => ({
  events: seqs.map((seq) => ({ seq, event: { id: `id-${seq}` } })),
});

const part = (index: number, round = 1): { part: IUdpPart } => ({
  part: {
    seq: 7,
    project: 'VULCAN',
    id: 'abcdefgh',
    index,
    of: 2,
    round,
    data: Buffer.alloc(index === 1 ? 704 : 3, index).toString('base64'),
  },
});

/** A store that fails its first `failures` commits and keeps what it commits after. */
const memory = (failures = 0): { store: TUdpStore; kept: IUdpEntry[] } => {
  const kept: IUdpEntry[] = [];
  let left = failures;

  return {
    kept,
    store: ({ entries }) => {
      if (left > 0) {
        left -= 1;
        throw new Error('database is locked');
      }

      kept.push(...entries);

      return [];
    },
  };
};

describe('a commit that fails', () => {
  test('counts no batch of whole events, and the same batch is stored when it comes again', () => {
    const { store, kept } = memory(1);
    const ledger = new UdpBatchLedger({ store });

    expect(() => ledger.receive({ batch: 1, unit: events(1, 2) })).toThrow('locked');
    expect(ledger.receive({ batch: 2, unit: events(3) })).toMatchObject({ base: 0, got: [2] });
    expect(ledger.receive({ batch: 1, unit: events(1, 2) })).toMatchObject({ base: 2, got: [] });
    expect(kept.map((one) => one.seq)).toEqual([3, 1, 2]);
  });

  test('never remembers a long event as stored: the re-send is lost, and the next round stores it', () => {
    const { store, kept } = memory(1);
    const ledger = new UdpBatchLedger({ store });

    ledger.receive({ batch: 1, unit: part(1) });
    expect(() => ledger.receive({ batch: 2, unit: part(2) })).toThrow('locked');

    expect(ledger.receive({ batch: 2, unit: part(2) })?.rejected).toEqual([
      { seq: 7, reason: 'fragment_lost' },
    ]);
    ledger.receive({ batch: 3, unit: part(1, 2) });

    expect(ledger.receive({ batch: 4, unit: part(2, 2) })?.rejected).toEqual([]);
    expect(kept).toHaveLength(1);
  });

  test('leaves a held last part uncounted', () => {
    const { store } = memory(1);
    const ledger = new UdpBatchLedger({ store });

    ledger.receive({ batch: 2, unit: part(2) });
    expect(() => ledger.receive({ batch: 1, unit: part(1) })).toThrow('locked');

    expect(ledger.receive({ batch: 3, unit: events(9) })).toMatchObject({ base: 0, got: [3] });
  });
});

describe('what an ack may say', () => {
  test('a batch of more events than a client packs gets no ack', () => {
    const { store, kept } = memory();
    const ledger = new UdpBatchLedger({ store });

    expect(ledger.receive({ batch: 1, unit: events(1, 2, 3, 4, 5, 6, 7) })).toBeUndefined();
    expect(ledger.receive({ batch: 0, unit: events(1) })).toBeUndefined();
    expect(kept).toHaveLength(0);
  });

  // Counted without its flag, a refused batch would pass for stored at the client.
  test('fits a datagram by saying less, never by leaving a flag out', () => {
    const ledger = new UdpBatchLedger({
      store: ({ entries }) => entries.map(({ seq }) => ({ seq, reason: 'scope' })),
    });
    const send = (batch: number) => ledger.receive({ batch, unit: events(1, 2, 3, 4, 5, 6) });

    for (let batch = 1; batch <= 10_000; batch++) {
      send(batch);
    }

    let ack = send(10_002);

    for (let batch = 10_003; batch <= 10_064; batch++) {
      ack = send(batch);
    }

    expect(ack).toBeDefined();
    expect(Buffer.byteLength(JSON.stringify(ack))).toBeLessThanOrEqual(1166);

    const flagged = new Set(ack?.flagged);
    const base = ack?.base ?? 0;
    const said = [...(ack?.got ?? []), ...Array.from({ length: 64 }, (_, at) => base - at)];

    expect(said.filter((batch) => !flagged.has(batch))).toEqual([]);
  });
});
