import type { Database } from 'bun:sqlite';
import { randomBytes } from 'node:crypto';
import { RecordValue } from '../common/record.ts';
import {
  EventConstants,
  EventSources,
  EventStoreConstants,
  EventTypes,
  AliasOutcomes,
} from '../events/common/index.ts';
import { AliasStore } from '../events/alias-store.ts';
import { FlowAliases } from '../events/flow-aliases.ts';
import { FlowId } from '../events/flow-id.ts';
import { EventLog } from '../events/log.ts';
import { EventStore } from '../events/store.ts';
import { ActiveTransports } from './active.ts';
import { AllocatorConstants, TransportTypes } from './constants.ts';
import { HttpSender } from './http-sender.ts';
import type { IHttpSenderOptions } from './http-sender.ts';
import { ShipOutbox } from './outbox.ts';
import type { IResolvedTransport } from './resolver.ts';
import { TransportSenders } from './senders.ts';

export interface IAllocateOptions {
  root: string;
  key: string;
  /** A test replaces the network. */
  fetcher?: IHttpSenderOptions['fetcher'];
  /** The allocating entry, when the caller has resolved it already. */
  entry?: IResolvedTransport;
}

/** The allocating entry of this machine, ready to call; `sender` is absent when it must not be called. */
interface IServer {
  name: string;
  href: string;
  sender?: HttpSender;
  /** Why it is not called, for the person who asked for a flow. */
  reason: string;
}

type TAnswer = { status: number; body: unknown } | { error: string };

/**
 * Flow numbers from the one http entry with `allocate: { use: true }`. Only `vulcan flow` and that entry's shipper load this: no
 * hook calls a server. A number the server cannot give now is a temporary id, which the shipper resolves later.
 */
export class FlowAllocator {
  /**
   * The id of a new flow: the server's number, else a temporary id; a local number when no entry allocates here, or while the
   * numbers already given out could not be registered. `note` says why it is not the server's. Waits 2 s at most.
   */
  static async next(opts: IAllocateOptions): Promise<{ id: string; note?: string }> {
    const { root, key } = opts;
    const server = await FlowAllocator.open(opts);

    if (server === undefined) {
      return { id: FlowId.next({ root, key }) };
    }

    using store = EventStore.open({ root });

    const deadline = Date.now() + AllocatorConstants.BUDGET_MS;

    const isKnown = await FlowAllocator.ensureRegistered({ root, key, store, server, deadline });

    if (!isKnown) {
      return {
        id: FlowId.next({ root, key }),
        note: `a local number: ${server.name} did not take the numbers given out here (${server.reason})`,
      };
    }

    const temp = AliasStore.tempId({ project: key });
    const given = await FlowAllocator.ask({ root, key, store, server, temp, deadline });

    if (given !== undefined && AliasStore.take({ db: store.database(), project: key, id: given })) {
      FlowId.claim({ root, key, number: FlowId.numberOf({ id: given }) });

      return { id: given };
    }

    if (given !== undefined) {
      server.reason = `it gave ${given}, which is already a flow here`;
      FlowAllocator.stick({ root, key, store, server, temp, to: given });
    }

    store.flowTemp({ project: key, id: temp });

    return { id: temp, note: `a temporary id until ${server.name} numbers it (${server.reason})` };
  }

  /**
   * Gives the temporary ids their numbers, a few at a time, and registers first when that never succeeded. The whole pass has one
   * budget, shorter than the shipper's heartbeat, and stops at the first call that fails.
   */
  static async resolve(opts: IAllocateOptions): Promise<void> {
    const { root, key } = opts;

    using store = EventStore.open({ root });

    const db = store.database();
    const temps = AliasStore.temps({ db, project: key, limit: AllocatorConstants.RESOLVE });
    const held = FlowAllocator.meta({ db, key: EventStoreConstants.REGISTERED_KEY });

    // After most batches there is nothing to do, and then no config or secret is read.
    if (temps.length === 0 && held !== undefined) {
      return;
    }

    const server = await FlowAllocator.open(opts);

    if (server?.sender === undefined) {
      return;
    }

    const deadline = Date.now() + AllocatorConstants.PASS_MS;
    const isKnown = await FlowAllocator.ensureRegistered({ root, key, store, server, deadline });

    if (!isKnown) {
      return;
    }

    for (const temp of temps) {
      // oxlint-disable-next-line no-await-in-loop -- one call at a time: a failure stops the rest
      const to = await FlowAllocator.ask({ root, key, store, server, temp, deadline });

      if (to === undefined) {
        return;
      }

      const outcome = store.flowAlias({
        project: key,
        from: temp,
        to,
        transports: ActiveTransports.read({ root }),
      });

      if (outcome === AliasOutcomes.TAKEN) {
        FlowAllocator.stick({ root, key, store, server, temp, to });
      } else {
        FlowId.claim({ root, key, number: FlowId.numberOf({ id: to }) });
      }
    }
  }

  private static stick(opts: {
    root: string;
    key: string;
    store: EventStore;
    server: IServer;
    temp: string;
    to: string;
  }): void {
    const { temp, to, server } = opts;

    AliasStore.stick({ db: opts.store.database(), temp, to });
    FlowAllocator.note({
      ...opts,
      text: `${server.name} gave ${to} to ${temp}, but ${to} is already a flow here: ${temp} keeps its id`,
    });
  }

  private static async allocating(opts: IAllocateOptions): Promise<IResolvedTransport | undefined> {
    if (opts.entry !== undefined) {
      return opts.entry;
    }

    const entries = await TransportSenders.entries(opts);

    return entries.find((one) => one.isAllocator && one.isActive);
  }

  private static async open(opts: IAllocateOptions): Promise<IServer | undefined> {
    const entry = await FlowAllocator.allocating(opts);

    if (entry === undefined || !entry.tracked.use || entry.tracked.type !== TransportTypes.HTTP) {
      return undefined;
    }

    const server = { name: entry.name, href: new URL(entry.tracked.url).href, reason: '' };

    if (!TransportSenders.isSynced({ root: opts.root, entry })) {
      return {
        ...server,
        reason: 'the config changed since the last sync: run vulcan project sync',
      };
    }

    using store = EventStore.open({ root: opts.root });

    const db = store.database();
    const built = TransportSenders.http({
      root: opts.root,
      db,
      entry,
      origin: '',
      ...(opts.fetcher === undefined ? {} : { fetcher: opts.fetcher }),
    });

    if (built === undefined || !(built.sender instanceof HttpSender)) {
      return { ...server, reason: 'its token, certificate or CA file cannot be read' };
    }

    if (ShipOutbox.cursor({ db, name: entry.name })?.halted === built.fingerprint) {
      return { ...server, reason: 'it is halted' };
    }

    return { ...server, sender: built.sender };
  }

  private static async ensureRegistered(
    opts: Parameters<typeof FlowAllocator.register>[0],
  ): Promise<boolean> {
    const db = opts.store.database();
    const held = FlowAllocator.meta({ db, key: EventStoreConstants.REGISTERED_KEY });

    if (held === opts.server.href) {
      return true;
    }

    const isTaken = await FlowAllocator.register(opts);

    return isTaken;
  }

  /** Sends the numbers given out here that this server has not taken. Only a 200 with no number given out meanwhile counts as registered. */
  private static async register(opts: {
    root: string;
    key: string;
    store: EventStore;
    server: IServer;
    deadline: number;
  }): Promise<boolean> {
    const { root, key, store, server } = opts;

    if (server.sender === undefined) {
      return false;
    }

    const db = store.database();
    const mark = randomBytes(8).toString('hex');

    FlowAllocator.setMeta({ db, key: EventStoreConstants.REGISTERING_KEY, value: mark });

    const numbers = AliasStore.unregistered({
      db,
      project: key,
      server: server.href,
      claimed: FlowId.claimed({ root, key }),
    });
    const answer = await FlowAllocator.call({
      server,
      path: AllocatorConstants.REGISTER_PATH,
      body: { v: 1, project: key, numbers },
      deadline: opts.deadline,
    });
    const body = FlowAllocator.accepted({ root, key, store, server, answer, statuses: [200] });

    if (body === undefined) {
      return false;
    }

    AliasStore.registered({ db, project: key, server: server.href, numbers });

    const { aliased } = body;
    const sent = new Set(numbers);

    FlowAllocator.applyAliased({ root, key, store, server, aliased, sent });

    return db
      .transaction(() => {
        if (FlowAllocator.meta({ db, key: EventStoreConstants.REGISTERING_KEY }) !== mark) {
          server.reason = 'a number was given out here while it registered';

          return false;
        }

        FlowAllocator.setMeta({ db, key: EventStoreConstants.REGISTERED_KEY, value: server.href });

        return true;
      })
      .immediate();
  }

  /** The numbers another project copy had first: each flow here moves to the id the server says, and the owner is told. */
  private static applyAliased(opts: {
    root: string;
    key: string;
    store: EventStore;
    server: IServer;
    aliased: unknown;
    /** The numbers this call sent: the server moves no other flow. */
    sent: Set<number>;
  }): void {
    const { root, key, store, server } = opts;
    const said: string[] = [];

    for (const one of Array.isArray(opts.aliased) ? opts.aliased : []) {
      if (!RecordValue.isRecord(one)) {
        continue;
      }

      const { from, to } = one;

      if (
        typeof from !== 'string' ||
        typeof to !== 'string' ||
        !FlowAliases.isNumber({ id: from }) ||
        !opts.sent.has(FlowId.numberOf({ id: from })) ||
        !FlowAliases.isPair({ from, to, project: key })
      ) {
        continue;
      }

      const outcome = store.flowAlias({
        project: key,
        from,
        to,
        transports: ActiveTransports.read({ root }),
      });

      if (outcome !== AliasOutcomes.KNOWN) {
        said.push(
          outcome === AliasOutcomes.DONE
            ? `${from} is now ${to}`
            : `${from} stays: ${to} is already a flow here`,
        );
      }
    }

    if (said.length > 0) {
      FlowAllocator.note({
        root,
        key,
        store,
        text: `${server.name} had numbers of this project from another place: ${said.join(', ')}`,
      });
    }
  }

  /** The number for `temp`, as a flow id of this project; `undefined` with `server.reason` set when none came. */
  private static async ask(opts: {
    root: string;
    key: string;
    store: EventStore;
    server: IServer;
    temp: string;
    deadline: number;
  }): Promise<string | undefined> {
    const { key, server, temp } = opts;

    if (server.sender === undefined) {
      return undefined;
    }

    const answer = await FlowAllocator.call({
      server,
      path: AllocatorConstants.FLOW_PATH,
      body: { v: 1, project: key, key: temp },
      deadline: opts.deadline,
    });
    // 409: this key already has a number, and the body says which.
    const body = FlowAllocator.accepted({ ...opts, answer, statuses: [200, 409] });

    if (body === undefined) {
      return undefined;
    }

    const { id } = body;

    if (
      typeof id !== 'string' ||
      !id.startsWith(`${EventConstants.FLOW_PREFIX}-${key}-`) ||
      !FlowAliases.isNumber({ id })
    ) {
      server.reason = 'its answer holds no flow id of this project';

      return undefined;
    }

    return id;
  }

  /** The body of an answer with one of `statuses`; otherwise the reason is kept, and a refusal is noted once. */
  private static accepted(opts: {
    root: string;
    key: string;
    store: EventStore;
    server: IServer;
    answer: TAnswer;
    statuses: number[];
  }): Record<string, unknown> | undefined {
    const { server, answer, store } = opts;

    if ('error' in answer) {
      server.reason = answer.error;

      return undefined;
    }

    const { status, body } = answer;

    if (status === 401 || status === 403) {
      server.reason = `it refused the request (HTTP ${status}): check the token and its scope`;
      FlowAllocator.noteOnce({ ...opts, text: `${server.name}: ${server.reason}` });

      return undefined;
    }

    if (!opts.statuses.includes(status) || !RecordValue.isRecord(body)) {
      server.reason = `it answered HTTP ${status}`;

      return undefined;
    }

    store
      .database()
      .prepare('DELETE FROM meta WHERE key = ?')
      .run(EventStoreConstants.ALLOCATE_NOTED_KEY);

    return body;
  }

  private static async call(opts: {
    server: IServer;
    path: string;
    body: unknown;
    deadline: number;
  }): Promise<TAnswer> {
    const { server } = opts;
    const left = opts.deadline - Date.now();

    if (server.sender === undefined || left <= 0) {
      return { error: 'no time left to call it' };
    }

    const url = new URL(server.href);

    url.pathname = `${url.pathname.replace(/\/+$/, '')}${opts.path}`;

    return server.sender.call({
      url: url.href,
      body: opts.body,
      timeoutMs: Math.min(left, AllocatorConstants.BUDGET_MS),
    });
  }

  private static noteOnce(opts: {
    root: string;
    key: string;
    store: EventStore;
    text: string;
  }): void {
    const db = opts.store.database();

    if (FlowAllocator.meta({ db, key: EventStoreConstants.ALLOCATE_NOTED_KEY }) === opts.text) {
      return;
    }

    FlowAllocator.note(opts);
    FlowAllocator.setMeta({ db, key: EventStoreConstants.ALLOCATE_NOTED_KEY, value: opts.text });
  }

  private static note(opts: { root: string; key: string; store: EventStore; text: string }): void {
    opts.store.append({
      project: opts.key,
      events: [
        EventLog.build({
          type: EventTypes.NEEDS_OWNER,
          actor: EventStoreConstants.TRANSPORT_ACTOR,
          source: EventSources.SHIPPER,
          summary: opts.text,
        }),
      ],
      transports: ActiveTransports.read({ root: opts.root }),
    });
  }

  private static meta(opts: { db: Database; key: string }): string | undefined {
    return opts.db
      .query<{ value: string }, [string]>('SELECT value FROM meta WHERE key = ?')
      .get(opts.key)?.value;
  }

  private static setMeta(opts: { db: Database; key: string; value: string }): void {
    opts.db
      .prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      )
      .run(opts.key, opts.value);
  }
}
