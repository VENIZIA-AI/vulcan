import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import { EventConstants, EventTypes } from './common/index.ts';
import type { IEvent } from './common/index.ts';
import { FlowAliases } from './flow-aliases.ts';
import { EventStore } from './store.ts';

/** The number of a flow id of either format: `VULZ-ACME-15` or the older `F-15`. */
const NUMBER = /-(\d+)$/;

/** Flow ids: `VULZ-<key>-<number>`, the number given by VULCAN from a counter beside the log. */
export class FlowId {
  /** The id as the board shows it: an older `F-n` becomes `VULZ-<key>-n`; with no key it stays. */
  static canon(opts: { id: string; key?: string }): string {
    return opts.key !== undefined && EventConstants.FLOW_LEGACY.test(opts.id)
      ? `${EventConstants.FLOW_PREFIX}-${opts.key}-${opts.id.slice(2)}`
      : opts.id;
  }

  /** The number inside an id of either format, or 0. */
  static numberOf(opts: { id: string }): number {
    const number = Number(NUMBER.exec(opts.id)?.[1] ?? 0);

    return Number.isSafeInteger(number) ? number : 0;
  }

  /** The ids the lines carry, newest first, in the form the board shows them. */
  static recent(opts: { events: IEvent[]; key?: string; count: number }): string[] {
    const seen = new Set<string>();

    const newestFirst = [...opts.events].reverse();

    for (const event of newestFirst) {
      if (event.flowId !== undefined && event.type !== EventTypes.ALIAS) {
        seen.add(FlowId.canon({ id: event.flowId, key: opts.key }));
      }

      if (seen.size >= opts.count) {
        break;
      }
    }

    return [...seen];
  }

  /** The id the flow `id` has now: another one when it was given one, else `id` as typed. */
  static current(opts: { events: IEvent[]; id: string; key?: string }): string {
    return FlowAliases.of(opts).get(FlowId.canon(opts)) ?? opts.id;
  }

  /** Whether any line of the log carries the flow, under either name of it. */
  static exists(opts: { events: IEvent[]; id: string; key?: string }): boolean {
    const wanted = FlowAliases.resolve({
      events: opts.events,
      id: FlowId.canon({ id: opts.id, key: opts.key }),
    });

    return opts.events.some((event) => {
      return (
        event.type !== EventTypes.ALIAS &&
        event.flowId !== undefined &&
        FlowId.canon({ id: event.flowId, key: opts.key }) === wanted
      );
    });
  }

  /**
   * The next id for `key`, from the counter in `vulz.db`. The counter starts above the highest number an older vulcan left:
   * the highest claim `.flow-ids/<key>-<n>` (read every time, because a guard pinned to an older release still makes
   * claims and nothing else tells the counter) and, when the project has no counter yet, the highest flow number in the old
   * day files. The number is claimed with `wx` too, for that same guard; a claim that exists is skipped.
   */
  static next(opts: { root: string; key: string }): string {
    using store = EventStore.open({ root: opts.root });

    const claims = FlowId.claimsOf(opts);
    const claimed = FlowId.claimedMax({ claims, key: opts.key });
    const logged = store.hasCounter({ project: opts.key }) ? 0 : FlowId.loggedMax(opts);

    for (let seed = Math.max(claimed, logged); ;) {
      const id = store.flowNext({ project: opts.key, seed });

      try {
        closeSync(openSync(join(claims, `${opts.key}-${FlowId.numberOf({ id })}`), 'wx'));

        return id;
      } catch (error) {
        if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') {
          throw error;
        }

        seed = FlowId.numberOf({ id });
      }
    }
  }

  /**
   * Makes the counter of `key` in `vulz.db` from the numbers an older vulcan left, when the project has none yet, so the old day
   * files are not needed again. Returns whether it made one. `project sync` calls it; the first `next` would do the same.
   */
  static seed(opts: { root: string; key: string }): boolean {
    using store = EventStore.open({ root: opts.root });

    if (store.hasCounter({ project: opts.key })) {
      return false;
    }

    const claims = FlowId.claimsOf(opts);

    return store.seedCounter({
      project: opts.key,
      seed: Math.max(FlowId.claimedMax({ claims, key: opts.key }), FlowId.loggedMax(opts)),
    });
  }

  /**
   * The numbers claimed for `key` that are not in `known` and whose claim file is empty, as a number given out is. A claim
   * that names an id was made by an alias, which is its owner. A link that leads nowhere is no claim. Only the files of
   * unknown numbers are looked at: this runs after every batch.
   */
  static claimed(opts: { root: string; key: string; known?: ReadonlySet<number> }): number[] {
    const claims = FlowId.claimsOf(opts);

    return readdirSync(claims).flatMap((name) => {
      if (!name.startsWith(`${opts.key}-`)) {
        return [];
      }

      const number = FlowId.numberOf({ id: name });

      return opts.known?.has(number) !== true &&
        statSync(join(claims, name), { throwIfNoEntry: false })?.size === 0
        ? [number]
        : [];
    });
  }

  private static claimsOf(opts: { root: string }): string {
    const claims = join(opts.root, EventConstants.DEFAULT_DIRECTORY, EventConstants.FLOW_CLAIM_DIR);

    mkdirSync(claims, { recursive: true });

    return claims;
  }

  private static claimedMax(opts: { claims: string; key: string }): number {
    return Math.max(
      0,
      ...readdirSync(opts.claims)
        .filter((name) => {
          return name.startsWith(`${opts.key}-`);
        })
        .map((name) => {
          return FlowId.numberOf({ id: name });
        }),
    );
  }

  /** The highest `"flowId":"VULZ-<key>-<n>"` (or an older `F-<n>`) in the day files, found by a pattern and not by parsing. */
  private static loggedMax(opts: { root: string; key: string }): number {
    const dir = join(opts.root, EventConstants.DEFAULT_DIRECTORY);

    if (!existsSync(dir)) {
      return 0;
    }

    const pattern = new RegExp(
      `"flowId":"(?:${EventConstants.FLOW_PREFIX}-${opts.key}-|F-)(\\d+)"`,
      'g',
    );
    let highest = 0;

    const dayFiles = readdirSync(dir).filter((one) => {
      return EventConstants.DAY_FILE.test(one);
    });

    for (const name of dayFiles) {
      const patternMatches = readFileSync(join(dir, name), 'utf8').matchAll(pattern);

      for (const found of patternMatches) {
        const number = Number(found[1]);

        // A number past what an integer holds is no number a flow was given.
        highest = Number.isSafeInteger(number) ? Math.max(highest, number) : highest;
      }
    }

    return highest;
  }
}
