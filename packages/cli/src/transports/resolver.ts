import { TransportLevels, TransportLimits, TransportTypes } from './constants.ts';
import { TransportLocalSchemas } from './local.ts';
import type { TLocalEntry } from './local.ts';
import { TransportCursor } from '../config/sections/events/transports.ts';
import { TransportHosts } from './hosts.ts';
import type { TTrackedEntry } from '../config/sections/events/transports.ts';
import { RecordValue } from '../common/record.ts';
import type { ITransportProblem, TTransportType } from './types.ts';

/** One transport as the tracked config and this machine's profile say it together. */
export interface IResolvedTransport {
  name: string;
  type: TTransportType;
  /** Both parts agree by name and type, both have `use: true`, and nothing below made it inactive. */
  isActive: boolean;
  tracked: TTrackedEntry;
  local: TLocalEntry | undefined;
  /** What a cursor is bound to; empty while the entry is inactive. */
  destination: string;
  /** The active http entry with `allocate: { use: true }`: the one that hands out flow numbers. */
  isAllocator: boolean;
}

export interface ITransportResolution {
  entries: IResolvedTransport[];
  problems: ITransportProblem[];
}

/** Joins the tracked list with the profile's map by name and type. Pure: it reads no file and opens no database. */
export class TransportResolver {
  /** The hosts the secrets of a profile entry are pinned to (`sendTo`): the token, the client certificate, or the udp token. */
  private static pinnedTo(opts: { local: TLocalEntry }): string[] {
    const { local } = opts;

    if (!local.use || local.type === TransportTypes.PARENT) {
      return [];
    }

    // Only a stream (http, tcp) has `mtls`; udp has one `sendTo` beside its token.
    if ('mtls' in local && 'token' in local && 'use' in local.token) {
      return [
        ...(local.token.use ? [local.token.sendTo] : []),
        ...(local.mtls.use ? [local.mtls.sendTo] : []),
      ];
    }

    return 'sendTo' in local ? [local.sendTo] : [];
  }

  /**
   * `local` is `board.events.transports` of the profile as the file holds it, or `undefined`. A name is only ever looked up with
   * `Object.hasOwn`, because `constructor` and `toString` match the name rule. One bad leaf makes that name inactive and leaves the
   * others alone.
   */
  static resolve(opts: { tracked: TTrackedEntry[]; local: unknown }): ITransportResolution {
    const map = RecordValue.isRecord(opts.local) ? opts.local : {};
    const problems: ITransportProblem[] = [];
    const parents = new Map<string, string>();
    const entries = opts.tracked.map((tracked): IResolvedTransport => {
      const inactive = (local?: TLocalEntry): IResolvedTransport => {
        return {
          name: tracked.name,
          type: tracked.type,
          isActive: false,
          tracked,
          local,
          destination: '',
          isAllocator: false,
        };
      };

      if (!tracked.use) {
        return inactive();
      }

      if (!Object.hasOwn(map, tracked.name)) {
        problems.push({
          level: TransportLevels.NOTE,
          name: tracked.name,
          message: `no entry in the profile, so it is off on this machine (a fresh clone and every CI run, by design)`,
        });

        return inactive();
      }

      const leaf = map[tracked.name];
      const type = RecordValue.isRecord(leaf) ? leaf['type'] : undefined;

      if (type !== tracked.type) {
        problems.push({
          level: TransportLevels.ERROR,
          name: tracked.name,
          message: `the profile entry's type is not ${tracked.type}${typeof type === 'string' && TransportTypes.isValid(type) ? ` but ${type}` : ' (and not one of parent, http, tcp, udp)'}: it is off, so nothing is sent to a destination of another kind`,
        });

        return inactive();
      }

      const parsed = TransportLocalSchemas.of({ type: tracked.type }).safeParse(leaf);

      if (!parsed.success) {
        const issue = parsed.error.issues[0];

        problems.push({
          level: TransportLevels.ERROR,
          name: tracked.name,
          message: `the profile entry is not valid (${[...(issue?.path ?? [])].join('.') || 'entry'}: ${issue?.message ?? 'not valid'}): it is off`,
        });

        return inactive();
      }

      const local = parsed.data;

      if (!local.use) {
        return inactive(local);
      }

      const host = TransportHosts.of({ entry: tracked });
      const wrong = TransportResolver.pinnedTo({ local }).find((pinned) => {
        return TransportHosts.bare({ host: pinned }) !== host;
      });

      // A secret goes only to the host it is pinned to: a tracked change of the address cannot redirect it.
      if (wrong !== undefined) {
        problems.push({
          level: TransportLevels.ERROR,
          name: tracked.name,
          message: `a secret is pinned to "${wrong}" but the entry points to "${host}": it is off until the profile says "${host}"`,
        });

        return inactive(local);
      }

      const path = local.type === TransportTypes.PARENT && local.use ? local.path : undefined;
      const destination = path ?? TransportCursor.of({ entry: tracked });

      if (path !== undefined) {
        const first = parents.get(path);

        if (first !== undefined) {
          problems.push({
            level: TransportLevels.ERROR,
            name: tracked.name,
            message: `ships to the same path as "${first}"; it is off, because every event would be sent twice`,
          });

          return inactive(local);
        }

        parents.set(path, tracked.name);
      }

      return {
        name: tracked.name,
        type: tracked.type,
        isActive: true,
        tracked,
        local,
        destination,
        isAllocator: tracked.type === TransportTypes.HTTP && tracked.use && tracked.allocate.use,
      };
    });

    const names = new Set(
      opts.tracked.map((one) => {
        return one.name;
      }),
    );

    const mapKeys = Object.keys(map);

    for (const name of mapKeys) {
      if (!names.has(name)) {
        problems.push({
          level: TransportLevels.WARNING,
          name,
          message:
            'the profile has an entry with no tracked entry of that name (a typo, or an entry removed from the config)',
        });
      }
    }

    if (Object.keys(map).length > TransportLimits.MAX_ENTRIES) {
      problems.push({
        level: TransportLevels.ERROR,
        name: '',
        message: `the profile has more than ${TransportLimits.MAX_ENTRIES} transport entries`,
      });
    }

    return { entries, problems };
  }
}
