import { describe, expect, test } from 'bun:test';
import { ConfigEventsStore } from '../../config/events-store.ts';

const CONFIG = '.configs/vulcan.config.mts';

const BOARD = '.configs/vulcan/board.mts';

const run = (opts: { files: Record<string, string> }) => {
  return ConfigEventsStore.run({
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

describe('the events-store codemod', () => {
  test('maxFiles of board.events is deleted with its comma, the rest of the file as written', () => {
    const files = {
      [CONFIG]: `export default {
  board: {
    events: { hooks: { use: true }, maxSize: '50MB', maxFiles: 5, maxAgeDays: 7 },
  },
};
`,
    };

    expect(textOf({ result: run({ files }), path: CONFIG })).toBe(`export default {
  board: {
    events: { hooks: { use: true }, maxSize: '50MB', maxAgeDays: 7 },
  },
};
`);
  });

  test('a key alone on its line takes the line with it, and a comment above it stays', () => {
    const files = {
      [BOARD]: `export const board = {
  events: {
    hooks: { use: true },
    // old limit
    maxFiles: 3,
    maxSize: '20MB',
  },
};
`,
    };

    expect(textOf({ result: run({ files }), path: BOARD })).toBe(`export const board = {
  events: {
    hooks: { use: true },
    // old limit
    maxSize: '20MB',
  },
};
`);
  });

  test('a config with no maxFiles, or a maxFiles outside board.events, is left alone', () => {
    const files = {
      [CONFIG]: `export default {
  board: { events: { hooks: { use: true } } },
  local: { maxFiles: 4 },
};
`,
    };

    expect(run({ files })).toMatchObject({ ok: true, changes: [] });
  });

  test('an events that is not written out in the file is refused, and nothing is written', () => {
    const files = {
      [CONFIG]: `const events = { maxFiles: 2 };
export default { board: { events } };
`,
    };
    const result = run({ files });

    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.reason).toContain('events is a shorthand');
  });

  test('a board.events.dir is refused, and nothing is written', () => {
    const files = {
      [CONFIG]: "export default { board: { events: { dir: '/shared/events', maxFiles: 2 } } };\n",
    };
    const result = run({ files });

    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.reason).toContain('board.events.dir is gone');
    expect(result.ok ? '' : result.reason).toContain('.flow-ids');
    expect(result.ok ? '' : result.reason).toContain('.agents/local/events/');
  });

  test('a dir of any value or shape is refused, with its line', () => {
    for (const dir of ["'/shared/events'", "''", '42', 'shared']) {
      const result = run({
        files: {
          [CONFIG]: `const shared = '/x';\nexport default { board: { events: { dir: ${dir} } } };\n`,
        },
      });

      expect(result.ok, dir).toBe(false);
      expect(result.ok ? '' : result.reason, dir).toContain(`${CONFIG}:2:`);
    }
  });

  test('a maxFiles written as a shorthand is refused with its line, and nothing is written', () => {
    const result = run({
      files: {
        [CONFIG]: 'const maxFiles = 3;\nexport default { board: { events: { maxFiles } } };\n',
      },
    });

    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.reason).toContain(`${CONFIG}:2:`);
    expect(result.ok ? '' : result.reason).toContain('maxFiles is a shorthand');
    expect('changes' in result).toBe(false);
  });

  test('a second run changes nothing', () => {
    const first = textOf({
      result: run({
        files: { [CONFIG]: 'export default { board: { events: { maxFiles: 1 } } };\n' },
      }),
      path: CONFIG,
    });

    expect(first).toBe('export default { board: { events: { } } };\n');
    expect(run({ files: { [CONFIG]: first ?? '' } })).toMatchObject({ ok: true, changes: [] });
  });
});
