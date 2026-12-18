import { describe, expect, test } from 'bun:test';
import { DurationUnits } from '@venizia/vulcan-okf';
import { UdpBatchLedger, UdpEventsPayload, UdpReassembly } from '../../ingest/index.ts';
import type { IUdpEntry, TUdpStore } from '../../ingest/index.ts';
import type { IUdpPart } from '../../transports/types.ts';
import { Fallback } from '../../common/fallback.ts';

const events = (...seqs: number[]) => {
  return {
    events: seqs.map((seq) => {
      return { seq, event: { id: `id-${seq}` } };
    }),
  };
};

const longLine = (named: { project: string; id: string }): Buffer => {
  return Buffer.from(JSON.stringify({ ...named, text: 'x'.repeat(800) }));
};

const ORIGIN = '0123456789abcdef';

const NAMED = { project: 'VULCAN', id: 'abcdefgh' };

const part = (index: number, round = 1, line = longLine(NAMED)): { part: IUdpPart } => {
  return {
    part: {
      seq: 7,
      ...NAMED,
      index,
      of: 2,
      round,
      data: line.subarray((index - 1) * 704, index * 704).toString('base64'),
    },
  };
};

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

    expect(() => {
      return ledger.receive({ origin: ORIGIN, batch: 1, unit: events(1, 2) });
    }).toThrow('locked');
    expect(ledger.receive({ origin: ORIGIN, batch: 2, unit: events(3) })).toMatchObject({
      base: 0,
      got: [2],
    });
    expect(ledger.receive({ origin: ORIGIN, batch: 1, unit: events(1, 2) })).toMatchObject({
      base: 2,
      got: [],
    });
    expect(
      kept.map((one) => {
        return one.seq;
      }),
    ).toEqual([3, 1, 2]);
  });

  test('never remembers a long event as stored: the re-send is lost, and the next round stores it', () => {
    const { store, kept } = memory(1);
    const ledger = new UdpBatchLedger({ store });

    ledger.receive({ origin: ORIGIN, batch: 1, unit: part(1) });
    expect(() => {
      return ledger.receive({ origin: ORIGIN, batch: 2, unit: part(2) });
    }).toThrow('locked');

    expect(ledger.receive({ origin: ORIGIN, batch: 2, unit: part(2) })?.rejected).toEqual([
      { seq: 7, reason: 'fragment_lost' },
    ]);
    ledger.receive({ origin: ORIGIN, batch: 3, unit: part(1, 2) });

    expect(ledger.receive({ origin: ORIGIN, batch: 4, unit: part(2, 2) })?.rejected).toEqual([]);
    expect(kept).toHaveLength(1);
  });

  test('leaves a held last part uncounted', () => {
    const { store } = memory(1);
    const ledger = new UdpBatchLedger({ store });

    ledger.receive({ origin: ORIGIN, batch: 2, unit: part(2) });
    expect(() => {
      return ledger.receive({ origin: ORIGIN, batch: 1, unit: part(1) });
    }).toThrow('locked');

    expect(ledger.receive({ origin: ORIGIN, batch: 3, unit: events(9) })).toMatchObject({
      base: 0,
      got: [3],
    });
  });
});

describe('a store that will not take a batch', () => {
  /** Says `status` to its first `refusals` calls, then commits. */
  const refusing = (status: number, refusals = 1) => {
    const asked: { origin: string; seqs: number[] }[] = [];

    const store: TUdpStore = ({ origin, entries }) => {
      asked.push({
        origin,
        seqs: entries.map((one) => {
          return one.seq;
        }),
      });

      return asked.length > refusals
        ? []
        : { status, retry: { value: 7, unit: DurationUnits.MILLISECOND } };
    };

    return { store, asked };
  };

  test('is said in the ack, counts nothing, and the batch is stored when it comes again', () => {
    const { store, asked } = refusing(429);
    const ledger = new UdpBatchLedger({ store });

    expect(ledger.receive({ origin: ORIGIN, batch: 1, unit: events(1) })).toEqual({
      v: 1,
      status: 429,
      batch: 1,
      base: 0,
      got: [],
      flagged: [],
      rejected: [],
      retry: { value: 7, unit: 'millisecond' },
    });
    expect(ledger.receive({ origin: ORIGIN, batch: 1, unit: events(1) })).toMatchObject({
      status: 200,
      base: 1,
    });
    expect(asked).toEqual([
      { origin: ORIGIN, seqs: [1] },
      { origin: ORIGIN, seqs: [1] },
    ]);
  });

  // The client leaves the session on a refusal it hears. One it does not hear, it asks again for.
  test.each([
    ['the last part completed it', [1, 2]],
    ['an earlier part completed it, the last one held', [2, 1]],
  ])('says the refusal of a long event to every later part of that round, when %s', (_, order) => {
    const { store, asked } = refusing(409);
    const ledger = new UdpBatchLedger({ store });

    const send = (batch: number, index: number, round = 1, now = 0) => {
      return ledger.receive({ origin: ORIGIN, batch, unit: part(index, round), now });
    };

    const [first = 1, completing = 2] = order;
    const refusal = { status: 409, base: 0, got: [], retry: { value: 7, unit: 'millisecond' } };

    send(first, first);

    expect(send(completing, completing)).toMatchObject(refusal);
    expect(ledger.reassembly.line).toBeUndefined();
    expect(send(completing, completing)).toMatchObject({ ...refusal, batch: completing });
    expect(send(completing, completing, 1, 60_000)).toMatchObject(refusal);
    expect(send(3, first)).toMatchObject({ ...refusal, batch: 3 });
    expect(asked).toHaveLength(1);
    expect(ledger.reassembly.isOpen).toBe(false);
  });

  test('keeps nothing of a long event it refused: a later round is stored', () => {
    const { store, asked } = refusing(409);
    const ledger = new UdpBatchLedger({ store });

    ledger.receive({ origin: ORIGIN, batch: 1, unit: part(1) });
    ledger.receive({ origin: ORIGIN, batch: 2, unit: part(2) });
    ledger.receive({ origin: ORIGIN, batch: 3, unit: part(1, 2) });

    expect(ledger.receive({ origin: ORIGIN, batch: 4, unit: part(2, 2) })).toMatchObject({
      status: 200,
      got: [3, 4],
      rejected: [],
    });
    expect(asked).toHaveLength(2);
  });
});

describe('a long event put together', () => {
  test('is the bytes of its parts in their places, whatever order they come in', () => {
    const line = Buffer.from(JSON.stringify({ ...NAMED, text: 'é€𝄞'.repeat(300) }));
    const of = Math.ceil(line.length / 704);
    const order = Array.from({ length: of }, (_, at) => {
      return of - at;
    });
    const reassembly = new UdpReassembly();

    for (const index of order) {
      const data = line.subarray((index - 1) * 704, index * 704).toString('base64');

      reassembly.feed({ part: { seq: 7, ...NAMED, index, of, round: 1, data }, batch: index });
    }

    expect(of).toBeGreaterThan(2);
    expect(reassembly.line).toBe(line.toString('utf8'));
  });
});

describe('what a client may send', () => {
  test('a batch number that is not a whole one gets no ack and changes nothing', () => {
    const { store, kept } = memory();
    const ledger = new UdpBatchLedger({ store });

    for (const batch of [1.5, Number.NaN, 2 ** 53, -1]) {
      expect(ledger.receive({ origin: ORIGIN, batch, unit: events(1) })).toBeUndefined();
    }

    expect(kept).toHaveLength(0);
    expect(ledger.receive({ origin: ORIGIN, batch: 1, unit: events(1) })).toMatchObject({
      base: 1,
      got: [],
    });
  });

  test('the EVENTS payload of a client, and nothing looser', () => {
    const body = { v: 1, origin: '0123456789abcdef', batch: 3 };
    const one = { seq: 1, event: {} };

    const read = (changes: object) => {
      return UdpEventsPayload.read({ body: { ...body, ...changes } });
    };

    expect(read({ events: [one] })).toEqual({
      origin: body.origin,
      batch: 3,
      unit: { events: [one] },
    });
    expect(read(part(1))).toMatchObject({ unit: part(1) });

    const changeLists = [
      { events: [one], batch: 1.5 },
      { events: [one], batch: 0 },
      { events: [{ ...one, seq: 0.5 }] },
      { events: [] },
      {
        events: Array.from({ length: 7 }, () => {
          return one;
        }),
      },
      { events: [one], ...part(1) },
      {},
      { events: [one], origin: 'nope' },
      { part: { ...part(1).part, id: 'short' } },
      { part: { ...part(1).part, project: 'lower' } },
      { part: { ...part(1).part, index: 1.5 } },
    ];

    for (const changes of changeLists) {
      expect(read(changes)).toBeUndefined();
    }
  });

  // Before the shape: a client of another version must halt, not send the same bytes for ever.
  test('another version is answered 426, whatever its shape, under the number it named', () => {
    const read = (body: unknown) => {
      return UdpEventsPayload.read({ body });
    };

    expect(read({ v: 2, batch: 7, rows: [] })).toMatchObject({ status: 426, batch: 7 });
    expect(read({ batch: 1.5 })).toMatchObject({ status: 426, batch: 0 });
    expect(read({})).toMatchObject({ status: 426, batch: 0 });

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

      ledger.receive({ origin: ORIGIN, batch: 1, unit: part(1, 1, line) });

      expect(
        ledger.receive({ origin: ORIGIN, batch: 2, unit: part(2, 1, line) })?.rejected,
      ).toEqual([{ seq: 7, reason: 'bad_event' }]);
      expect(kept).toHaveLength(0);
    }
  });

  test('a long line is let go once the store answered, stored or not', () => {
    for (const failures of [0, 1]) {
      const ledger = new UdpBatchLedger({ store: memory(failures).store });

      ledger.receive({ origin: ORIGIN, batch: 1, unit: part(1) });
      Fallback.of({
        read: () => {
          return ledger.receive({ origin: ORIGIN, batch: 2, unit: part(2) });
        },
        orElse: undefined,
      });

      expect(ledger.reassembly.line).toBeUndefined();
    }
  });
});

describe('what the second review of #1390 found', () => {
  // A batch number the ledger is past must not come back among the counted: it would never leave.
  test('a held batch the base has passed is not counted again', () => {
    const ledger = new UdpBatchLedger({ store: memory().store });

    ledger.receive({ origin: ORIGIN, batch: 1, unit: part(2) });
    ledger.receive({ origin: ORIGIN, batch: 1, unit: events(1) });

    expect(ledger.receive({ origin: ORIGIN, batch: 2, unit: part(1) })).toMatchObject({
      base: 2,
      got: [],
    });
  });

  test.each([
    ['a new number', 3, part(1, 2)],
    ['a number counted before the refusal', 1, part(1)],
  ])('the refusal said under %s is said again after the event is forgotten', (_, batch, late) => {
    const ledger = new UdpBatchLedger({
      store: ({ entries }) => {
        return entries
          .filter(({ seq }) => {
            return seq === 7;
          })
          .map(({ seq }) => {
            return { seq, reason: 'scope' };
          });
      },
    });

    const other = (index: number, at: number) => {
      const named = { project: 'VULCAN', id: `other-${100 + at}` };

      return { part: { ...part(index, 1, longLine(named)).part, ...named, seq: 100 + at } };
    };

    const refusal = [{ seq: 7, reason: 'scope' }];

    ledger.receive({ origin: ORIGIN, batch: 1, unit: part(1) });
    ledger.receive({ origin: ORIGIN, batch: 2, unit: part(2) });
    expect(ledger.receive({ origin: ORIGIN, batch, unit: late })?.rejected).toEqual(refusal);

    for (let at = 0; at < 16; at++) {
      ledger.receive({ origin: ORIGIN, batch: 4 + 2 * at, unit: other(1, at) });
      ledger.receive({ origin: ORIGIN, batch: 5 + 2 * at, unit: other(2, at) });
    }

    expect(ledger.receive({ origin: ORIGIN, batch, unit: late })?.rejected).toEqual(refusal);
  });

  test('an event with no event, or a number past what is exact, is no payload', () => {
    const body = { v: 1, origin: '0123456789abcdef', batch: 1 };

    const read = (changes: object) => {
      return UdpEventsPayload.read({ body: { ...body, ...changes } });
    };

    expect(read({ events: [{ seq: 1 }] })).toBeUndefined();
    expect(read({ events: [{ seq: 1e100, event: {} }] })).toBeUndefined();
    expect(read({ events: [{ seq: 2 ** 53, event: {} }] })).toBeUndefined();
    expect(read({ events: [{ seq: 1, event: {} }], batch: 2 ** 53 })).toBeUndefined();
    expect(read({ v: 2, batch: 1e100 })).toMatchObject({ batch: 0 });
  });

  test('a copy of a part already there does not put off the timeout', () => {
    const reassembly = new UdpReassembly();
    const last = part(2).part;

    reassembly.feed({ part: last, batch: 1, now: 0 });
    reassembly.feed({ part: last, batch: 1, now: 4000 });

    expect(reassembly.feed({ part: last, batch: 1, now: 5001 })).toBe('lost');
  });

  test('a part of the same id in another project is another event, and leaves this one be', () => {
    const reassembly = new UdpReassembly();
    const theirs = { ...part(1, 2).part, project: 'OTHER' };

    reassembly.feed({ part: part(1).part, batch: 1 });

    expect(reassembly.feed({ part: theirs, batch: 2 })).toBe('ignored');
    expect(reassembly.feed({ part: part(2).part, batch: 3 })).toBe('complete');
  });

  test('another version is told which one the server speaks', () => {
    expect(UdpEventsPayload.read({ body: { v: 2, batch: 7 } })).toEqual({
      status: 426,
      supported: [1],
      batch: 7,
    });
  });
});

describe('what an ack may say', () => {
  test('a batch of more events than a client packs gets no ack', () => {
    const { store, kept } = memory();
    const ledger = new UdpBatchLedger({ store });

    expect(
      ledger.receive({ origin: ORIGIN, batch: 1, unit: events(1, 2, 3, 4, 5, 6, 7) }),
    ).toBeUndefined();
    expect(ledger.receive({ origin: ORIGIN, batch: 0, unit: events(1) })).toBeUndefined();
    expect(kept).toHaveLength(0);
  });

  // Counted without its flag, a refused batch would pass for stored at the client.
  test('fits a datagram by saying less, never by leaving a flag out', () => {
    const ledger = new UdpBatchLedger({
      store: ({ entries }) => {
        return entries.map(({ seq }) => {
          return { seq, reason: 'scope' };
        });
      },
    });

    const send = (batch: number) => {
      return ledger.receive({ origin: ORIGIN, batch, unit: events(1, 2, 3, 4, 5, 6) });
    };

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
    const said = [
      ...(ack?.got ?? []),
      ...Array.from({ length: 64 }, (_, at) => {
        return base - at;
      }),
    ];

    expect(
      said.filter((batch) => {
        return !flagged.has(batch);
      }),
    ).toEqual([]);
  });
});
