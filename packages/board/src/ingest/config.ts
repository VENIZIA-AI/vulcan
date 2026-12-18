import { lstatSync, readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, resolve } from 'node:path';
import { getError } from '@venizia/ignis-helpers/core';
import {
  DurationMultipliers,
  DurationUnits,
  SizeMultipliers,
  SizeUnits,
} from '@venizia/vulcan-okf';
import { EventConstants, RecordValue } from '@venizia/vulcan/board';
import { Fallback } from '@venizia/vulcan/board/shared';
import { IngestConstants } from './constants.ts';
import type { IIngestConfig, IIngestTcpConfig, IIngestUdpConfig } from './types.ts';

/**
 * The JSON file `--config` names. It is a server's own, not a project's config. A key it does not know is refused: a misspelt
 * limit would leave the default in force with nothing said.
 */
export class IngestConfig {
  static read(opts: { file: string }): IIngestConfig {
    const text = IngestConfig.textOf(opts);
    const root: unknown = Fallback.of({
      read: () => {
        return JSON.parse(text);
      },
      orElse: undefined,
    });

    if (!RecordValue.isRecord(root)) {
      throw getError({ message: `${opts.file} is not a JSON object` });
    }

    const top = IngestConfig.section({
      value: root,
      name: '',
      keys: ['data', 'http', 'tcp', 'udp', 'retention', 'quota'],
      renamed: { quotaBytes: '"quota": { "value": <size>, "unit": "megabyte" }' },
    });
    const http = IngestConfig.section({ value: top.http, name: 'http.', keys: ['port', 'base'] });
    const base = http.base ?? '/';

    if (typeof top.data !== 'string' || top.data === '') {
      throw getError({ message: 'data names the folder of the database' });
    }

    // Written as a request's path is read: a `.`, `..` or empty segment would match no request.
    if (
      typeof base !== 'string' ||
      !/^\/(?:[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*)?$/.test(base) ||
      base.split('/').some((segment) => {
        return segment === '.' || segment === '..';
      })
    ) {
      throw getError({
        message: 'http.base is a path such as / or /ingest, with no empty, . or .. segment',
      });
    }

    return {
      data: resolve(dirname(resolve(opts.file)), top.data),
      http: {
        port: IngestConfig.integer({
          value: http.port,
          name: 'http.port',
          min: 0,
          max: IngestConstants.MAX_PORT,
        }),
        base,
      },
      ...(top.tcp === undefined
        ? {}
        : { tcp: IngestConfig.tcp({ value: top.tcp, folder: dirname(resolve(opts.file)) }) }),
      ...(top.udp === undefined
        ? {}
        : { udp: IngestConfig.udp({ value: top.udp, folder: dirname(resolve(opts.file)) }) }),
      retention: IngestConfig.retention({ value: top.retention }),
      quotaBytes:
        top.quota === undefined
          ? IngestConstants.QUOTA_BYTES
          : IngestConfig.size({ value: top.quota, name: 'quota' }),
    };
  }

  private static tcp(opts: { value: unknown; folder: string }): IIngestTcpConfig {
    const given = IngestConfig.section({
      value: opts.value,
      name: 'tcp.',
      keys: ['host', 'port', 'certificate', 'key', 'clientCa', 'perSource'],
    });

    const text = (name: string): string => {
      const value = given[name];

      if (typeof value !== 'string' || value.trim() === '') {
        throw getError({ message: `tcp.${name} is a text` });
      }

      return value;
    };

    const file = (name: string): string => {
      return resolve(opts.folder, text(name));
    };

    return {
      host: text('host'),
      port: IngestConfig.integer({
        value: given.port,
        name: 'tcp.port',
        min: 0,
        max: IngestConstants.MAX_PORT,
      }),
      certificate: file('certificate'),
      key: file('key'),
      ...(given.clientCa === undefined ? {} : { clientCa: file('clientCa') }),
      perSource: IngestConfig.integer({
        value: given.perSource ?? IngestConstants.TCP_PER_SOURCE,
        name: 'tcp.perSource',
        min: 1,
        max: IngestConstants.TCP_CONNECTIONS,
      }),
    };
  }

  private static udp(opts: { value: unknown; folder: string }): IIngestUdpConfig {
    const given = IngestConfig.section({
      value: opts.value,
      name: 'udp.',
      keys: ['host', 'port', 'key'],
    });
    const { host, key } = given;

    if (typeof host !== 'string' || isIP(host) === 0) {
      throw getError({ message: 'udp.host is an IP address, such as 0.0.0.0 or ::' });
    }

    if (typeof key !== 'string' || key === '') {
      throw getError({ message: 'udp.key is a path: ingest key new makes the file' });
    }

    return {
      host,
      port: IngestConfig.integer({
        value: given.port,
        name: 'udp.port',
        min: 0,
        max: IngestConstants.MAX_PORT,
      }),
      key: resolve(opts.folder, key),
    };
  }

  /** The file says where the database is and what is removed from it, so no one else may be able to write it. */
  private static textOf(opts: { file: string }): string {
    const stat = lstatSync(opts.file);

    if (!stat.isFile() || stat.size > IngestConstants.MAX_CONFIG_BYTES) {
      throw getError({
        message: `${opts.file} is not a plain file of at most ${IngestConstants.MAX_CONFIG_BYTES} bytes`,
      });
    }

    if ((stat.mode & 0o022) !== 0) {
      throw getError({ message: `${opts.file} can be written by others: chmod 600 ${opts.file}` });
    }

    return readFileSync(opts.file, 'utf8');
  }

  /** Left out, a server removes by the default limits. */
  private static retention(opts: { value: unknown }): IIngestConfig['retention'] {
    const given = IngestConfig.section({
      value: opts.value ?? { use: true },
      name: 'retention.',
      keys: ['use', 'maxAge', 'maxSize'],
      renamed: {
        maxAgeDays: '"maxAge": { "value": <days>, "unit": "day" }',
        maxBytes: '"maxSize": { "value": <size>, "unit": "megabyte" }',
      },
    });

    if (typeof given.use !== 'boolean') {
      throw getError({ message: 'retention.use is true or false' });
    }

    if (!given.use) {
      const limit = Object.keys(given).find((key) => {
        return key !== 'use';
      });

      if (limit !== undefined) {
        throw getError({ message: `retention.${limit} has no meaning with retention.use false` });
      }

      return { use: false };
    }

    return {
      use: true,
      maxAgeDays:
        given.maxAge === undefined
          ? IngestConstants.RETENTION_DAYS
          : IngestConfig.duration({ value: given.maxAge, name: 'retention.maxAge' }) /
            EventConstants.DAY_MS,
      maxBytes:
        given.maxSize === undefined
          ? IngestConstants.RETENTION_BYTES
          : IngestConfig.size({ value: given.maxSize, name: 'retention.maxSize' }),
    };
  }

  /** A length of time written `{ value, unit }`, at least one day, in milliseconds. */
  private static duration(opts: { value: unknown; name: string }): number {
    const { value, unit } = IngestConfig.pairOf(opts);

    if (typeof unit !== 'string' || !DurationUnits.isValid(unit)) {
      throw getError({
        message: `${opts.name}.unit is one of ${DurationUnits.values().join(', ')}`,
      });
    }

    const milliseconds = DurationMultipliers.toMilliseconds({ value, unit });

    if (!Number.isSafeInteger(milliseconds) || milliseconds < EventConstants.DAY_MS) {
      throw getError({ message: `${opts.name} is at least one day` });
    }

    return milliseconds;
  }

  /** A size written `{ value, unit }`, at least one byte, in bytes. */
  private static size(opts: { value: unknown; name: string }): number {
    const { value, unit } = IngestConfig.pairOf(opts);

    if (typeof unit !== 'string' || !SizeUnits.isValid(unit)) {
      throw getError({ message: `${opts.name}.unit is one of ${SizeUnits.values().join(', ')}` });
    }

    const bytes = SizeMultipliers.toBytes({ value, unit });

    if (!Number.isSafeInteger(bytes) || bytes < 1) {
      throw getError({ message: `${opts.name} is a whole number of bytes, at least one` });
    }

    return bytes;
  }

  /** The `{ value, unit }` of a quantity: an object with exactly those two keys, the value a finite number. */
  private static pairOf(opts: { value: unknown; name: string }): { value: number; unit: unknown } {
    const given = IngestConfig.section({
      value: opts.value,
      name: `${opts.name}.`,
      keys: ['value', 'unit'],
    });
    const { value, unit } = given;

    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw getError({ message: `${opts.name}.value is a number, zero or more` });
    }

    return { value, unit };
  }

  private static section(opts: {
    value: unknown;
    name: string;
    keys: string[];
    renamed?: Record<string, string>;
  }): Record<string, unknown> {
    const { value, name, keys } = opts;

    if (!RecordValue.isRecord(value)) {
      throw getError({ message: `${name.slice(0, -1)} is an object with ${keys.join(', ')}` });
    }

    const unknown = Object.keys(value).find((key) => {
      return !keys.includes(key);
    });

    if (unknown !== undefined) {
      const renamed =
        opts.renamed !== undefined && Object.hasOwn(opts.renamed, unknown)
          ? opts.renamed[unknown]
          : undefined;

      throw getError({
        message:
          renamed === undefined
            ? `'${name}${unknown}' is not a key of an ingest config`
            : `'${name}${unknown}' is renamed: write ${renamed}`,
      });
    }

    return value;
  }

  private static integer(opts: {
    value: unknown;
    name: string;
    min: number;
    max?: number;
  }): number {
    const { value, name, min, max = Number.MAX_SAFE_INTEGER } = opts;

    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
      throw getError({ message: `${name} is a whole number from ${min} to ${max}` });
    }

    return value;
  }
}
