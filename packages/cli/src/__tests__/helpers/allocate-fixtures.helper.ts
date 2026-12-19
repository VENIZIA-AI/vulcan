import { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RecordValue } from '../../common/record.ts';
import { VulcanConfigSchema } from '../../config/index.ts';
import { FlowId } from '../../events/flow-id.ts';
import { EventStore } from '../../events/index.ts';
import { FlowAllocator } from '../../transports/allocator.ts';
import { createProject } from './project.helper.ts';

/** What a fake numbering server answers next. */
export interface IServerState {
  next: number;
  status: number;
  isDown: boolean;
  id?: string;
  aliased: { from: string; to: string }[];
}

export const KEY = 'ACME';

export const TEMP = /^VULZ-ACME-T[A-Z2-7]{8}$/;

export interface ICall {
  path: string;
  auth: string | null;
  body: Record<string, unknown>;
}

/** A server that numbers flows: it answers `/flow` and `/flow/register`, or fails the way `state` says. */
export const server = () => {
  const calls: ICall[] = [];
  const given = new Map<unknown, string>();
  const state: IServerState = { next: 40, status: 200, isDown: false, aliased: [] };

  const fetcher = async (url: string, init: BunFetchRequestInit): Promise<Response> => {
    const body: unknown = JSON.parse(String(init.body));
    const path = new URL(url).pathname;

    if (state.isDown) {
      throw new TypeError('connect ECONNREFUSED');
    }

    calls.push({
      path,
      auth: new Headers(init.headers).get('authorization'),
      body: RecordValue.isRecord(body) ? body : {},
    });

    if (state.status !== 200) {
      return new Response('never kept', { status: state.status });
    }

    if (path.endsWith('/flow/register')) {
      const sent =
        RecordValue.isRecord(body) && Array.isArray(body['numbers']) ? body['numbers'] : [];
      // A pair for a number that was not sent is a bad answer, so only the sent ones are said.
      const aliased = state.aliased.filter(({ from }) => {
        return sent.includes(FlowId.numberOf({ id: from }));
      });
      const moved = new Set(
        aliased.map(({ from }) => {
          return FlowId.numberOf({ id: from });
        }),
      );
      const taken = sent.filter((number) => {
        return !moved.has(Number(number));
      });

      return Response.json({ v: 1, status: 200, taken, aliased });
    }

    const key = RecordValue.isRecord(body) ? body['key'] : undefined;
    const known = given.get(key);

    if (known !== undefined) {
      return Response.json({ v: 1, status: 409, id: known }, { status: 409 });
    }

    const id = state.id ?? `VULZ-ACME-${state.next}`;

    state.next += 1;
    given.set(key, id);

    return Response.json({ v: 1, status: 200, id });
  };

  return { calls, given, state, fetcher };
};

export const profile = (opts: { root: string; use: boolean }): void => {
  writeFileSync(
    join(opts.root, '.agents/local/profile.json'),
    JSON.stringify({
      schemaVersion: 1,
      board: {
        events: {
          transports: {
            central: {
              type: 'http',
              use: opts.use,
              ...(opts.use
                ? {
                    token: {
                      use: true,
                      secret: { file: '.agents/local/secrets/central.token' },
                      sendTo: 'localhost',
                    },
                  }
                : {}),
            },
          },
        },
      },
    }),
  );
};

/** The digest `project sync` writes for an entry. */
export const digestOf = (tracked: unknown): string => {
  const held = VulcanConfigSchema.parse({ events: { transports: [tracked] } }).events.transports[0];

  return createHash('sha256').update(JSON.stringify(held)).digest('hex');
};

export const project = (
  opts: { allocate?: boolean; url?: string; local?: boolean } = {},
): string => {
  const url = opts.url ?? 'https://localhost/in/';
  const tracked = {
    name: 'central',
    type: 'http',
    use: true,
    url,
    allocate: { use: opts.allocate ?? true },
  };
  const root = createProject({
    files: {
      '.configs/vulcan.config.mts': `export default ${JSON.stringify({ project: { name: 'acme', key: KEY }, board: { events: { transports: [tracked] } } })};\n`,
    },
  });

  mkdirSync(join(root, '.agents/local/secrets'), { recursive: true });
  writeFileSync(join(root, '.agents/local/secrets/central.token'), 'T0KEN\n', { mode: 0o600 });
  writeFileSync(
    join(root, '.agents/local/vulcan.manifest.json'),
    JSON.stringify({
      project: { key: KEY },
      events: {
        log: true,
        transports: [
          {
            name: 'central',
            type: 'http',
            use: true,
            destination: url,
            host: 'localhost',
            digest: digestOf(tracked),
          },
        ],
      },
    }),
  );
  profile({ root, use: opts.local ?? true });

  return root;
};

export const next = (opts: { root: string; fake: ReturnType<typeof server> }) => {
  return FlowAllocator.next({ root: opts.root, key: KEY, fetcher: opts.fake.fetcher });
};

export const resolve = (opts: { root: string; fake: ReturnType<typeof server> }) => {
  return FlowAllocator.resolve({ root: opts.root, key: KEY, fetcher: opts.fake.fetcher });
};

export const read = <T>(opts: { root: string; sql: string }): T[] => {
  const db = new Database(join(opts.root, '.agents/local/vulz.db'), { readonly: true });

  try {
    return db.query<T, []>(opts.sql).all();
  } finally {
    db.close();
  }
};

export const notes = (root: string): string[] => {
  return EventStore.readAll({ root })
    .events.filter((event) => {
      return event.type === 'needs-owner';
    })
    .map((event) => {
      return event.summary;
    });
};

/**
 * A server as the contract has it: a sent number it holds already is another copy's, so the sender's moves to a new one above
 * every number of the request.
 */
export const faithful = (opts: { delayMs?: number; counter?: number } = {}) => {
  const owned = new Set<number>();
  const given = new Map<unknown, string>();
  const calls: { path: string; numbers: number[] }[] = [];
  let counter = opts.counter ?? 100;

  const fetcher = async (url: string, init: BunFetchRequestInit): Promise<Response> => {
    const parsed: unknown = JSON.parse(String(init.body));
    const body = RecordValue.isRecord(parsed) ? parsed : {};
    const path = new URL(url).pathname;
    const numbers = Array.isArray(body['numbers']) ? body['numbers'].map(Number) : [];

    calls.push({ path, numbers });
    await Bun.sleep(opts.delayMs ?? 0);

    if (path.endsWith('/flow/register')) {
      const taken: number[] = [];
      const aliased: { from: string; to: string }[] = [];

      counter = Math.max(counter, ...numbers);

      for (const number of numbers) {
        if (owned.has(number)) {
          counter += 1;
          owned.add(counter);
          aliased.push({ from: `VULZ-ACME-${number}`, to: `VULZ-ACME-${counter}` });
        } else {
          owned.add(number);
          taken.push(number);
        }
      }

      return Response.json({ v: 1, status: 200, taken, aliased });
    }

    const known = given.get(body['key']);

    if (known !== undefined) {
      return Response.json({ v: 1, status: 409, id: known }, { status: 409 });
    }

    counter += 1;
    owned.add(counter);
    given.set(body['key'], `VULZ-ACME-${counter}`);

    return Response.json({ v: 1, status: 200, id: `VULZ-ACME-${counter}` });
  };

  return { fetcher, calls, owned };
};
