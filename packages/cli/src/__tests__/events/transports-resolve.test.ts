import { describe, expect, test } from 'bun:test';
import { ProfileKeys } from '../../agents/profile-keys.ts';
import { VulcanConfigSchema } from '../../config/index.ts';
import { TransportResolver } from '../../transports/resolver.ts';

const tracked = (list: unknown[]) => {
  return VulcanConfigSchema.parse({ events: { transports: list } }).events.transports;
};

const resolve = (opts: { tracked: unknown[]; local: unknown }) => {
  return TransportResolver.resolve({ tracked: tracked(opts.tracked), local: opts.local });
};

const CENTRAL = {
  name: 'central',
  type: 'http',
  use: true,
  url: 'https://c.example.com/in',
  allocate: { use: true },
};

const TOKEN = {
  use: true,
  secret: { file: '.agents/local/secrets/c.token' },
  sendTo: 'c.example.com',
};

describe('TransportResolver', () => {
  test('active only when both sides say use: true with the same type', () => {
    const result = resolve({
      tracked: [
        CENTRAL,
        { name: 'off', type: 'parent', use: false },
        { name: 'pd', type: 'parent', use: true },
      ],
      local: {
        central: { type: 'http', use: true, token: TOKEN },
        off: { type: 'parent', use: true, path: '/x/vulz.db' },
        pd: { type: 'parent', use: false },
      },
    });

    expect(
      result.entries.map((one) => {
        return [one.name, one.isActive];
      }),
    ).toEqual([
      ['central', true],
      ['off', false],
      ['pd', false],
    ]);
    expect(result.entries[0]).toMatchObject({
      destination: 'https://c.example.com/in',
      isAllocator: true,
    });
  });

  test('a tracked entry with no profile entry is off with a note, never an error', () => {
    const result = resolve({ tracked: [CENTRAL], local: undefined });

    expect(result.entries[0]?.isActive).toBe(false);
    expect(result.problems).toEqual([expect.objectContaining({ level: 'note', name: 'central' })]);
  });

  test('a profile type that differs makes the entry off, with an error', () => {
    const result = resolve({ tracked: [CENTRAL], local: { central: { type: 'tcp', use: true } } });

    expect(result.entries[0]?.isActive).toBe(false);
    expect(result.problems).toEqual([expect.objectContaining({ level: 'error', name: 'central' })]);
  });

  test('a profile name with no tracked entry is a warning', () => {
    const result = resolve({ tracked: [], local: { centrl: { type: 'http', use: true } } });

    expect(result.problems).toEqual([
      expect.objectContaining({ level: 'warning', name: 'centrl' }),
    ]);
  });

  test('one leaf of the wrong shape drops only that name', () => {
    const result = resolve({
      tracked: [CENTRAL, { name: 'pd', type: 'parent', use: true }],
      local: {
        central: { type: 'http', use: true, token: { use: true } },
        pd: { type: 'parent', use: true, path: '/x/vulz.db' },
      },
    });

    expect(
      result.entries.map((one) => {
        return [one.name, one.isActive];
      }),
    ).toEqual([
      ['central', false],
      ['pd', true],
    ]);
    expect(result.problems).toEqual([expect.objectContaining({ level: 'error', name: 'central' })]);
  });

  test('two parents with the same path: the later name is off', () => {
    const result = resolve({
      tracked: [
        { name: 'a', type: 'parent', use: true },
        { name: 'b', type: 'parent', use: true },
      ],
      local: {
        a: { type: 'parent', use: true, path: '/p/vulz.db' },
        b: { type: 'parent', use: true, path: '/p/vulz.db' },
      },
    });

    expect(
      result.entries.map((one) => {
        return one.isActive;
      }),
    ).toEqual([true, false]);
    expect(result.entries[0]?.destination).toBe('/p/vulz.db');
  });

  test('a name that is a property of Object is looked up as an own key only', () => {
    const result = resolve({
      tracked: [{ name: 'constructor', type: 'parent', use: true }],
      local: JSON.parse('{}'),
    });

    expect(result.entries[0]?.isActive).toBe(false);
    expect(result.problems).toEqual([expect.objectContaining({ level: 'note' })]);
  });
});

describe('the profile map', () => {
  test('an entry of a name stays whole when two files are merged, other keys merge', () => {
    const merged = ProfileKeys.merge({
      incoming: { transports: { a: { type: 'http', use: true, token: TOKEN } }, dir: undefined },
      own: { transports: { a: { type: 'http', use: false } } },
      path: 'board.events',
    });

    expect(merged.value).toMatchObject({ transports: { a: { type: 'http', use: false } } });
    expect(merged.kept).toEqual(['board.events.transports.a']);
  });

  test('a secret pinned to another host leaves the entry inactive with an error, and IPv6 brackets do not matter', () => {
    const wrong = resolve({
      tracked: [CENTRAL],
      local: {
        central: {
          type: 'http',
          use: true,
          token: { ...TOKEN, sendTo: 'other.example.com' },
        },
      },
    });

    expect(wrong.entries[0]?.isActive).toBe(false);
    expect(wrong.problems[0]?.message).toContain('"other.example.com"');

    const six = resolve({
      tracked: [{ name: 'six', type: 'http', use: true, url: 'https://[::1]:8443/in' }],
      local: { six: { type: 'http', use: true, token: { ...TOKEN, sendTo: '[::1]' } } },
    });

    expect(six.entries[0]?.isActive).toBe(true);
    expect(six.entries[0]?.destination).toBe('https://[::1]:8443/in');
  });

  test('more than eight profile entries is an error', () => {
    const local = Object.fromEntries(
      Array.from({ length: 9 }, (_, index) => {
        return [`n${index}`, { type: 'parent', use: false }];
      }),
    );
    const result = resolve({ tracked: [], local });

    expect(
      result.problems.some((one) => {
        return one.level === 'error';
      }),
    ).toBe(true);
  });
});
