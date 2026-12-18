import { randomBytes } from 'node:crypto';
import { RecordValue } from '../common/record.ts';
import {
  EventSources,
  EventStoreConstants,
  EventTypes,
  AliasOutcomes,
} from '../events/common/index.ts';
import { AliasStore } from '../events/alias-store.ts';
import { StoreOrigin } from '../events/store-origin.ts';
import { FlowId } from '../events/flow-id.ts';
import { EventLog } from '../events/log.ts';
import { EventStore } from '../events/store.ts';
import { ActiveTransports } from './active.ts';
import { AllocatorAnswers } from './allocator-answers.ts';
import type { IMovedNumber } from './allocator-answers.ts';
import { AllocatorConstants, TransportTypes, TransportLimits } from './constants.ts';
import { HTTPSender } from './http-sender.ts';
import type { IHTTPSenderOptions } from './http-sender.ts';
import { ShipOutbox } from './outbox.ts';
import { RegisterLease } from './register-lease.ts';
import type { IResolvedTransport } from './resolver.ts';
import { TransportSenders } from './senders.ts';

export interface IAllocateOptions {
  root: string;
  key: string;
  /** A test replaces the network. */
  fetcher?: IHTTPSenderOptions['fetcher'];
  /** The allocating entry, when the caller has resolved it already. */
  entry?: IResolvedTransport;
}

/** The allocating entry of this machine, ready to call; `sender` is absent when it must not be called. */
interface IServer {
  name: string;
  href: string;
  sender?: HTTPSender;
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

    if (given !== undefined && FlowAllocator.take({ store, key, server, id: given })) {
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
   * Registers the numbers given out here when the allocating server may not hold them all. Its shipper runs this before it reads
   * what to send: the server takes no line under a number it has moved, so the move is made here first.
   */
  static async enroll(opts: IAllocateOptions): Promise<void> {
    const { root, key } = opts;
    const entry = await FlowAllocator.allocating(opts);

    if (!entry?.tracked.use || entry.tracked.type !== TransportTypes.HTTP) {
      return;
    }

    using store = EventStore.open({ root });

    const href = new URL(entry.tracked.url).href;

    // The usual case, before every batch: no secret is read.
    if (
      store.metaRead({ key: EventStoreConstants.REGISTERED_KEY }) === `${href} ${key}` &&
      !FlowAllocator.hasUnseen({ ...opts, store })
    ) {
      return;
    }

    const server = await FlowAllocator.open({ ...opts, entry });

    if (server?.sender === undefined) {
      return;
    }

    const deadline = Date.now() + AllocatorConstants.PASS_MS;

    await FlowAllocator.ensureRegistered({ root, key, store, server, deadline });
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
    const held = store.metaRead({ key: EventStoreConstants.REGISTERED_KEY });

    // After most batches there is nothing to do, and then no config or secret is read.
    if (
      temps.length === 0 &&
      held?.endsWith(` ${key}`) &&
      !FlowAllocator.hasUnseen({ ...opts, store })
    ) {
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
        server: server.href,
        transports: ActiveTransports.read({ root }),
      });

      if (outcome === AliasOutcomes.TAKEN) {
        FlowAllocator.stick({ root, key, store, server, temp, to });
      }
    }
  }

  private static take(opts: {
    store: EventStore;
    key: string;
    server: IServer;
    id: string;
  }): boolean {
    const { store, key, server, id } = opts;

    return AliasStore.take({ db: store.database(), project: key, id, server: server.href });
  }

  /** The numbers claimed here that have no flow row: an older release gave them out. */
  private static unseen(opts: { root: string; key: string; store: EventStore }): number[] {
    const known = AliasStore.numbers({ db: opts.store.database(), project: opts.key });

    return FlowId.claimed({ root: opts.root, key: opts.key, known });
  }

  private static hasUnseen(opts: { root: string; key: string; store: EventStore }): boolean {
    return FlowAllocator.unseen(opts).length > 0;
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

    return entries.find((one) => {
      return one.isAllocator && one.isActive;
    });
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
    const built = TransportSenders.stream({
      root: opts.root,
      db,
      entry,
      origin: '',
      ...(opts.fetcher === undefined ? {} : { fetcher: opts.fetcher }),
    });

    if (built === undefined || !(built.sender instanceof HTTPSender)) {
      return { ...server, reason: 'its token, certificate or CA file cannot be read' };
    }

    if (ShipOutbox.cursor({ db, name: entry.name })?.halted === built.fingerprint) {
      return { ...server, reason: 'it is halted' };
    }

    return { ...server, sender: built.sender };
  }

  /** Registers when this server may not hold every number given out here; one register of a database runs at a time. */
  private static async ensureRegistered(
    opts: Omit<Parameters<typeof FlowAllocator.register>[0], 'lease'>,
  ): Promise<boolean> {
    if (FlowAllocator.isRegistered(opts)) {
      return true;
    }

    const lease = RegisterLease.take(opts);

    if (lease === undefined) {
      opts.server.reason = 'another register of this project is running';

      return false;
    }

    try {
      // The holder before this one may have finished just now.
      if (FlowAllocator.isRegistered(opts)) {
        return true;
      }

      const isTaken = await FlowAllocator.register({ ...opts, lease });

      return isTaken;
    } finally {
      RegisterLease.release({ store: opts.store, lease });
    }
  }

  private static isRegistered(opts: {
    root: string;
    key: string;
    store: EventStore;
    server: IServer;
  }): boolean {
    const held = opts.store.metaRead({ key: EventStoreConstants.REGISTERED_KEY });

    return held === `${opts.server.href} ${opts.key}` && !FlowAllocator.hasUnseen(opts);
  }

  /**
   * Sends the numbers this server may not hold. It counts as registered only when the server took or moved every one of them and
   * no number was given out here meanwhile; what it did take is not sent again.
   */
  private static async register(opts: {
    root: string;
    key: string;
    store: EventStore;
    server: IServer;
    deadline: number;
    lease: string;
  }): Promise<boolean> {
    const { root, key, store, server } = opts;

    if (server.sender === undefined) {
      return false;
    }

    const db = store.database();
    const mark = randomBytes(8).toString('hex');
    const markKey = EventStoreConstants.REGISTER_MARK_KEY;

    store.metaWrite({ key: markKey, value: mark });

    const numbers = AliasStore.toRegister({
      db,
      project: key,
      server: server.href,
      claimed: FlowAllocator.unseen({ root, key, store }),
    });
    const answer = await FlowAllocator.call({
      server,
      path: AllocatorConstants.REGISTER_PATH,
      body: { v: 1, project: key, origin: StoreOrigin.of({ db }), numbers },
      deadline: opts.deadline,
    });
    const body = FlowAllocator.accepted({ root, key, store, server, answer, statuses: [200] });

    if (body === undefined) {
      return false;
    }

    // A process stopped past its lease writes nothing: another register has the numbers now.
    if (store.metaRead({ key: EventStoreConstants.REGISTERING_KEY }) !== opts.lease) {
      server.reason = 'another register of this project took over';

      return false;
    }

    const said = AllocatorAnswers.register({ body, key, sent: numbers });

    if (said === undefined) {
      server.reason = 'its answer is no register answer';

      return false;
    }

    const moved = FlowAllocator.applyAliased({ root, key, store, server, aliased: said.aliased });
    const held = new Set([...said.taken, ...moved]);

    AliasStore.registered({ db, project: key, server: server.href, numbers: [...held] });

    if (
      numbers.some((number) => {
        return !held.has(number);
      })
    ) {
      server.reason = 'it did not take every number given out here';

      return false;
    }

    return db
      .transaction(() => {
        if (store.metaRead({ key: markKey }) !== mark) {
          server.reason = 'a number was given out here while it registered';

          return false;
        }

        store.metaWrite({
          key: EventStoreConstants.REGISTERED_KEY,
          value: `${server.href} ${key}`,
        });
        store.metaWrite({ key: markKey, value: undefined });

        return true;
      })
      .immediate();
  }

  /**
   * The numbers another project copy had first: each flow here moves to the id the server says, and the owner is told. Returns the
   * numbers that did move; one whose new id is already a flow here stays and is sent again.
   */
  private static applyAliased(opts: {
    root: string;
    key: string;
    store: EventStore;
    server: IServer;
    aliased: IMovedNumber[];
  }): number[] {
    const { root, key, store, server } = opts;
    const said: string[] = [];
    const moved: number[] = [];

    for (const { number, from, to } of opts.aliased) {
      const outcome = store.flowAlias({
        project: key,
        from,
        to,
        server: server.href,
        transports: ActiveTransports.read({ root }),
      });

      if (outcome !== AliasOutcomes.TAKEN) {
        moved.push(number);
      }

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

    return moved;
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
      body: {
        v: 1,
        project: key,
        origin: StoreOrigin.of({ db: opts.store.database() }),
        key: temp,
      },
      deadline: opts.deadline,
    });
    // 409: this key already has a number, and the body says which.
    const body = FlowAllocator.accepted({ ...opts, answer, statuses: [200, 409] });

    if (body === undefined) {
      return undefined;
    }

    const id = AllocatorAnswers.flow({ body, key });

    if (id === undefined) {
      server.reason = 'its answer holds no flow id of this project';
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

    store.metaWrite({ key: EventStoreConstants.ALLOCATE_NOTED_KEY, value: undefined });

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
      ...(opts.path === AllocatorConstants.REGISTER_PATH
        ? { maxAnswerBytes: TransportLimits.MAX_REGISTER_ANSWER_BYTES }
        : {}),
    });
  }

  private static noteOnce(opts: {
    root: string;
    key: string;
    store: EventStore;
    text: string;
  }): void {
    if (opts.store.metaRead({ key: EventStoreConstants.ALLOCATE_NOTED_KEY }) === opts.text) {
      return;
    }

    FlowAllocator.note(opts);
    opts.store.metaWrite({ key: EventStoreConstants.ALLOCATE_NOTED_KEY, value: opts.text });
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
}
