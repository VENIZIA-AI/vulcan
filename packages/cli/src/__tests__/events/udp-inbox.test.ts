import { expect, test } from 'bun:test';
import { UdpConstants, UdpMessageTypes } from '../../transports/constants.ts';
import { UdpInbox } from '../../transports/udp-inbox.ts';

const datagram = (type: number, mark = 0, length = 36): Buffer => {
  const made = Buffer.alloc(length);

  made[0] = type;
  made.writeUInt32BE(mark, 1);

  return made;
};

const data = (mark = 0, length?: number): Buffer => {
  return datagram(UdpMessageTypes.DATA, mark, length);
};

const drain = async (inbox: UdpInbox): Promise<number[]> => {
  const marks: number[] = [];

  for (;;) {
    const next = await inbox.take({ ms: 1 });

    if (next === undefined) {
      return marks;
    }

    marks.push(next.readUInt32BE(1));
  }
};

test('a flood keeps the newest only, so memory has a bound', async () => {
  const inbox = new UdpInbox({ types: [UdpMessageTypes.DATA] });

  for (let mark = 0; mark < 5000; mark++) {
    inbox.put(data(mark));
  }

  const kept = await drain(inbox);

  expect(kept).toHaveLength(128);
  expect(kept[0]).toBe(5000 - 128);
});

test('only the types it waits for, and nothing longer than a datagram may be', async () => {
  const inbox = new UdpInbox({ types: [UdpMessageTypes.DATA] });

  inbox.put(Buffer.alloc(0));
  inbox.put(datagram(UdpMessageTypes.COOKIE, 1));
  inbox.put(data(2, UdpConstants.MAX_DATAGRAM_BYTES + 1));
  inbox.put(data(3, UdpConstants.MAX_DATAGRAM_BYTES));

  const result = await drain(inbox);
  expect(result).toEqual([3]);
});

test('turning to other types forgets what waited', async () => {
  const inbox = new UdpInbox({ types: [UdpMessageTypes.REPLY] });

  inbox.put(datagram(UdpMessageTypes.REPLY, 1));
  inbox.only({ types: [UdpMessageTypes.DATA] });
  inbox.put(data(2));

  const result = await drain(inbox);
  expect(result).toEqual([2]);
});

// A flood must not keep a wait from ending: the retransmits and the deadlines hang on it.
test('a wait that is over gives nothing, whatever is queued', async () => {
  const inbox = new UdpInbox({ types: [UdpMessageTypes.DATA] });

  inbox.put(data(1));

  const result = await inbox.take({ ms: 0 });
  expect(result).toBeUndefined();
  const result2 = await inbox.take({ ms: -5 });
  expect(result2).toBeUndefined();
  const result3 = await drain(inbox);
  expect(result3).toEqual([1]);
});
