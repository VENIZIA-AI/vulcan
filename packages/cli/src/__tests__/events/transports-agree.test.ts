import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RecordValue } from '../../common/record.ts';
import { VulcanConfigSchema } from '../../config/index.ts';
import { EventStore } from '../../events/store.ts';
import { ProjectManifest } from '../../manifest/index.ts';
import { ActiveTransports } from '../../transports/active.ts';
import { HaltFingerprint } from '../../transports/fingerprint.ts';
import { TransportResolver } from '../../transports/resolver.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const KEY32 = Buffer.alloc(32, 1).toString('base64');

const put = (root: string, file: string, value: unknown): void => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
};

describe('the plain reader and the resolver agree on every off-rule', () => {
  const cases: {
    title: string;
    tracked: unknown[];
    local: Record<string, unknown>;
    on: boolean;
  }[] = [
    {
      title: 'an http entry with no secret',
      tracked: [{ name: 'a', type: 'http', use: true, url: 'https://a.example.com/in' }],
      local: { a: { type: 'http', use: true } },
      on: true,
    },
    {
      title: 'a token pinned to the host, IPv6 brackets or not',
      tracked: [{ name: 'a', type: 'http', use: true, url: 'https://[::1]/in' }],
      local: {
        a: { type: 'http', use: true, token: { use: true, secret: { env: 'T' }, sendTo: '[::1]' } },
      },
      on: true,
    },
    {
      title: 'a token pinned to another host',
      tracked: [{ name: 'a', type: 'http', use: true, url: 'https://a.example.com/in' }],
      local: {
        a: {
          type: 'http',
          use: true,
          token: { use: true, secret: { env: 'T' }, sendTo: 'b.example.com' },
        },
      },
      on: false,
    },
    {
      title: 'a token that is on with no secret',
      tracked: [{ name: 'a', type: 'http', use: true, url: 'https://a.example.com/in' }],
      local: { a: { type: 'http', use: true, token: { use: true, sendTo: 'a.example.com' } } },
      on: false,
    },
    {
      title: 'a leaf with a key the schema does not know',
      tracked: [{ name: 'a', type: 'http', use: true, url: 'https://a.example.com/in' }],
      local: { a: { type: 'http', use: true, extra: 1 } },
      on: false,
    },
    {
      title: 'a client certificate with its key and host',
      tracked: [{ name: 'a', type: 'tcp', use: true, host: 'a.example.com', port: 9 }],
      local: {
        a: {
          type: 'tcp',
          use: true,
          mtls: {
            use: true,
            certificate: { file: 'c.crt' },
            key: { file: 'c.key' },
            sendTo: 'a.example.com',
          },
        },
      },
      on: true,
    },
    {
      title: 'a client certificate with no key',
      tracked: [{ name: 'a', type: 'tcp', use: true, host: 'a.example.com', port: 9 }],
      local: {
        a: {
          type: 'tcp',
          use: true,
          mtls: { use: true, certificate: { file: 'c.crt' }, sendTo: 'a.example.com' },
        },
      },
      on: false,
    },
    {
      title: 'a parent with an absolute path',
      tracked: [{ name: 'a', type: 'parent', use: true }],
      local: { a: { type: 'parent', use: true, path: '/p/.agents/local/vulz.db' } },
      on: true,
    },
    {
      title: 'a parent with a relative path',
      tracked: [{ name: 'a', type: 'parent', use: true }],
      local: { a: { type: 'parent', use: true, path: 'p/vulz.db' } },
      on: false,
    },
    {
      title: 'a udp entry with its token and host',
      tracked: [
        {
          name: 'a',
          type: 'udp',
          use: true,
          host: 'a.example.com',
          port: 9,
          family: 'ip4',
        },
      ],
      local: {
        a: {
          type: 'udp',
          use: true,
          token: { env: 'T' },
          sendTo: 'a.example.com',
          serverKey: KEY32,
        },
      },
      on: true,
    },
    {
      title: 'a udp entry with no token',
      tracked: [
        {
          name: 'a',
          type: 'udp',
          use: true,
          host: 'a.example.com',
          port: 9,
          family: 'ip4',
        },
      ],
      local: { a: { type: 'udp', use: true, sendTo: 'a.example.com', serverKey: KEY32 } },
      on: false,
    },
    ...[
      ['with no server key', undefined],
      [
        'whose server key is the identity point',
        Buffer.from(`01${'00'.repeat(31)}`, 'hex').toString('base64'),
      ],
      ['whose server key is all zero', Buffer.alloc(32).toString('base64')],
      ['whose server key is short', 'AAAA'],
    ].map(([title, serverKey]) => {
      return {
        title: `a udp entry ${title}`,
        tracked: [
          { name: 'a', type: 'udp', use: true, host: 'a.example.com', port: 9, family: 'ip4' },
        ],
        local: {
          a: {
            type: 'udp',
            use: true,
            token: { env: 'T' },
            sendTo: 'a.example.com',
            ...(serverKey === undefined ? {} : { serverKey }),
          },
        },
        on: false,
      };
    }),
  ];

  test.each(cases)('$title', (one) => {
    const config = VulcanConfigSchema.parse({ events: { transports: one.tracked } });
    const root = createProject({ files: {} });

    put(root, '.agents/local/vulcan.manifest.json', ProjectManifest.render({ root, config }));
    put(root, '.agents/local/profile.json', { board: { events: { transports: one.local } } });

    const resolver = TransportResolver.resolve({
      tracked: config.events.transports,
      local: one.local,
    });

    expect(
      resolver.entries.some((entry) => {
        return entry.isActive;
      }),
    ).toBe(one.on);
    expect(ActiveTransports.read({ root }).active.length > 0).toBe(one.on);
  });
});

describe('a manifest entry that carries a key of the profile', () => {
  test.each([
    ['as sync writes it', {}, 1],
    ['with a serverKey written into it by hand', { serverKey: KEY32 }, 0],
    ['with a token written into it', { token: { env: 'T' } }, 0],
    ['with a secret written into it', { secret: 'x' }, 0],
    ['with a key written into it', { key: 'x' }, 0],
    ['with a key of a newer vulcan', { compression: 'zstd' }, 1],
  ])('%s', (_, added, active) => {
    const config = VulcanConfigSchema.parse({
      events: {
        transports: [
          { name: 'u', type: 'udp', use: true, host: 'u.example.com', port: 9, family: 'ip4' },
        ],
      },
    });
    const root = createProject({ files: {} });
    const manifest: unknown = JSON.parse(ProjectManifest.render({ root, config }));
    const events = RecordValue.isRecord(manifest) ? manifest['events'] : undefined;
    const list = RecordValue.isRecord(events) ? events['transports'] : undefined;
    const leaf = { type: 'udp', use: true, token: { env: 'T' }, sendTo: 'u.example.com' };

    const transportEntries = Array.isArray(list) ? list : [];

    for (const one of transportEntries) {
      Object.assign(one, added);
    }

    put(root, '.agents/local/vulcan.manifest.json', manifest);
    put(root, '.agents/local/profile.json', {
      board: { events: { transports: { u: { ...leaf, serverKey: KEY32 } } } },
    });

    expect(ActiveTransports.read({ root }).active).toHaveLength(active);
  });
});

describe('a halt of a udp entry', () => {
  test('ends when the serverKey of the profile changes', () => {
    const config = VulcanConfigSchema.parse({
      events: {
        transports: [
          { name: 'u', type: 'udp', use: true, host: 'u.example.com', port: 9, family: 'ip4' },
        ],
      },
    });
    const root = createProject({ files: {} });

    const profile = (serverKey: string): void => {
      const leaf = {
        type: 'udp',
        use: true,
        token: { env: 'T' },
        sendTo: 'u.example.com',
        serverKey,
      };

      put(root, '.agents/local/profile.json', { board: { events: { transports: { u: leaf } } } });
    };

    put(root, '.agents/local/vulcan.manifest.json', ProjectManifest.render({ root, config }));
    EventStore.open({ root })[Symbol.dispose]();

    using db = new Database(EventStore.fileOf({ root }));

    const of = (): string => {
      return HaltFingerprint.of({ root, db, name: 'u' });
    };

    profile(KEY32);

    const before = of();

    expect(of()).toBe(before);
    profile(Buffer.alloc(32, 2).toString('base64'));
    expect(of()).not.toBe(before);
  });
});
