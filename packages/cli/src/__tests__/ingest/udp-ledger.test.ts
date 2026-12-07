import { describe, expect, test } from 'bun:test';
import { UdpBatchLedger, UdpEventsPayload, UdpReassembly } from '../../ingest/index.ts';
import type { IUdpEntry, TUdpStore } from '../../ingest/index.ts';
import type { IUdpPart } from '../../transports/types.ts';
import { Fallback } from '../../common/fallback.ts';

const events = (...seqs: number[]) => ({
  events: seqs.map((seq) => ({ seq, event: { id: `id-${seq}` } })),
});

const longLine = (named: { project: string; id: string }): Buffer =>
  Buffer.from(JSON.stringify({ ...named, text: 'x'.repeat(800) }));

const NAMED = { project: 'VULCAN', id: 'abcdefgh' };

const part = (index: number, round = 1, line = longLine(NAMED)): { part: IUdpPart } => ({
  part: {
    seq: 7,
    ...NAMED,
    index,
    of: 2,
    round,
    data: line.subarray((index - 1) * 704, index * 704).toString('base64'),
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

describe('what a client may send', () => {
  test('a batch number that is not a whole one gets no ack and changes nothing', () => {
    const { store, kept } = memory();
    const ledger = new UdpBatchLedger({ store });

    for (const batch of [1.5, Number.NaN, 2 ** 53, -1]) {
      expect(ledger.receive({ batch, unit: events(1) })).toBeUndefined();
    }

    expect(kept).toHaveLength(0);
    expect(ledger.receive({ batch: 1, unit: events(1) })).toMatchObject({ base: 1, got: [] });
  });

  test('the EVENTS payload of a client, and nothing looser', () => {
    const body = { v: 1, origin: '0123456789abcdef', batch: 3 };
    const one = { seq: 1, event: {} };
    const read = (changes: object) => UdpEventsPayload.read({ body: { ...body, ...changes } });

    expect(read({ events: [one] })).toEqual({
      origin: body.origin,
      batch: 3,
      unit: { events: [one] },
    });
    expect(read(part(1))).toMatchObject({ unit: part(1) });

    for (const changes of [
      { events: [one], batch: 1.5 },
      { events: [one], batch: 0 },
      { events: [{ ...one, seq: 0.5 }] },
      { events: [] },
      { events: Array.from({ length: 7 }, () => one) },
      { events: [one], ...part(1) },
      {},
      { events: [one], origin: 'nope' },
      { part: { ...part(1).part, id: 'short' } },
      { part: { ...part(1).part, project: 'lower' } },
      { part: { ...part(1).part, index: 1.5 } },
    ]) {
      expect(read(changes)).toBeUndefined();
    }
  });

  // Before the shape: a client of another version must halt, not send the same bytes for ever.
  test('another version is answered 426, whatever its shape, under the number it named', () => {
    const read = (body: unknown) => UdpEventsPayload.read({ body });

    expect(read({ v: 2, batch: 7, rows: [] })).toEqual({ status: 426, batch: 7 });
    expect(read({ batch: 1.5 })).toEqual({ status: 426, batch: 0 });
    expect(read({})).toEqual({ status: 426, batch: 0 });

    for (const body of [undefined, null, 'v', 7, []]) {
      expect(read(body)).toBeUndefined();
    }
  });

  test('a part of a project or id no packer writes opens nothing', () => {
    const reassembly = new UdpReassembly();

    for (const named of [{ project: 'lower' }, { id: 'short' }, { id: 'with space 1' }]) {
      expect(reassembly.feed({ part: { ...part(1).part, ...named }, batch: 1 })).toBe('ignored');
    }
  });

  // What is remembered of the event goes by the part, so the line has to be that event.
  test('a long line that names another event than its parts is refused and not stored', () => {
    for (const other of [
      { project: 'OTHER', id: NAMED.id },
      { project: NAMED.project, id: 'hgfedcba' },
    ]) {
      const { store, kept } = memory();
      const ledger = new UdpBatchLedger({ store });
      const line = longLine(other);

      ledger.receive({ batch: 1, unit: part(1, 1, line) });

      expect(ledger.receive({ batch: 2, unit: part(2, 1, line) })?.rejected).toEqual([
        { seq: 7, reason: 'bad_event' },
      ]);
      expect(kept).toHaveLength(0);
    }
  });

  test('a long line is let go once the store answered, stored or not', () => {
    for (const failures of [0, 1]) {
      const ledger = new UdpBatchLedger({ store: memory(failures).store });

      ledger.receive({ batch: 1, unit: part(1) });
      Fallback.of({ read: () => ledger.receive({ batch: 2, unit: part(2) }), orElse: undefined });

      expect(ledger.reassembly.line).toBeUndefined();
    }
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
