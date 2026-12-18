import { describe, expect, test } from 'bun:test';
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

const textOf = (opts: { result: ReturnType<typeof run>; path: string }): string | undefined => {
  return opts.result.ok
    ? opts.result.changes.find((change) => {
        return change.path === opts.path;
      })?.text
    : undefined;
};

describe('the quantities codemod', () => {
  test('maxSize, maxAgeDays, timeoutMs and rotate.ms become { value, unit }, the rest as written', () => {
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

    expect(textOf({ result: run({ files }), path: CONFIG })).toBe(`export default {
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

  test('a text with a space and any case is read: 1.5 gb is 1.5 gigabyte', () => {
    const files = {
      [CONFIG]: "export default { board: { events: { maxSize: '1.5 gb' } } };\n",
    };

    expect(textOf({ result: run({ files }), path: CONFIG })).toBe(
      "export default { board: { events: { maxSize: { value: 1.5, unit: 'gigabyte' } } } };\n",
    );
  });

  test('a value that is not a literal is refused with its line, and nothing is written', () => {
    const files = {
      [CONFIG]: 'const days = 7;\nexport default { board: { events: { maxAgeDays: days } } };\n',
    };
    const result = run({ files });

    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.reason).toContain(`${CONFIG}:2: maxAgeDays is not a number`);
  });

  test('a config already written as { value, unit } is left alone', () => {
    const files = {
      [CONFIG]:
        "export default { board: { events: { maxSize: { value: 50, unit: 'megabyte' } } } };\n",
    };
    const result = run({ files });

    expect(result.ok && result.changes).toEqual([]);
  });
});
