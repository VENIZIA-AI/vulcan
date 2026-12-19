import { describe, expect, test } from 'bun:test';
import { ConfigEventsStore } from '../../config/events-store.ts';
import { ConfigTypesCodemod } from '../../config/config-types.ts';
import { ConfigEventsUse } from '../../config/events-use.ts';
import { WorkspaceDocs } from '../../create/workspace-docs.ts';

const CONFIG = '.configs/vulcan.config.mts';

const BOARD = '.configs/vulcan/board.mts';

const run = (opts: { files: Record<string, string>; isReverse?: boolean }) => {
  return ConfigEventsUse.run({
    root: process.cwd(),
    read: (path) => {
      return opts.files[path];
    },
    isReverse: opts.isReverse,
  });
};

const textOf = (opts: { result: ReturnType<typeof run>; path: string }): string | undefined => {
  return opts.result.ok
    ? opts.result.changes.find((change) => {
        return change.path === opts.path;
      })?.text
    : undefined;
};

describe('the events-use codemod', () => {
  test('log of board.events becomes hooks: { use }, with the rest of the file as written', () => {
    const files = {
      [CONFIG]: `export default {
  board: {
    // the log
    events: { log: true, dir: '/x', postCommit: { use: false } },
  },
};
`,
    };
    const result = run({ files });

    expect(textOf({ result, path: CONFIG })).toBe(`export default {
  board: {
    // the log
    events: { hooks: { use: true }, dir: '/x', postCommit: { use: false } },
  },
};
`);
  });

  test('a module of a split config is read, a quoted key keeps its quotes, an as-const board is read', () => {
    const files = {
      [BOARD]: `export const board = {
  events: { "log": false },
} as const;
`,
    };
    const result = run({ files });

    expect(textOf({ result, path: BOARD })).toContain('"hooks": { "use": false }');
  });

  test('--reverse puts log back, and a second run in either direction changes nothing', () => {
    const forward = textOf({
      result: run({
        files: { [CONFIG]: 'export default { board: { events: { log: true } } };\n' },
      }),
      path: CONFIG,
    });

    expect(forward).toContain('hooks: { use: true }');

    const back = run({ files: { [CONFIG]: forward ?? '' }, isReverse: true });

    expect(textOf({ result: back, path: CONFIG })).toBe(
      'export default { board: { events: { log: true } } };\n',
    );
    expect(run({ files: { [CONFIG]: forward ?? '' } })).toMatchObject({ ok: true, changes: [] });
  });

  test('a config with no events, or with other keys named log, is left alone', () => {
    const files = {
      [CONFIG]: 'export default { board: { serve: { log: true } }, agent: { log: true } };\n',
    };

    expect(run({ files })).toMatchObject({ ok: true, changes: [] });
  });

  test.each([
    ['events that is not written out', 'board: { events: shared }', 'not an object written out'],
    ['both keys', 'board: { events: { log: true, hooks: { use: true } } }', 'both log and hooks'],
    ['a log that is an expression', 'board: { events: { log: flag } }', 'not true or false'],
    ['a shorthand log', 'board: { events: { log } }', 'not written as a plain key'],
    ['a spread in events', 'board: { events: { ...base, log: true } }', 'holds a spread'],
    ['the flat shape', 'events: { log: true }', 'flat shape'],
    ['an events shorthand', 'board: { events }', 'events is a shorthand'],
    ['a spread at the board level', 'board: { ...shared }', 'board holds a spread'],
    ['a board that is an identifier', 'board: shared', 'board is not an object'],
    ['a board shorthand', 'board', 'board is a shorthand'],
    ['a computed log key', "board: { events: { ['log']: true } }", 'computed key'],
    ['a computed events key', "board: { ['events']: { log: true } }", 'computed key'],
  ])('%s is refused with its line, and nothing is written', (_, body, reason) => {
    const result = run({ files: { [CONFIG]: `export default {\n  ${body},\n};\n` } });

    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toContain(`${CONFIG}:2:`);
    expect(!result.ok && result.reason).toContain(reason);
    expect(!result.ok && result.reason).toContain('nothing of the file is changed');
  });

  test('--reverse refuses a hooks that is not { use: boolean }', () => {
    const result = run({
      files: { [CONFIG]: 'export default { board: { events: { hooks: { use: flag } } } };\n' },
      isReverse: true,
    });

    expect(result.ok).toBe(false);
  });

  test('a refusal does not print the value it refused', () => {
    const result = run({
      files: { [CONFIG]: "export default { board: { events: { log: 'SECRET-VALUE' } } };\n" },
    });

    expect(!result.ok && result.reason).not.toContain('SECRET-VALUE');
  });
});

// What `vulcan project init` writes: the config imports its groups from `.configs/vulcan/` and names each by shorthand (#1450).
describe('the codemods follow the layout of project init', () => {
  const INDEX = '.configs/vulcan/index.mts';
  const files = {
    [CONFIG]: `import type { VulcanConfig } from '@venizia/vulcan';
import { project, board } from './vulcan/index.mts';

export default { project, board } satisfies VulcanConfig;
`,
    [INDEX]: "export { project } from './project.mts';\nexport { board } from './board.mts';\n",
    '.configs/vulcan/project.mts': "export const project = { name: 'x' };\n",
    [BOARD]: `import type { VulcanConfig } from '@venizia/vulcan';

export const board = {
  events: { log: true, maxFiles: 3 },
} satisfies VulcanConfig.Board;
`,
  };

  const read = (all: Record<string, string>) => {
    return (path: string) => {
      return all[path];
    };
  };

  test('events-use changes the board module and leaves the others', () => {
    const result = run({ files });

    expect(
      result.ok &&
        result.changes.map((change) => {
          return change.path;
        }),
    ).toEqual([BOARD]);
    expect(textOf({ result, path: BOARD })).toContain('hooks: { use: true }');
  });

  test('events-use reads a module of another name that the config imports, and a board: board', () => {
    const other = '.configs/vulcan/mine.mts';
    const result = run({
      files: {
        [CONFIG]: "import { board } from './vulcan/mine.mts';\nexport default { board: board };\n",
        [other]: 'export const board = { events: { log: false } };\n',
      },
    });

    expect(textOf({ result, path: other })).toContain('hooks: { use: false }');
  });

  test('events-store reads the same layout', () => {
    const result = ConfigEventsStore.run({ root: process.cwd(), read: read(files) });

    expect(
      result.ok &&
        result.changes.map((change) => {
          return change.path;
        }),
    ).toEqual([BOARD]);
  });

  test('config-types renames the type names in the same layout', () => {
    const result = ConfigTypesCodemod.run({ root: process.cwd(), read: read(files) });

    expect(
      result.ok &&
        result.changes
          .map((change) => {
            return change.path;
          })
          .sort(),
    ).toEqual([CONFIG, BOARD]);
  });

  test('the config of a new project is read, with nothing to change', () => {
    const rendered = Object.fromEntries(
      WorkspaceDocs.renderSplitConfig({
        project: 'x',
        key: 'X',
        block: { layout: {}, packages: [], presets: [], sources: [] },
      }).map((entry) => {
        return [entry.path, entry.content];
      }),
    );

    expect(run({ files: rendered })).toMatchObject({ ok: true, changes: [] });
  });

  test.each([
    ['is made by a call', 'export const board = makeBoard();\n', 'not an object written out'],
    [
      'is another name passed on',
      "export { shared as board } from './shared.mts';\n",
      'another name',
    ],
  ])('a board module whose board %s is refused', (_, text, reason) => {
    const result = run({ files: { ...files, [BOARD]: text } });

    expect(!result.ok && result.reason).toContain(reason);
    expect(!result.ok && result.reason).toContain(BOARD);
  });
});
