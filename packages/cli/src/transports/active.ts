import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Fallback } from '../common/fallback.ts';
import { RecordValue } from '../common/record.ts';
import { EventConstants } from '../events/common/constants.ts';
import { TransportLimits, TransportTypes } from './constants.ts';
import { TransportHosts } from './hosts.ts';
import { ServerKey } from './server-key.ts';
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
  /** `false` when the manifest holds a `transports` list this reader cannot use: then no name can be told gone, so retention keeps everything past any cursor. */
  isReadable: boolean;
}

interface ITrackedEntry {
  name: string;
  type: TTransportType;
  use: boolean;
  destination: string;
  host: string;
}

/**
 * Which transports ship on this machine, read as plain JSON from the manifest (`events.transports`: name, type, use and
 * destination, never a secret) and the profile (`board.events.transports`: `use`, `type` and a parent's `path`). A hook reads
 * it on every write and loads no package, so nothing here is a schema: the shape of a profile entry is checked in full
 * where the entry is joined with the config (`TransportResolver`), and by the shipper.
 */
export class ActiveTransports {
  static readonly NONE: Pick<ITransportSet, 'names' | 'active' | 'isReadable'> = {
    names: [],
    active: [],
    isReadable: true,
  };

  /** Never throws: a file that is missing or not what sync writes means no transport. */
  static read(opts: { root: string; now?: number }): ITransportSet {
    const loadedMs = opts.now ?? Date.now();
    const { list: tracked, isReadable } = ActiveTransports.trackedOf({ root: opts.root });

    if (tracked.length === 0) {
      return { ...ActiveTransports.NONE, isReadable, loadedMs };
    }

    const local = ActiveTransports.localOf({ root: opts.root });
    const paths = new Set<string>();
    const active: IActiveTransport[] = [];

    for (const entry of tracked) {
      if (!entry.use || !Object.hasOwn(local, entry.name)) {
        continue;
      }

      const leaf = local[entry.name];

      if (
        !RecordValue.isRecord(leaf) ||
        leaf['type'] !== entry.type ||
        leaf['use'] !== true ||
        !ActiveTransports.isLeafValid({ leaf, entry })
      ) {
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

    return {
      names: tracked.map((entry) => {
        return entry.name;
      }),
      active,
      loadedMs,
      isReadable,
    };
  }

  /** The entry of one name as the two files hold it, unchecked; `undefined` for a part that is not there. */
  static rawOf(opts: { root: string; name: string }): { tracked: unknown; local: unknown } {
    const local = ActiveTransports.localOf({ root: opts.root });
    const list = Fallback.of({
      read: (): unknown => {
        const manifest: unknown = JSON.parse(
          readFileSync(join(opts.root, EventConstants.MANIFEST_FILE), 'utf8'),
        );
        const events = RecordValue.isRecord(manifest) ? manifest['events'] : undefined;

        return RecordValue.isRecord(events) ? events['transports'] : undefined;
      },
      orElse: undefined,
    });

    return {
      tracked: Array.isArray(list)
        ? list.find((item) => {
            return RecordValue.isRecord(item) && item['name'] === opts.name;
          })
        : undefined,
      local: Object.hasOwn(local, opts.name) ? local[opts.name] : undefined,
    };
  }

  /** The listed entries; `isReadable` is false when the file exists but its `transports` is not a list of valid, distinct entries. */
  private static trackedOf(opts: { root: string }): { list: ITrackedEntry[]; isReadable: boolean } {
    const file = join(opts.root, EventConstants.MANIFEST_FILE);

    if (!existsSync(file)) {
      return { list: [], isReadable: true };
    }

    return Fallback.of({
      read: () => {
        const manifest: unknown = JSON.parse(readFileSync(file, 'utf8'));
        const events = RecordValue.isRecord(manifest) ? manifest['events'] : undefined;
        const found = RecordValue.isRecord(events) ? events['transports'] : undefined;

        if (found === undefined) {
          return { list: [], isReadable: true };
        }

        const seen = new Set<string>();
        const list: ITrackedEntry[] = [];
        let isReadable = Array.isArray(found);

        const trackedItems = Array.isArray(found) ? found : [];

        for (const item of trackedItems) {
          const entry = ActiveTransports.entryOf({ item });

          if (entry === undefined || seen.has(entry.name)) {
            isReadable = false;

            continue;
          }

          seen.add(entry.name);
          list.push(entry);
        }

        return { list, isReadable };
      },
      orElse: { list: [], isReadable: false },
    });
  }

  private static entryOf(opts: { item: unknown }): ITrackedEntry | undefined {
    const { item } = opts;

    if (!RecordValue.isRecord(item)) {
      return undefined;
    }

    const { name, type, use, destination, host } = item;
    // A key of the profile, or a secret, in a manifest entry was put there by hand: the entry is off. Any other key a newer
    // vulcan adds is ignored, since an entry that is off no longer holds back the deletion of what it has not sent.
    const isEdited = ['serverKey', 'token', 'secret', 'key'].some((one) => {
      return Object.hasOwn(item, one);
    });

    if (
      typeof name !== 'string' ||
      !TransportLimits.NAME.test(name) ||
      !TransportTypes.isValid(type)
    ) {
      return undefined;
    }

    return {
      name,
      type,
      use: use === true && !isEdited,
      destination: typeof destination === 'string' ? destination : '',
      host: typeof host === 'string' ? host : '',
    };
  }

  /** Whether the object has no key outside `allowed` and every key of `required`. */
  private static hasKeys(opts: {
    value: unknown;
    allowed: string[];
    required?: string[];
  }): boolean {
    const { value } = opts;

    return (
      RecordValue.isRecord(value) &&
      Object.keys(value).every((key) => {
        return opts.allowed.includes(key);
      }) &&
      (opts.required ?? []).every((key) => {
        return Object.hasOwn(value, key);
      })
    );
  }

  private static isString(opts: { value: unknown }): boolean {
    return typeof opts.value === 'string' && opts.value.length > 0;
  }

  private static isSecretRef(opts: { value: unknown }): boolean {
    const { value } = opts;

    return (
      (ActiveTransports.hasKeys({ value, allowed: ['env'], required: ['env'] }) ||
        ActiveTransports.hasKeys({ value, allowed: ['file'], required: ['file'] })) &&
      Object.values(RecordValue.isRecord(value) ? value : {}).every((one) => {
        return ActiveTransports.isString({ value: one });
      })
    );
  }

  private static isSendTo(opts: { value: unknown; host: string }): boolean {
    return (
      typeof opts.value === 'string' &&
      opts.value.length > 0 &&
      TransportHosts.bare({ host: opts.value }) === opts.host
    );
  }

  /**
   * The off-rules of the profile entry that the resolver applies with its schemas, by hand: the shape of the leaf (no key the
   * schema does not know), an absolute parent path, a secret reference with a `sendTo`, and a `sendTo` that is the host the
   * manifest entry points to. A test runs both over the same entries, so they cannot drift.
   */
  private static isLeafValid(opts: {
    leaf: Record<string, unknown>;
    entry: ITrackedEntry;
  }): boolean {
    const { leaf, entry } = opts;

    if (entry.type === TransportTypes.PARENT) {
      return (
        ActiveTransports.hasKeys({
          value: leaf,
          allowed: ['type', 'use', 'path'],
          required: ['path'],
        }) &&
        typeof leaf['path'] === 'string' &&
        /^\/|^[A-Za-z]:[\\/]/.test(leaf['path'])
      );
    }

    if (entry.type === TransportTypes.UDP) {
      return (
        ActiveTransports.hasKeys({
          value: leaf,
          allowed: ['type', 'use', 'token', 'sendTo', 'serverKey'],
          required: ['token', 'sendTo', 'serverKey'],
        }) &&
        ServerKey.isValid({ value: leaf['serverKey'] }) &&
        ActiveTransports.isSecretRef({ value: leaf['token'] }) &&
        ActiveTransports.isSendTo({ value: leaf['sendTo'], host: entry.host })
      );
    }

    return (
      ActiveTransports.hasKeys({ value: leaf, allowed: ['type', 'use', 'token', 'mtls'] }) &&
      ActiveTransports.isSwitch({ value: leaf['token'], host: entry.host, keys: ['secret'] }) &&
      ActiveTransports.isSwitch({
        value: leaf['mtls'],
        host: entry.host,
        keys: ['certificate', 'key'],
      })
    );
  }

  /** A `{ use: false }` or `{ use: true, <keys>, sendTo }` part of a stream entry; absent counts as off. */
  private static isSwitch(opts: { value: unknown; host: string; keys: string[] }): boolean {
    const { value } = opts;

    if (value === undefined) {
      return true;
    }

    if (!RecordValue.isRecord(value) || typeof value['use'] !== 'boolean') {
      return false;
    }

    if (!value['use']) {
      return ActiveTransports.hasKeys({ value, allowed: ['use'] });
    }

    const parts = opts.keys.map((key): boolean => {
      const part = value[key];

      return key === 'certificate'
        ? ActiveTransports.hasKeys({ value: part, allowed: ['file'], required: ['file'] }) &&
            ActiveTransports.isString({
              value: RecordValue.isRecord(part) ? part['file'] : undefined,
            })
        : ActiveTransports.isSecretRef({ value: part });
    });

    return (
      ActiveTransports.hasKeys({
        value,
        allowed: ['use', 'sendTo', ...opts.keys],
        required: ['use', 'sendTo', ...opts.keys],
      }) &&
      parts.every(Boolean) &&
      ActiveTransports.isSendTo({ value: value['sendTo'], host: opts.host })
    );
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
