import { lstatSync, readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, resolve } from 'node:path';
import { getError } from '@venizia/ignis-helpers/core';
import { RecordValue } from '@venizia/vulcan/board';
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
      keys: ['data', 'http', 'tcp', 'udp', 'retention', 'quotaBytes'],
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
      quotaBytes: IngestConfig.integer({
        value: top.quotaBytes ?? IngestConstants.QUOTA_BYTES,
        name: 'quotaBytes',
        min: 1,
      }),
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
      keys: ['use', 'maxAgeDays', 'maxBytes'],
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
      maxAgeDays: IngestConfig.integer({
        value: given.maxAgeDays ?? IngestConstants.RETENTION_DAYS,
        name: 'retention.maxAgeDays',
        min: 1,
      }),
      maxBytes: IngestConfig.integer({
        value: given.maxBytes ?? IngestConstants.RETENTION_BYTES,
        name: 'retention.maxBytes',
        min: 1,
      }),
    };
  }

  private static section(opts: {
    value: unknown;
    name: string;
    keys: string[];
  }): Record<string, unknown> {
    const { value, name, keys } = opts;

    if (!RecordValue.isRecord(value)) {
      throw getError({ message: `${name.slice(0, -1)} is an object with ${keys.join(', ')}` });
    }

    const unknown = Object.keys(value).find((key) => {
      return !keys.includes(key);
    });

    if (unknown !== undefined) {
      throw getError({ message: `'${name}${unknown}' is not a key of an ingest config` });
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
