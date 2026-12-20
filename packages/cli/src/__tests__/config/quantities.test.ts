import { describe, expect, test } from 'bun:test';
import type { TCodemodResult } from '../../config/common/index.ts';
import { ConfigQuantities } from '../../config/quantities.ts';

const CONFIG = '.configs/vulcan.config.mts';

const run = (opts: { files: Record<string, string> }) => {
  return ConfigQuantities.run({
    root: process.cwd(),
    read: (path) => {
      return opts.files[path];
    },
  });
};

const textOf = async (opts: {
  result: TCodemodResult | ReturnType<typeof run>;
  path: string;
}): Promise<string | undefined> => {
  const result = await opts.result;

  return result.ok
    ? result.changes.find((change) => {
        return change.path === opts.path;
      })?.text
    : undefined;
};

describe('the quantities codemod', () => {
  test('maxSize, maxAgeDays, timeoutMs and rotate.ms become { value, unit }, the rest as written', async () => {
    const files = {
      [CONFIG]: `export default {
  board: {
    events: {
      hooks: { use: true },
      maxSize: '200MB',
      maxAgeDays: 7,
      transports: [
        { name: 'a', type: 'http', timeoutMs: 10000 },
        { name: 'b', type: 'tcp', timeoutMs: 2500 },
        { name: 'c', type: 'udp', rotate: { ms: 600000, packets: 1000 } },
      ],
    },
  },
};
`,
    };

    await expect(textOf({ result: run({ files }), path: CONFIG })).resolves.toBe(`export default {
  board: {
    events: {
      hooks: { use: true },
      maxSize: { value: 200, unit: 'megabyte' },
      maxAge: { value: 7, unit: 'day' },
      transports: [
        { name: 'a', type: 'http', timeout: { value: 10, unit: 'second' } },
        { name: 'b', type: 'tcp', timeout: { value: 2500, unit: 'millisecond' } },
        { name: 'c', type: 'udp', rotate: { interval: { value: 10, unit: 'minute' }, packets: 1000 } },
      ],
    },
  },
};
`);
  });

  test('a text with a space and any case is read: 1.5 gb is 1.5 gigabyte', async () => {
    const files = {
      [CONFIG]: "export default { board: { events: { maxSize: '1.5 gb' } } };\n",
    };

    await expect(textOf({ result: run({ files }), path: CONFIG })).resolves.toBe(
      "export default { board: { events: { maxSize: { value: 1.5, unit: 'gigabyte' } } } };\n",
    );
  });

  test('a form it cannot read is said with its line and left, and the rest is rewritten', async () => {
    const files = {
      [CONFIG]: `const days = 7;
const maxSize = '1GB';
export default {
  board: {
    events: {
      maxAgeDays: days,
      maxSize,
      transports: [
        { name: 'a', type: 'http', timeoutMs: 10000, rotate: ROTATE },
        { name: 'b', type: 'tcp', ...EXTRA, timeoutMs: 2000 },
      ],
    },
  },
};
`,
    };
    const result = await run({ files });

    await expect(textOf({ result, path: CONFIG })).resolves.toContain(
      "{ name: 'b', type: 'tcp', ...EXTRA, timeout: { value: 2, unit: 'second' } }",
    );
    await expect(textOf({ result, path: CONFIG })).resolves.toContain('maxAgeDays: days');
    expect(result.ok ? result.notes.join('\n') : '').toContain(
      `${CONFIG}:6: maxAgeDays is not a number written out: not rewritten, write it by hand`,
    );
    expect(result.ok ? result.notes.join('\n') : '').toContain(
      `${CONFIG}:7: maxSize is a shorthand`,
    );
    expect(result.ok ? result.notes.join('\n') : '').toContain(
      `${CONFIG}:9: rotate is not an object written out`,
    );
    expect(result.ok ? result.notes.join('\n') : '').toContain(`${CONFIG}:10: a spread may hold`);
  });

  test('an imported transports list is said, and the rest of the file is still rewritten', async () => {
    const files = {
      [CONFIG]:
        'export default { board: { events: { maxAgeDays: 7, transports: TRANSPORTS } } };\n',
    };
    const result = await run({ files });

    await expect(textOf({ result, path: CONFIG })).resolves.toContain(
      "maxAge: { value: 7, unit: 'day' }",
    );
    expect(result.ok ? result.notes.join('\n') : '').toContain(
      'transports is not a list written out',
    );
  });

  test('a config already written as { value, unit } is left alone', async () => {
    const files = {
      [CONFIG]:
        "export default { board: { events: { maxSize: { value: 50, unit: 'megabyte' } } } };\n",
    };
    const result = await run({ files });

    expect(result.ok && result.changes).toEqual([]);
  });
});
