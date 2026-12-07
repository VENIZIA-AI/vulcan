import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Fallback } from '../common/fallback.ts';
import { RecordValue } from '../common/record.ts';
import { EventConstants } from '../events/common/constants.ts';
import { TransportLimits, TransportTypes } from './constants.ts';
import type { TTransportType } from './types.ts';

const PROFILE = '.agents/local/profile.json';

/** A transport that ships on this machine: both parts say so, by name and by type. */
export interface IActiveTransport {
  name: string;
  type: TTransportType;
  /** What its cursor is bound to: the canonical form of the manifest, or the parent's path from the profile. */
  destination: string;
}

/** The transports a writer works with: every name of the config, the ones that are active here, and when they were read. */
export interface ITransportSet {
  /** Every name the config lists, active or not: a cursor row of any other name is an orphan. */
  names: string[];
  active: IActiveTransport[];
  /** When the manifest and the profile were read: a destination change by a newer reader is not undone by an older one. */
  loadedMs: number;
}

/**
 * Which transports ship on this machine, read as plain JSON from the manifest (`events.transports`: name, type, use and
 * destination, never a secret) and the profile (`board.events.transports`: `use`, `type` and a parent's `path`). A hook reads
 * it on every write and loads no package, so nothing here is a schema: the shape of a profile entry is checked in full
 * where the entry is joined with the config (`TransportResolver`), and by the shipper.
 */
export class ActiveTransports {
  static readonly NONE: Pick<ITransportSet, 'names' | 'active'> = { names: [], active: [] };

  /** Never throws: a file that is missing or not what sync writes means no transport. */
  static read(opts: { root: string; now?: number }): ITransportSet {
    const loadedMs = opts.now ?? Date.now();
    const tracked = ActiveTransports.trackedOf({ root: opts.root });

    if (tracked.length === 0) {
      return { ...ActiveTransports.NONE, loadedMs };
    }

    const local = ActiveTransports.localOf({ root: opts.root });
    const paths = new Set<string>();
    const active: IActiveTransport[] = [];

    for (const entry of tracked) {
      if (!entry.use || !Object.hasOwn(local, entry.name)) {
        continue;
      }

      const leaf = local[entry.name];

      if (!RecordValue.isRecord(leaf) || leaf['type'] !== entry.type || leaf['use'] !== true) {
        continue;
      }

      const path = leaf['path'];
      const destination =
        entry.type === TransportTypes.PARENT
          ? typeof path === 'string'
            ? path
            : ''
          : entry.destination;

      if (destination === '' || (entry.type === TransportTypes.PARENT && paths.has(destination))) {
        continue;
      }

      if (entry.type === TransportTypes.PARENT) {
        paths.add(destination);
      }

      active.push({ name: entry.name, type: entry.type, destination });
    }

    return { names: tracked.map((entry) => entry.name), active, loadedMs };
  }

  private static trackedOf(opts: {
    root: string;
  }): { name: string; type: TTransportType; use: boolean; destination: string }[] {
    const file = join(opts.root, EventConstants.MANIFEST_FILE);

    if (!existsSync(file)) {
      return [];
    }

    return Fallback.of({
      read: () => {
        const manifest: unknown = JSON.parse(readFileSync(file, 'utf8'));
        const events = RecordValue.isRecord(manifest) ? manifest['events'] : undefined;
        const list = RecordValue.isRecord(events) ? events['transports'] : undefined;
        const seen = new Set<string>();

        return (Array.isArray(list) ? list : []).flatMap((item: unknown) => {
          if (!RecordValue.isRecord(item)) {
            return [];
          }

          const { name, type, use, destination } = item;

          if (
            typeof name !== 'string' ||
            !TransportLimits.NAME.test(name) ||
            seen.has(name) ||
            !TransportTypes.isValid(type)
          ) {
            return [];
          }

          seen.add(name);

          return [
            {
              name,
              type,
              use: use === true,
              destination: typeof destination === 'string' ? destination : '',
            },
          ];
        });
      },
      orElse: [],
    });
  }

  private static localOf(opts: { root: string }): Record<string, unknown> {
    const file = join(opts.root, PROFILE);

    return Fallback.of({
      read: () => {
        const profile: unknown = JSON.parse(readFileSync(file, 'utf8'));
        const board = RecordValue.isRecord(profile) ? profile['board'] : undefined;
        const events = RecordValue.isRecord(board) ? board['events'] : undefined;
        const map = RecordValue.isRecord(events) ? events['transports'] : undefined;

        return RecordValue.isRecord(map) ? map : {};
      },
      orElse: {},
    });
  }
}
