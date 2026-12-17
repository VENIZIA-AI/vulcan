import { describe, expect, test } from 'bun:test';
import { UdpConstants, UdpPayloadTypes } from '../../transports/constants.ts';
import type { IShipRow, IUdpPart } from '../../transports/types.ts';
import { UdpPacker } from '../../transports/udp-packer.ts';
import { UdpWire } from '../../transports/udp-wire.ts';
import { UdpReassembly } from '../helpers/udp-server.helper.ts';

const fill = (length: number, byte: number): Buffer => {
  return Buffer.alloc(length, byte);
};

const ORIGIN = 'a'.repeat(16);

const rowOf = (seq: number, summary: string, id = `event-${seq}`.padEnd(8, '0')): IShipRow => {
  return {
    seq,
    line: JSON.stringify({ id, ts: '2026-12-07T00:00:00.000Z', project: 'ACMEBETA', summary }),
  };
};

const lengthOf = (body: unknown): number => {
  return (
    UdpConstants.HEADER_BYTES +
    UdpWire.plaintext({ type: UdpPayloadTypes.EVENTS, body }).length +
    UdpConstants.TAG_BYTES
  );
};

describe('the udp messages', () => {
  test('HELLO0 and HELLO are 128 bytes, type and version first, zeros after', () => {
    const random = fill(16, 7);
    const hello0 = UdpWire.hello0({ random });
    const hello = UdpWire.hello({ cookie: fill(32, 1), ephemeral: fill(32, 2), random });

    expect(hello0.toString('hex')).toBe(`0101${'07'.repeat(16)}${'00'.repeat(110)}`);
    expect(hello.toString('hex')).toBe(
      `0301${'01'.repeat(32)}${'02'.repeat(32)}${'07'.repeat(16)}${'00'.repeat(46)}`,
    );
  });

  test('a COOKIE counts only with the version, the length and the random sent', () => {
    const random = fill(16, 7);
    const good = Buffer.concat([Buffer.from([2, 1]), random, fill(32, 9)]);

    expect(UdpWire.cookieOf({ datagram: good, random })).toEqual(fill(32, 9));

    const damagedFrames = [
      good.subarray(0, 49),
      Buffer.concat([good, fill(1, 0)]),
      Buffer.concat([Buffer.from([4, 1]), good.subarray(2)]),
      Buffer.concat([Buffer.from([2, 2]), good.subarray(2)]),
    ];

    for (const bad of damagedFrames) {
      expect(UdpWire.cookieOf({ datagram: bad, random })).toBeUndefined();
    }

    expect(UdpWire.cookieOf({ datagram: good, random: fill(16, 8) })).toBeUndefined();
  });

  test('a REPLY is exactly 114 bytes of version 1', () => {
    const good = Buffer.concat([Buffer.from([4, 1]), fill(32, 1), fill(16, 2), fill(64, 3)]);

    expect(UdpWire.replyOf({ datagram: good })).toEqual({
      ephemeral: fill(32, 1),
      random: fill(16, 2),
      signature: fill(64, 3),
    });
    expect(UdpWire.replyOf({ datagram: good.subarray(0, 113) })).toBeUndefined();
    expect(
      UdpWire.replyOf({ datagram: Buffer.concat([Buffer.from([4, 2]), good.subarray(2)]) }),
    ).toBeUndefined();
  });

  test('DATA: 17 bytes of header, then the sealed part; outside 36 to 1200 bytes or at 2^32 it is dropped', () => {
    const sessionId = Buffer.from('0102030405060708', 'hex');
    const header = UdpWire.header({ sessionId, counter: 1 });

    expect(header.toString('hex')).toBe('0501020304050607080000000000000001');

    const datagram = Buffer.concat([header, fill(19, 5)]);

    expect(UdpWire.dataOf({ datagram })).toEqual({
      header,
      sessionId,
      counter: 1,
      sealed: fill(19, 5),
    });
    expect(UdpWire.dataOf({ datagram: datagram.subarray(0, 35) })).toBeUndefined();
    expect(UdpWire.dataOf({ datagram: Buffer.concat([header, fill(1184, 0)]) })).toBeUndefined();

    const old = Buffer.from(header);

    old.writeBigUInt64BE(2n ** 32n, 9);

    expect(UdpWire.dataOf({ datagram: Buffer.concat([old, fill(19, 0)]) })).toBeUndefined();
  });

  test('AUTH is padded to a datagram of 128 bytes at least, and a token too long has none', () => {
    const short = UdpWire.auth({ token: 'abc' });

    expect((short?.length ?? 0) + 33).toBe(128);
    expect(JSON.parse(short?.subarray(1).toString() ?? '{}')).toMatchObject({ v: 1, token: 'abc' });
    expect(short?.[0]).toBe(UdpPayloadTypes.AUTH);
    expect((UdpWire.auth({ token: 'x'.repeat(200) })?.length ?? 0) + 33).toBeGreaterThan(128);
    expect(UdpWire.auth({ token: 'x'.repeat(2000) })).toBeUndefined();
  });
});

describe('what each datagram carries', () => {
  test('up to six whole events, and fewer when they do not fit', () => {
    const small = UdpPacker.pack({
      rows: Array.from({ length: 14 }, (_, at) => {
        return rowOf(at + 1, 'x');
      }),
      origin: ORIGIN,
    });
    const large = UdpPacker.pack({
      rows: [1, 2, 3].map((seq) => {
        return rowOf(seq, 'x'.repeat(600));
      }),
      origin: ORIGIN,
    });

    expect(
      small.units.map((unit) => {
        return 'events' in unit ? unit.events.length : 0;
      }),
    ).toEqual([6, 6, 2]);
    expect(large.units).toHaveLength(3);

    for (const unit of [...small.units, ...large.units]) {
      const body = UdpPacker.body({ unit, origin: ORIGIN, batch: 2 ** 40 });

      expect(lengthOf(body)).toBeLessThanOrEqual(1200);
    }
  });

  test('a long line goes in parts that fit with the longest envelope, and comes back byte for byte', () => {
    const row = rowOf(Number.MAX_SAFE_INTEGER - 1, 'đ€'.repeat(13_000), 'i'.repeat(64));
    const { units, dead } = UdpPacker.pack({ rows: [row], origin: ORIGIN });
    const parts = units.flatMap((unit): IUdpPart[] => {
      return 'part' in unit ? [unit.part] : [];
    });
    const server = new UdpReassembly();

    expect(dead).toEqual([]);
    expect(parts.length).toBe(Math.ceil(Buffer.byteLength(row.line) / 704));

    for (const unit of units) {
      const late = 'part' in unit ? { part: { ...unit.part, round: 5 } } : unit;
      const body = UdpPacker.body({
        unit: late,
        origin: ORIGIN,
        batch: Number.MAX_SAFE_INTEGER,
      });

      expect(lengthOf(body)).toBeLessThanOrEqual(1200);
    }

    // The last part first: it is held until the others are there.
    const order = [...parts.slice(-1), ...parts.slice(0, -1)];
    const answers = order.map((part, at) => {
      return server.feed({ part, batch: at + 1 });
    });

    expect(answers[0]).toBe('held');
    expect(answers.at(-1)).toBe('complete');
    expect(server.line).toBe(row.line);
  });

  test('a line of 64 KiB takes 94 parts; one past them, and one that is no event, are dead letters', () => {
    const frame = rowOf(1, '').line.length;
    const longest = UdpPacker.pack({
      rows: [rowOf(1, 'x'.repeat(65_536 - frame))],
      origin: ORIGIN,
    });
    const refused = UdpPacker.pack({
      rows: [rowOf(2, 'x'.repeat(70_000)), { seq: 3, line: 'no json' }, { seq: 4, line: '[1]' }],
      origin: ORIGIN,
    });

    expect(longest.units).toHaveLength(94);
    expect(refused.units).toEqual([]);
    expect(
      refused.dead.map((one) => {
        return [one.row.seq, one.reason];
      }),
    ).toEqual([
      [2, 'too_big'],
      [3, 'bad_event'],
      [4, 'bad_event'],
    ]);
  });
});

describe('the reassembly a server must do', () => {
  const part = (index: number, changes: Partial<IUdpPart> = {}): IUdpPart => {
    return {
      seq: 1,
      project: 'ACME',
      id: 'event-01',
      index,
      of: 3,
      round: 1,
      data: fill(index === 3 ? 10 : 704, index).toString('base64'),
      ...changes,
    };
  };

  test.each([
    ['of 1', part(1, { of: 1 })],
    ['of 95', part(1, { of: 95 })],
    ['an index of 0', part(0)],
    ['an index past of', part(4)],
    ['data that is no base64', part(1, { data: 'a b!' })],
    ['a first part that is short', part(1, { data: fill(703, 1).toString('base64') })],
    ['a last part that is long', part(3, { data: fill(705, 1).toString('base64') })],
  ])('%s gets no ack', (_, bad) => {
    expect(new UdpReassembly().feed({ part: bad, batch: 1 })).toBe('ignored');
  });

  test.each([
    ['of', { of: 4 }],
    ['seq', { seq: 2 }],
    ['bytes of an index already there', { index: 1, data: fill(704, 9).toString('base64') }],
  ])('another %s drops the event', (_, changes) => {
    const server = new UdpReassembly();

    server.feed({ part: part(1), batch: 1 });
    expect(server.feed({ part: part(2, changes), batch: 2 })).toBe('lost');
  });

  test('a second event waits while one is on the way', () => {
    const server = new UdpReassembly();

    server.feed({ part: part(1), batch: 1 });
    expect(server.feed({ part: part(1, { id: 'event-02' }), batch: 2 })).toBe('ignored');
  });

  test('after a drop only a later round starts the event afresh', () => {
    const server = new UdpReassembly();

    server.feed({ part: part(1), batch: 1 });
    server.drop();

    expect(server.feed({ part: part(2), batch: 9 })).toBe('lost');
    expect(server.feed({ part: part(1, { round: 2 }), batch: 10 })).toBe('buffered');
    expect(server.feed({ part: part(2), batch: 11 })).toBe('lost');
    expect(server.feed({ part: part(2, { round: 2 }), batch: 12 })).toBe('buffered');
    expect(server.feed({ part: part(3, { round: 2 }), batch: 13 })).toBe('complete');
    // A part sent again after the last ack was lost is not a loss.
    expect(server.feed({ part: part(1, { round: 2 }), batch: 10 })).toBe('buffered');
  });
});
