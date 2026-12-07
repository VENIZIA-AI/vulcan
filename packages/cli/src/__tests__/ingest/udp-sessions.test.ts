import { describe, expect, test } from 'bun:test';
import { UdpSessionTable } from '../../ingest/index.ts';

const hello = (mark: number, ephemeral = 0) => ({
  address: Buffer.alloc(16, mark),
  port: 4000,
  random: Buffer.alloc(16, mark),
  ephemeral: Buffer.alloc(32, ephemeral),
});

const idOf = (mark: number): Buffer => {
  const id = Buffer.alloc(8);

  id.writeUInt32BE(mark);

  return id;
};

const table = () => new UdpSessionTable<string>();

const add = (into: UdpSessionTable<string>, mark: number, now = 0): Buffer => {
  const sessionId = idOf(mark);

  into.add({
    hello: hello(mark % 256, Math.floor(mark / 256)),
    sessionId,
    reply: Buffer.from(`reply ${mark}`),
    value: `session ${mark}`,
    now,
  });

  return sessionId;
};

describe('pending handshakes', () => {
  test('a repeated HELLO is found, by all four of its parts', () => {
    const sessions = table();

    add(sessions, 1);

    expect(sessions.replyTo({ hello: hello(1), now: 4999 })?.toString()).toBe('reply 1');
    expect(sessions.replyTo({ hello: hello(1, 9), now: 0 })).toBeUndefined();
    expect(sessions.replyTo({ hello: hello(1), now: 5000 })).toBeUndefined();
  });

  test('two ephemerals of one source and random, no third', () => {
    const sessions = table();

    add(sessions, 1);
    expect(sessions.isCrowded({ hello: hello(1, 1), now: 0 })).toBe(false);
    add(sessions, 257);

    expect(sessions.isCrowded({ hello: hello(1, 2), now: 0 })).toBe(true);
    expect(sessions.isCrowded({ hello: hello(1, 2), now: 5000 })).toBe(false);
  });

  test('the table holds 512, and a new one takes the place of the oldest', () => {
    const sessions = table();

    for (let mark = 1; mark <= 513; mark++) {
      add(sessions, mark);
    }

    expect(sessions.find({ sessionId: idOf(1), now: 0 })).toBeUndefined();
    expect(sessions.find({ sessionId: idOf(2), now: 0 })?.value).toBe('session 2');
  });
});

describe('the token', () => {
  const admit = (
    sessions: UdpSessionTable<string>,
    mark: number,
    tokenId: string | undefined,
    now = 0,
  ) => sessions.authenticate({ sessionId: add(sessions, mark, now), tokenId, now });

  test('a good one makes the session active, which then outlives the handshake', () => {
    const sessions = table();

    expect(admit(sessions, 1, 'a')).toBe(200);
    expect(sessions.find({ sessionId: idOf(1), now: 299_999 })?.isActive).toBe(true);
    expect(sessions.authenticate({ sessionId: idOf(1), tokenId: 'a', now: 300_000 })).toBe(200);
    expect(sessions.find({ sessionId: idOf(1), now: 600_000 })).toBeUndefined();
  });

  test('a bad one is answered 401 again, and a later good one does not revive it', () => {
    const sessions = table();

    expect(admit(sessions, 1, undefined)).toBe(401);
    expect(sessions.authenticate({ sessionId: idOf(1), tokenId: 'a', now: 100 })).toBe(401);
    expect(sessions.authenticate({ sessionId: idOf(1), tokenId: 'a', now: 5000 })).toBeUndefined();
  });

  test('four sessions a token, its own oldest gives way', () => {
    const sessions = table();

    admit(sessions, 1, 'b');

    for (let mark = 2; mark <= 6; mark++) {
      expect(admit(sessions, mark, 'a')).toBe(200);
    }

    expect(sessions.find({ sessionId: idOf(2), now: 0 })).toBeUndefined();
    expect(sessions.find({ sessionId: idOf(3), now: 0 })?.isActive).toBe(true);
    expect(sessions.find({ sessionId: idOf(1), now: 0 })?.isActive).toBe(true);
  });

  test('the oldest is by when it was authenticated, not by when it was last heard', () => {
    const sessions = table();

    for (let mark = 1; mark <= 4; mark++) {
      admit(sessions, mark, 'a');
    }

    sessions.find({ sessionId: idOf(1), now: 1 });
    admit(sessions, 5, 'a', 2);

    expect(sessions.find({ sessionId: idOf(1), now: 2 })).toBeUndefined();
    expect(sessions.find({ sessionId: idOf(2), now: 2 })?.isActive).toBe(true);
  });

  test('a full table answers 429 and evicts no one else', () => {
    const sessions = table();

    for (let mark = 1; mark <= 1000; mark++) {
      admit(sessions, mark, `token ${Math.ceil(mark / 4)}`);
    }

    expect(admit(sessions, 1001, 'new')).toBe(429);
    expect(sessions.authenticate({ sessionId: idOf(1001), tokenId: 'new', now: 1 })).toBe(429);
    expect(sessions.find({ sessionId: idOf(1), now: 0 })?.isActive).toBe(true);
    // A token at its cap trades one of its own, full table or not.
    expect(admit(sessions, 1002, 'token 1')).toBe(200);
    // Idle ones make room.
    expect(admit(sessions, 1003, 'new', 300_000)).toBe(200);
  });
});
