import { describe, expect, test } from 'bun:test';
import { VulcanConfigSchema } from '../../config/index.ts';
import { TransportCursor, TransportDestination } from '../../config/sections/events/transports.ts';

const KEY = Buffer.alloc(32, 7).toString('base64');

const PIN = 'a'.repeat(64);

const EXAMPLE = [
  { name: 'team-db', type: 'parent', use: true },
  { name: 'org-db', type: 'parent', use: true },
  {
    name: 'central',
    type: 'http',
    use: true,
    allocate: { use: true },
    url: 'https://board.example.com/ingest',
    tls: { pins: [PIN] },
    batch: { events: 200, bytes: 262144 },
    timeout: { value: 10, unit: 'second' },
  },
  {
    name: 'audit',
    type: 'http',
    use: true,
    url: 'https://audit.example.com/v1/events',
    tls: { ca: { file: '.configs/audit-ca.pem' } },
  },
  { name: 'metrics-tcp', type: 'tcp', use: true, host: 'ingest.example.com', port: 9443, tls: {} },
  {
    name: 'edge-udp-1',
    type: 'udp',
    use: true,
    host: 'edge1.example.com',
    port: 9500,
    family: 'ip4',
  },
  { name: 'edge-udp-2', type: 'udp', use: false },
];

const parse = (transports: unknown) => {
  return VulcanConfigSchema.safeParse({ events: { transports } });
};

const messages = (transports: unknown): string => {
  return (
    parse(transports).error?.issues.map((issue) => {
      return issue.message;
    }) ?? []
  ).join(' | ');
};

describe('events.transports', () => {
  test('the example parses, with the defaults filled in', () => {
    const result = parse(EXAMPLE);

    expect(result.success).toBe(true);

    const list = result.data?.events.transports ?? [];

    expect(list).toHaveLength(7);
    expect(
      list.find((one) => {
        return one.name === 'audit';
      }),
    ).toMatchObject({
      allocate: { use: false },
      batch: { events: 200, bytes: 262144 },
      timeout: { value: 10, unit: 'second' },
    });
    expect(
      list.find((one) => {
        return one.name === 'edge-udp-1';
      }),
    ).toMatchObject({
      rotate: { interval: { value: 10, unit: 'minute' }, packets: 100000 },
      window: 32,
    });
  });

  test('the list defaults to empty', () => {
    expect(VulcanConfigSchema.parse({}).events.transports).toEqual([]);
  });

  test('a name is a-z, digits and dash, up to 24, unique, and not wake or all', () => {
    const one = (name: string) => {
      return [{ name, type: 'parent', use: true }];
    };

    expect(parse(one('Team')).success).toBe(false);
    expect(parse(one('1team')).success).toBe(false);
    expect(parse(one('a'.repeat(25))).success).toBe(false);
    expect(parse(one('wake')).success).toBe(false);
    expect(parse(one('all')).success).toBe(false);
    expect(parse(one('constructor')).success).toBe(true);
    expect(messages([...one('a'), ...one('a')])).toContain('used twice');
  });

  test('a leftover field on a use:false entry, or a parent path in the tracked file, is refused', () => {
    expect(
      parse([{ name: 'a', type: 'http', use: false, url: 'https://x.example.com' }]).success,
    ).toBe(false);
    expect(parse([{ name: 'a', type: 'parent', use: true, path: '/x' }]).success).toBe(false);
  });

  test('at most one http entry allocates, and no other type has the field', () => {
    const http = (name: string, url: string) => {
      return {
        name,
        type: 'http',
        use: true,
        url,
        allocate: { use: true },
      };
    };

    expect(
      messages([http('a', 'https://a.example.com/x'), http('b', 'https://b.example.com/x')]),
    ).toContain('already allocates');
    expect(
      parse([
        {
          name: 'a',
          type: 'tcp',
          use: true,
          host: 'h.example.com',
          port: 1,
          allocate: { use: true },
        },
      ]).success,
    ).toBe(false);
    expect(parse([http('a', 'https://a.example.com/x')]).success).toBe(true);
  });

  test('a duplicate destination within a type is an error; the same host in two types is not', () => {
    const http = (name: string, url: string) => {
      return { name, type: 'http', use: true, url };
    };

    expect(
      messages([http('a', 'https://a.example.com/x'), http('b', 'https://A.example.com/x/')]),
    ).toContain('same destination as "a"');
    expect(
      parse([http('a', 'https://a.example.com/x'), http('b', 'https://a.example.com/y')]).success,
    ).toBe(true);

    const tcp = (name: string) => {
      return {
        name,
        type: 'tcp',
        use: true,
        host: 'h.example.com',
        port: 9,
      };
    };

    expect(parse([tcp('a'), tcp('b')]).success).toBe(false);
    expect(
      parse([
        tcp('a'),
        {
          name: 'u',
          type: 'udp',
          use: true,
          host: 'h.example.com',
          port: 9,
          family: 'ip4',
        },
      ]).success,
    ).toBe(true);
  });

  test('a ninth entry is refused', () => {
    const nine = Array.from({ length: 9 }, (_, index) => {
      return {
        name: `p${index}`,
        type: 'parent',
        use: false,
      };
    });

    expect(parse(nine).success).toBe(false);
    expect(parse(nine.slice(0, 8)).success).toBe(true);
  });

  test('a url is https with no credentials; a pin is 64 lowercase hex', () => {
    const http = (url: string, tls?: unknown) => {
      return [{ name: 'a', type: 'http', use: true, url, tls }];
    };

    expect(parse(http('http://a.example.com/x')).success).toBe(false);
    expect(parse(http('https://u:p@a.example.com/x')).success).toBe(false);
    expect(parse(http('https://a.example.com/x', { pins: ['ABC'] })).success).toBe(false);
    expect(parse(http('https://a.example.com/x', { ca: { file: '../ca.pem' } })).success).toBe(
      false,
    );
  });

  test('a serverKey in the tracked file is refused, naming where it goes', () => {
    const entry = {
      name: 'u',
      type: 'udp',
      use: true,
      host: 'h.example.com',
      port: 9,
      family: 'ip4',
    };

    expect(parse([entry]).success).toBe(true);
    expect(parse([{ ...entry, serverKey: KEY }]).success).toBe(false);
    expect(messages([{ ...entry, serverKey: KEY }])).toContain('.agents/local/profile.json');

    const off = { name: 'u', type: 'udp', use: false, serverKey: KEY };

    expect(messages([off])).toContain('.agents/local/profile.json');
    expect(messages([{ ...entry, serverKey: KEY, foo: 1 }])).toContain('also unknown: foo');
    expect(messages([{ ...entry, rotate: { serverKey: KEY } }])).toContain(
      '.agents/local/profile.json',
    );

    const tcp = { name: 't', type: 'tcp', use: true, host: 'h.example.com', port: 9 };

    expect(parse([{ ...tcp, serverKey: KEY }]).success).toBe(false);
    expect(messages([{ ...tcp, serverKey: KEY }])).not.toContain('profile.json');

    const wrongKeyConfigs = [
      { ServerKey: KEY },
      { serverPublicKey: KEY },
      Object.fromEntries([['server_key', KEY]]),
    ];

    for (const other of wrongKeyConfigs) {
      expect(parse([{ ...entry, ...other }]).success).toBe(false);
    }
  });

  test('a host is a name or an address, never a URL', () => {
    const tcp = (host: string) => {
      return [{ name: 'a', type: 'tcp', use: true, host, port: 9 }];
    };

    expect(parse(tcp('tcp://h.example.com')).success).toBe(false);
    expect(parse(tcp('h.example.com:9')).success).toBe(false);
    expect(parse(tcp('::1')).success).toBe(true);
    expect(parse(tcp('10.0.0.1')).success).toBe(true);
  });

  test('a host name has labels of letters, digits and single dots, and is not all numbers', () => {
    const tcp = (host: string) => {
      return [{ name: 'a', type: 'tcp', use: true, host, port: 9 }];
    };

    expect(parse(tcp('999.1.1.1')).success).toBe(false);
    expect(parse(tcp('a..b')).success).toBe(false);
    expect(parse(tcp('-a.example.com')).success).toBe(false);
    expect(parse(tcp('a-b.example.com')).success).toBe(true);
  });

  test('an IP literal of udp must be of the family the entry names', () => {
    const udp = (host: string, family: string) => {
      return [{ name: 'u', type: 'udp', use: true, host, port: 9, family }];
    };

    expect(parse(udp('::1', 'ip4')).success).toBe(false);
    expect(parse(udp('10.0.0.1', 'ip6')).success).toBe(false);
    expect(parse(udp('::1', 'ip6')).success).toBe(true);
    expect(parse(udp('h.example.com', 'ip6')).success).toBe(true);
  });

  test('a secret key in the tracked file is refused', () => {
    expect(
      parse([{ name: 'a', type: 'http', use: true, url: 'https://a.example.com/x', token: 't' }])
        .success,
    ).toBe(false);
  });

  test('the cursor destination keeps the query and brackets only an IPv6 literal; the duplicate key drops the query', () => {
    const entries = (list: unknown[]) => {
      return VulcanConfigSchema.parse({ events: { transports: list } }).events.transports;
    };

    const [http, tcp, six] = entries([
      { name: 'h', type: 'http', use: true, url: 'https://a.example.com/x/?tenant=a' },
      { name: 't', type: 'tcp', use: true, host: 'Ingest.Example.com', port: 9 },
      { name: 's', type: 'tcp', use: true, host: '::1', port: 9 },
    ]);

    expect(TransportCursor.of({ entry: http! })).toBe('https://a.example.com/x/?tenant=a');
    expect(TransportCursor.of({ entry: tcp! })).toBe('tcp:ingest.example.com:9');
    expect(TransportCursor.of({ entry: six! })).toBe('tcp:[::1]:9');
    expect(TransportDestination.duplicateKeyOf({ entry: http! })).toBe('https://a.example.com/x');
  });
});

test('rotate.packets has a maximum, far below the counter of a key', () => {
  const entry = {
    name: 'u',
    type: 'udp',
    use: true,
    host: 'u.example.com',
    port: 9,
    family: 'ip4',
  };

  expect(parse([{ ...entry, rotate: { packets: 2 ** 31 } }]).success).toBe(true);
  expect(parse([{ ...entry, rotate: { packets: 2 ** 31 + 1 } }]).success).toBe(false);
});
