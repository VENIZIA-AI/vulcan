import { describe, expect, test } from 'bun:test';
import { UdpPayloadTypes } from '../../transports/constants.ts';
import type { IShipRow, TUdpUnit } from '../../transports/types.ts';
import { UdpAckSchema, UdpBatches } from '../../transports/udp-batches.ts';
import type { TUdpAck } from '../../transports/udp-batches.ts';
import { UdpPacker } from '../../transports/udp-packer.ts';
import { UdpWire } from '../../transports/udp-wire.ts';
import { UdpServerModel } from '../helpers/udp-server.helper.ts';

const unit = (seq: number): TUdpUnit => {
  return { events: [{ seq, event: {} }] };
};

const ack = (changes: Record<string, unknown>) => {
  return UdpAckSchema.parse({ v: 1, status: 200, ...changes });
};

const batchesOf = (count: number, window = 32, first = 1) => {
  return new UdpBatches({
    units: Array.from({ length: count }, (_, at) => {
      return unit(at + 1);
    }),
    first,
    window,
  });
};

describe('the batch numbers of one send', () => {
  test('a number names one unit, and a later send goes on from the next', () => {
    const batches = batchesOf(3, 32, 10);

    expect(batches.due()).toEqual([10, 11, 12]);
    expect(batches.unitOf({ batch: 11 })).toEqual(unit(2));
    expect(batches.next).toBe(13);
  });

  test('the window is a span from the lowest number not counted', () => {
    const batches = batchesOf(10, 4);

    expect(batches.due()).toEqual([1, 2, 3, 4]);
    batches.apply({ ack: ack({ batch: 3, base: 0, got: [2, 3, 4] }) });
    expect(batches.due()).toEqual([]);
    batches.apply({ ack: ack({ batch: 1, base: 4 }) });
    expect(batches.due()).toEqual([5, 6, 7, 8]);
    expect(batches.pending()).toEqual([5, 6, 7, 8]);
  });

  test('an ack for a number not sent in this send changes nothing', () => {
    const batches = batchesOf(2, 32, 10);

    batches.due();

    for (const batch of [0, 9, 12]) {
      batches.apply({ ack: ack({ batch, base: 20 }) });
    }

    expect(batches.pending()).toEqual([10, 11]);
  });

  test('a status other than 200 counts nothing', () => {
    const batches = batchesOf(1);

    batches.due();
    batches.apply({ ack: ack({ status: 429, batch: 1, base: 1 }) });
    expect(batches.isDone).toBe(false);
  });

  test('a batch with refusals counts only with their list; without it, it is sent again', () => {
    const batches = batchesOf(2);

    batches.due();

    const first = batches.apply({ ack: ack({ batch: 2, base: 2, flagged: [1] }) });

    expect(first.resend).toEqual([1]);
    expect(batches.pending()).toEqual([1]);

    batches.apply({
      ack: ack({ batch: 1, base: 2, flagged: [1], rejected: [{ seq: 1, reason: 'scope' }] }),
    });
    expect(batches.isDone).toBe(true);
    expect([...batches.rejected]).toEqual([[1, 'scope']]);
  });

  test('a refusal of a seq the batch does not carry is not taken', () => {
    const batches = batchesOf(2);

    batches.due();
    batches.apply({ ack: ack({ batch: 1, base: 1, rejected: [{ seq: 2, reason: 'scope' }] }) });
    expect(batches.rejected.size).toBe(0);
  });
});

const rowsOf = (random: () => number, isLarge: boolean): IShipRow[] => {
  return Array.from({ length: isLarge ? 700 : 4 + Math.floor(random() * 40) }, (_, at) => {
    const isLong = random() < 0.15;

    return {
      seq: at + 1,
      line: JSON.stringify({
        // Two projects share each id.
        id: `event-${String(Math.floor(at / 2)).padStart(4, '0')}`,
        project: at % 2 === 0 ? 'ACME' : 'BETA',
        summary: 'x'.repeat(
          isLong ? 2000 + Math.floor(random() * 30_000) : Math.floor(random() * 300),
        ),
      }),
    };
  });
};

/** A small seeded generator, so a failing seed can be run again. */
const randomOf = (seed: number): (() => number) => {
  let state = seed;

  return () => {
    state = (state * 48_271) % 2_147_483_647;

    return state / 2_147_483_647;
  };
};

/** One send through a path that loses, reorders and repeats datagrams and acks, to a server that drops long events. */
const send = (seed: number) => {
  const random = randomOf(seed);
  // Every fiftieth send is long enough to pass 64 batch numbers.
  const rows = rowsOf(random, seed % 50 === 0);
  const refused = new Map(
    rows
      .filter(() => {
        return random() < 0.2;
      })
      .map((row) => {
        return [row.seq, random() < 0.5 ? 'scope' : 'bad_event'];
      }),
  );
  const server = new UdpServerModel((seq) => {
    return refused.get(seq);
  });
  const { units, dead } = UdpPacker.pack({ rows, origin: 'a'.repeat(16) });
  const batches = new UdpBatches({ units, first: 1, window: 1 + Math.floor(random() * 64) });
  const maxDrops = seed % 10 === 0 ? 12 : 3;
  const wire: number[] = [];
  const acks: TUdpAck[] = [];

  const take = <T>(from: T[]): T | undefined => {
    return from.splice(Math.floor(random() * from.length), 1)[0];
  };

  let drops = 0;
  let passedUnstored = 0;
  let checked = 0;

  const apply = (answer: TUdpAck): void => {
    wire.push(...batches.apply({ ack: answer }).resend);

    const acked = batches.ackedSeq;

    const unackedRows = rows.slice(checked, acked);

    for (const row of unackedRows) {
      if (!server.stored.has(row.seq) && !batches.rejected.has(row.seq)) {
        passedUnstored += 1;
      }
    }

    checked = Math.max(checked, acked);
  };

  for (let step = 0; step < 200_000 && !batches.isDone; step++) {
    wire.push(...batches.due());

    // The retransmit timer, which also fires while datagrams are still on the way.
    if ((wire.length === 0 && acks.length === 0) || random() < 0.005) {
      wire.push(...batches.pending());
    }

    const answered = random() < 0.5 || wire.length === 0 ? take(acks) : undefined;

    if (answered !== undefined) {
      apply(answered);
      continue;
    }

    const batch = take(wire);
    const carried = batch === undefined ? undefined : batches.unitOf({ batch });

    if (batch === undefined || carried === undefined) {
      continue;
    }

    // A part of a later round, under a later number, must still fit.
    const plaintext = UdpWire.plaintext({
      type: UdpPayloadTypes.EVENTS,
      body: UdpPacker.body({ unit: carried, origin: 'a'.repeat(16), batch }),
    });

    expect(UdpWire.fits({ plaintext })).toBe(true);

    if (random() < 0.15) {
      continue;
    }

    if (server.reassembly.isOpen && drops < maxDrops && random() < 0.02) {
      server.reassembly.drop();
      drops += 1;
    }

    // A step is 100 ms, so an event left alone for 50 steps times out.
    const answer = server.receive({ batch, unit: carried, now: step * 100 });

    if (answer !== undefined && random() >= 0.15) {
      acks.push(answer);
    }
  }

  return { rows, refused, server, batches, dead, passedUnstored };
};

describe('over a path that loses, reorders and drops', () => {
  test('every event is stored or refused, none silently left, in 100 seeded runs', () => {
    const bad: number[] = [];

    for (let seed = 1; seed <= 100; seed++) {
      const { rows, refused, server, batches, dead, passedUnstored } = send(seed);
      const isRight =
        batches.isDone &&
        passedUnstored === 0 &&
        batches.ackedSeq === rows.length &&
        [...refused.keys()].every((seq) => {
          return !server.stored.has(seq);
        }) &&
        dead.length === 0 &&
        batches.rejected.size === refused.size &&
        [...refused].every(([seq, reason]) => {
          return batches.rejected.get(seq) === reason;
        }) &&
        rows.every((row) => {
          return refused.has(row.seq) || server.stored.get(row.seq) === row.line;
        });

      if (!isRight) {
        bad.push(seed);
      }
    }

    expect(bad).toEqual([]);
  }, 120_000);
});
