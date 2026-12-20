import { describe, expect, test } from 'bun:test';
import { UdpConstants, UdpPayloadTypes } from '../../transports/constants.ts';
import type { IUdpPart, TUdpUnit } from '../../transports/types.ts';
import { UdpAckSchema, UdpBatches } from '../../transports/udp-batches.ts';
import { UdpPacker } from '../../transports/udp-packer.ts';
import { UdpWire } from '../../transports/udp-wire.ts';
import { UdpReassembly, UdpServerModel } from '../helpers/udp-server.helper.ts';

const ORIGIN = 'a'.repeat(16);

/** An event of `of` parts as a line: the server stores a long one only if it names what its parts do. */
const lineOf = (named: { project: string; id: string }, of: number): Buffer => {
  const bare = JSON.stringify({ ...named, text: '' }).length;
  const text = 'x'.repeat((of - 1) * 704 + 10 - bare);

  return Buffer.from(JSON.stringify({ ...named, text }));
};

const part = (index: number, of: number, changes: Partial<IUdpPart> = {}): IUdpPart => {
  const { project = 'ACME', id = 'event-01' } = changes;

  return {
    seq: 1,
    project,
    id,
    index,
    of,
    round: 1,
    data: lineOf({ project, id }, of)
      .subarray((index - 1) * 704, index * 704)
      .toString('base64'),
    ...changes,
  };
};

/** Feeds a server the parts of one event under their batch numbers, and returns the last ack. */
const receive = (server: UdpServerModel, parts: [number, IUdpPart][]) => {
  return parts
    .map(([batch, one]) => {
      return server.receive({ batch, unit: { part: one } });
    })
    .at(-1);
};

describe('two projects with one event id', () => {
  test('a stored event of one does not stand for the other', () => {
    const server = new UdpReassembly();

    server.feed({ part: part(1, 2), batch: 1 });
    expect(server.feed({ part: part(2, 2), batch: 2 })).toBe('complete');
    expect(server.feed({ part: part(3, 3, { project: 'BETA', seq: 2 }), batch: 3 })).toBe('held');
  });

  test('nor does a dropped one', () => {
    const server = new UdpReassembly();

    server.feed({ part: part(1, 2), batch: 1 });
    server.drop();

    expect(server.feed({ part: part(1, 2, { project: 'BETA', seq: 2 }), batch: 2 })).toBe(
      'buffered',
    );
  });
});

describe('a long event the server refuses', () => {
  const refusal = [{ seq: 1, reason: 'scope' }];

  test.each([
    ['in order', [1, 2, 3], 3],
    ['with its last part first', [3, 1, 2], 2],
  ])('is refused again when the batch that completed it comes again, %s', (_, order, last) => {
    const server = new UdpServerModel(() => {
      return 'scope';
    });
    const answer = receive(
      server,
      order.map((index) => {
        return [index, part(index, 3)];
      }),
    );

    expect(answer?.rejected).toEqual(refusal);
    expect(server.receive({ batch: last, unit: { part: part(last, 3) } })?.rejected).toEqual(
      refusal,
    );
    expect(server.stored.size).toBe(0);
  });

  test('a flagged batch whose ack carries no list is not counted', () => {
    const batches = new UdpBatches({
      units: [{ events: [{ seq: 1, event: {} }] }],
      first: 1,
      window: 32,
    });

    batches.due();

    const taken = batches.apply({
      ack: UdpAckSchema.parse({ v: 1, status: 200, batch: 1, base: 1, flagged: [1] }),
    });

    expect(taken.resend).toEqual([1]);
    expect(batches.isDone).toBe(false);
  });
});

describe('a part that comes late', () => {
  const second = (index: number) => {
    return part(index, 2, { id: 'event-02', seq: 2 });
  };

  const third = (index: number) => {
    return part(index, 2, { id: 'event-03', seq: 3 });
  };

  test('of a batch already counted, it opens nothing', () => {
    const server = new UdpServerModel();

    receive(server, [
      [1, part(1, 2)],
      [2, part(2, 2)],
      [3, second(1)],
      [4, second(2)],
    ]);

    expect(server.receive({ batch: 1, unit: { part: part(1, 2) } })?.base).toBe(4);
    expect(server.receive({ batch: 5, unit: { part: third(1) } })?.base).toBe(5);
  });

  test('of a round that a later one replaced, it opens nothing', () => {
    const server = new UdpServerModel();

    // Batch 2, the second part of round 1, is still on its way.
    receive(server, [
      [1, part(1, 2)],
      [3, part(1, 2, { round: 2 })],
      [4, part(2, 2, { round: 2 })],
      [5, second(1)],
      [6, second(2)],
    ]);
    server.receive({ batch: 2, unit: { part: part(2, 2) } });

    expect(server.receive({ batch: 7, unit: { part: third(1) } })).toBeDefined();
  });
});

describe('what the packer may cut', () => {
  const pack = (line: string) => {
    return UdpPacker.pack({ rows: [{ seq: 1, line }], origin: ORIGIN });
  };

  const lengthOf = (unit: TUdpUnit): number => {
    return (
      UdpWire.plaintext({
        type: UdpPayloadTypes.EVENTS,
        body: UdpPacker.body({ unit, origin: ORIGIN, batch: Number.MAX_SAFE_INTEGER }),
      }).length +
      UdpConstants.HEADER_BYTES +
      UdpConstants.TAG_BYTES
    );
  };

  test('a short line that is long once written again never goes as one part', () => {
    const line = `{"id":"event-01","project":"ACME","n":[${Array(100).fill('1e20').join(',')}]}`;
    const { units, dead } = pack(line);
    const parts = units.flatMap((unit): IUdpPart[] => {
      return 'part' in unit ? [unit.part] : [];
    });
    const server = new UdpReassembly();

    expect(dead).toEqual([]);
    expect(parts.length).toBeGreaterThan(1);

    const indexedParts = parts.entries();

    for (const [at, one] of indexedParts) {
      server.feed({ part: one, batch: at + 1 });
    }

    expect(JSON.parse(server.line ?? 'null')).toEqual(JSON.parse(line));
  });

  test.each([
    ['a project of 20 letters', { project: 'A'.repeat(20) }],
    ['a project with a quote', { project: 'AC"ME' }],
    ['an id of 70 characters', { id: 'i'.repeat(70) }],
    ['an id with a quote', { id: 'event"01' }],
  ])('a long event with %s is a bad event, not a datagram', (_, changes) => {
    const event = { id: 'event-01', project: 'ACME', summary: 'x'.repeat(3000), ...changes };
    const { units, dead } = pack(JSON.stringify(event));

    expect(units).toEqual([]);
    expect(
      dead.map((one) => {
        return one.reason;
      }),
    ).toEqual(['bad_event']);
  });

  test('no part is longer than a datagram with the longest project and id', () => {
    const event = { id: 'i'.repeat(64), project: 'A'.repeat(8), summary: 'x'.repeat(60_000) };
    const { units } = pack(JSON.stringify(event));

    expect(Math.max(...units.map(lengthOf))).toBeLessThanOrEqual(1200);
  });
});

/** The units of one long event of three parts, then one whole event. */
const longThenShort = (): TUdpUnit[] => {
  return [
    ...[1, 2, 3].map((index) => {
      return { part: part(index, 3) };
    }),
    { events: [{ seq: 2, event: {} }] },
  ];
};

const acked = (changes: Record<string, unknown>) => {
  return UdpAckSchema.parse({ v: 1, status: 200, ...changes });
};

describe('how far the cursor may go', () => {
  const start = (units = longThenShort()) => {
    const batches = new UdpBatches({ units, first: 1, window: 32 });

    batches.due();

    return batches;
  };

  test('not into a long event that is not whole', () => {
    const batches = start();

    batches.apply({ ack: acked({ batch: 2, base: 2 }) });
    expect(batches.ackedSeq).toBe(0);

    batches.apply({ ack: acked({ batch: 3, base: 3 }) });
    expect(batches.ackedSeq).toBe(1);

    batches.apply({ ack: acked({ batch: 4, base: 4 }) });
    expect(batches.ackedSeq).toBe(2);
  });

  test('not into one whose refusal has not arrived', () => {
    const batches = start();

    // The last part counts, and the part that completed the event is flagged with no list yet.
    batches.apply({ ack: acked({ batch: 4, base: 4, flagged: [2] }) });
    expect(batches.ackedSeq).toBe(0);

    batches.apply({
      ack: acked({ batch: 2, base: 4, flagged: [2], rejected: [{ seq: 1, reason: 'scope' }] }),
    });
    expect(batches.ackedSeq).toBe(2);
  });

  test('a part counted as lost holds it, and the next round is already queued', () => {
    const batches = start();
    const taken = batches.apply({
      ack: acked({
        batch: 1,
        base: 1,
        flagged: [1],
        rejected: [{ seq: 1, reason: 'fragment_lost' }],
      }),
    });

    expect(taken.lost).toEqual([1]);
    expect(batches.ackedSeq).toBe(0);
    expect(
      batches.due().map((batch) => {
        return batches.unitOf({ batch });
      }),
    ).toMatchObject(
      [1, 2, 3].map((index) => {
        return { part: { index, round: 2 } };
      }),
    );
  });

  test('fragment_lost of a whole event is a refusal, not a silent count', () => {
    const batches = start([{ events: [{ seq: 7, event: {} }] }]);

    batches.apply({
      ack: acked({
        batch: 1,
        base: 1,
        flagged: [1],
        rejected: [{ seq: 7, reason: 'fragment_lost' }],
      }),
    });

    expect([...batches.rejected]).toEqual([[7, 'bad_event']]);
  });
});

describe('what a server remembers of a long event', () => {
  test('its refusal is said of every later part, of any round', () => {
    const server = new UdpServerModel(() => {
      return 'scope';
    });

    receive(
      server,
      [1, 2, 3].map((index) => {
        return [index, part(index, 3)];
      }),
    );

    const later: [number, IUdpPart][] = [
      [1, part(1, 3)],
      [9, part(2, 3, { round: 2 })],
    ];

    for (const [batch, one] of later) {
      expect(server.receive({ batch, unit: { part: one } })?.rejected).toEqual([
        { seq: 1, reason: 'scope' },
      ]);
    }
  });

  test('an event with no part for 5 s is dropped', () => {
    const server = new UdpServerModel();

    server.receive({ batch: 1, unit: { part: part(1, 3) }, now: 0 });
    server.receive({ batch: 2, unit: { part: part(2, 3) }, now: 4000 });

    expect(server.receive({ batch: 3, unit: { part: part(3, 3) }, now: 9001 })?.rejected).toEqual([
      { seq: 1, reason: 'fragment_lost' },
    ]);
  });
});

describe('what the memory of a server is bounded by', () => {
  test('the answer of a part batch goes once the number is 64 behind', () => {
    const server = new UdpServerModel();

    server.receive({ batch: 1, unit: { part: part(1, 2) } });
    server.reassembly.drop();
    server.receive({ batch: 2, unit: { part: part(2, 2) } });

    for (let batch = 3; batch <= 70; batch++) {
      server.receive({ batch, unit: { events: [{ seq: batch, event: {} }] } });
    }

    expect(server.receive({ batch: 2, unit: { part: part(2, 2) } })?.rejected).toEqual([]);
  });

  test('a refusal of a whole long event is kept for the last 16', () => {
    const server = new UdpServerModel(() => {
      return 'scope';
    });

    for (let at = 0; at < 17; at++) {
      const changes = { id: `event-${100 + at}`, seq: at + 1 };

      receive(server, [
        [2 * at + 1, part(1, 2, changes)],
        [2 * at + 2, part(2, 2, changes)],
      ]);
    }

    const late = (at: number) => {
      return server.receive({
        batch: 40 + at,
        unit: { part: part(1, 2, { id: `event-${100 + at}`, seq: at + 1 }) },
      })?.rejected;
    };

    expect(late(1)).toEqual([{ seq: 2, reason: 'scope' }]);
    expect(late(0)).toEqual([]);
  });
});

test('an outcome of a stored event takes a place among the 16 too', () => {
  const server = new UdpServerModel((seq) => {
    return seq === 1 ? 'scope' : undefined;
  });

  for (let at = 0; at < 17; at++) {
    const changes = { id: `event-${100 + at}`, seq: at + 1 };

    receive(server, [
      [2 * at + 1, part(1, 2, changes)],
      [2 * at + 2, part(2, 2, changes)],
    ]);
  }

  const late = { part: part(1, 2, { id: 'event-100' }) };

  expect(server.receive({ batch: 40, unit: late })?.rejected).toEqual([]);
});

test.each([
  ['a project of 20 letters', { project: 'A'.repeat(20) }],
  ['an id of 4 characters', { id: 'abcd' }],
  ['no project', { project: undefined }],
])('a short event with %s is a bad event too', (_, changes) => {
  const event = { id: 'event-01', project: 'ACME', ...changes };
  const { units, dead } = UdpPacker.pack({
    rows: [{ seq: 1, line: JSON.stringify(event) }],
    origin: ORIGIN,
  });

  expect(units).toEqual([]);
  expect(
    dead.map((one) => {
      return one.reason;
    }),
  ).toEqual(['bad_event']);
});

test('parts are cut from the event as it would go whole, not from the stored line', () => {
  const event = { id: 'event-01', project: 'ACME', summary: 'x'.repeat(2000) };
  const { units } = UdpPacker.pack({
    rows: [{ seq: 1, line: JSON.stringify(event, null, 2) }],
    origin: ORIGIN,
  });
  const bytes = units.map((unit) => {
    return Buffer.from('part' in unit ? unit.part.data : '', 'base64');
  });

  expect(Buffer.concat(bytes).toString()).toBe(JSON.stringify(event));
});

describe('the bounds', () => {
  test.each([
    ['a 426 in the version of the server', { v: 2, status: 426, supported: [1] }, true],
    ['a 429 to the token', { v: 1, status: 429, retry: { value: 5, unit: 'second' } }, true],
    ['an ack of another version', { v: 2, status: 200, batch: 1 }, false],
  ])('the ack schema takes %s: %o', (_, body, isTaken) => {
    expect(UdpAckSchema.safeParse(body).success).toBe(isTaken);
  });

  test.each([
    ['a window of 0', { first: 1, window: 0 }],
    ['a window past 64', { first: 1, window: 65 }],
    ['the number of the token ack', { first: 0, window: 32 }],
  ])('no batches are made with %s', (_, bounds) => {
    expect(() => {
      return new UdpBatches({ units: [], ...bounds });
    }).toThrow();
  });

  test('a message is not written from a field of the wrong length or a counter past the key', () => {
    const good = {
      cookie: Buffer.alloc(32),
      ephemeral: Buffer.alloc(32),
      random: Buffer.alloc(16),
    };
    const sessionId = Buffer.alloc(8);

    expect(() => {
      return UdpWire.hello0({ random: Buffer.alloc(15) });
    }).toThrow();
    expect(() => {
      return UdpWire.hello({ ...good, cookie: Buffer.alloc(31) });
    }).toThrow();
    expect(() => {
      return UdpWire.hello({ ...good, ephemeral: Buffer.alloc(33) });
    }).toThrow();
    expect(() => {
      return UdpWire.header({ sessionId: Buffer.alloc(7), counter: 0 });
    }).toThrow();
    expect(() => {
      return UdpWire.header({ sessionId, counter: 2 ** 32 });
    }).toThrow();
    expect(() => {
      return UdpWire.header({ sessionId, counter: -1 });
    }).toThrow();
  });
});
