import { RecordValue } from '@venizia/vulcan/board';
import { UdpSessionTable } from '@venizia/vulcan/ingest';
import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { removeProjects } from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { IngestTokens } from '../ingest/tokens.ts';
import { B, bound, byHand, cleanUp, listen, row } from './ingest-udp.helper.ts';

afterAll(removeProjects);

afterEach(cleanUp);

const AUTH = (token: string, pad: number) => {
  return { v: 1, token, pad: '0'.repeat(pad) };
};

describe('the address a udp server answers', () => {
  test('is answered in full where the handshake proved it, and nowhere else with more than was sent', async () => {
    const server = await listen();
    const client = await byHand(server);
    const elsewhere = await bound();
    // Refused, so the ack of each names it and is longer than it.
    const home = await client.ask(client.events(1));
    const first = await client.unheard(client.events(2), elsewhere);
    const second = await client.unheard(client.events(3), elsewhere);
    // Stored: its ack is shorter than it, so a client whose address changed still hears it.
    const short = await client.ask(client.events(4, JSON.parse(row(4).line)), elsewhere);
    const back = await client.ask(client.events(5));

    expect([home, first, second, short, back]).toEqual([200, undefined, undefined, 200, 200]);
  });

  test('gets no ack of a token longer than the AUTH, from an address that proved nothing', async () => {
    const server = await listen();
    const client = await byHand(server, { isSilent: true });
    const elsewhere = await bound();

    const bare = await client.unheard(client.sealed(1, AUTH(server.token, 0)), elsewhere);
    const padded = await client.ask(client.sealed(1, AUTH(server.token, 80)), elsewhere);

    expect([bare, padded]).toEqual([undefined, 200]);
  });
});

describe('a session whose token may no longer send', () => {
  test('is told 401 at its next part, and is gone', async () => {
    const server = await listen();
    const client = await byHand(server);
    const held = await client.ask(client.part(1));

    IngestTokens.revoke({ db: server.db, id: server.id });

    const refused = await client.say(client.part(2));
    const after = await client.unheard(client.part(3));

    expect(held).toBe(200);
    expect(refused).toMatchObject({ status: 401, batch: 2 });
    expect(after).toBeUndefined();
  });

  test('is told 401 when it sends its token again', async () => {
    const server = await listen();
    const client = await byHand(server);

    IngestTokens.revoke({ db: server.db, id: server.id });

    const again = await client.say(client.sealed(1, AUTH(server.token, 80)));

    expect(again).toMatchObject({ status: 401, batch: 0 });
  });

  test('is told 403 for a part of another copy, and is gone', async () => {
    const server = await listen();
    const client = await byHand(server);
    const first = await client.ask(client.part(1));

    const other = await client.say(client.part(2, B));
    const after = await client.unheard(client.part(3));

    expect(first).toBe(200);
    expect(other).toMatchObject({ status: 403, batch: 2 });
    expect(after).toBeUndefined();
  });

  test('is told when to try again for a part once the day is used up', async () => {
    const server = await listen({ quotaBytes: 10 });
    const client = await byHand(server);

    const said = await client.say(client.part(1));

    expect(said).toMatchObject({ status: 429, batch: 1 });
    expect(RecordValue.isRecord(said?.['retry']) ? said['retry'].unit : '').toBe('millisecond');
    expect(Number(RecordValue.isRecord(said?.['retry']) ? said['retry'].value : 0)).toBeGreaterThan(
      0,
    );
  });
});

describe('what a refused AUTH says', () => {
  test('a full table says when to try again', async () => {
    const server = await listen();
    const client = await byHand(server, { isSilent: true });
    const full = spyOn(UdpSessionTable.prototype, 'authenticate').mockReturnValue(429);

    const said = await client.say(client.sealed(1, AUTH(server.token, 80)));

    full.mockRestore();
    expect(said).toMatchObject({ status: 429, batch: 0 });
    expect(said?.['retry']).toEqual({ value: 30, unit: 'second' });
  });

  test('another version is told with the batch of an AUTH', async () => {
    const server = await listen();
    const client = await byHand(server, { isSilent: true });

    const said = await client.say(client.sealed(1, { ...AUTH(server.token, 80), v: 2 }));

    expect(said).toMatchObject({ status: 426, batch: 0, supported: [1] });
  });
});

describe('what a quiet udp server holds', () => {
  test('is swept every 5 s by a timer that keeps no process alive and ends with the listener', async () => {
    const started = spyOn(globalThis, 'setInterval');
    const stopped = spyOn(globalThis, 'clearInterval');
    const swept = spyOn(UdpSessionTable.prototype, 'sweep');

    try {
      const server = await listen();
      const at = started.mock.calls.findIndex(([, every]) => {
        return every === 5000;
      });
      const [run] = started.mock.calls[at] ?? [];
      const timer = started.mock.results[at]?.value;

      const isKeeping =
        typeof timer === 'object' &&
        timer !== null &&
        'hasRef' in timer &&
        typeof timer.hasRef === 'function'
          ? timer.hasRef()
          : undefined;

      expect(isKeeping).toBe(false);

      if (typeof run === 'function') {
        run();
      }

      expect(swept).toHaveBeenCalledTimes(1);

      server.udp.close();
      expect(stopped).toHaveBeenCalledWith(timer);
    } finally {
      started.mockRestore();
      stopped.mockRestore();
      swept.mockRestore();
    }
  });
});
