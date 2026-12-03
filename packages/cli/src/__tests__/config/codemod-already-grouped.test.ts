import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigCodemod } from '../../config/codemod.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const CONFIG = '.configs/vulcan.config.mts';

/** Grouped, with the first key on the line of `{`: the layout `config-groups` cannot cut, and need not. */
const GROUPED = `export default { project: { key: 'DEMO' },
  agent: { list: ['claude'] },
  common: { local: { autoClean: false } },
};
`;

/** One group and one key of the flat shape. */
const HALF = `export default {
  agent: { list: ['claude'] },
  name: 'Demo',
};
`;

const HALF_ON_BRACE_LINE = `export default { agent: { list: ['claude'] },
  name: 'Demo',
};
`;

/** Grouped top-level keys, but `board` holds old page keys: the loader calls this flat. */
const OLD_BOARD = `export default {
  project: { key: 'DEMO' },
  board: { owner: 'Ana', title: 'Demo' },
};
`;

const codemod = (text: string) => {
  const root = createProject({ files: { [CONFIG]: text, 'package.json': '{}' } });
  const read = (path: string): string | undefined =>
    existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : undefined;

  return { root, result: ConfigCodemod.run({ root, read }) };
};

const run = (root: string, args: string[]) =>
  runCli({ args: ['config', 'codemod', 'config-groups', '.', ...args], cwd: root });

describe('config-groups on a config that is in groups already', () => {
  test('a grouped config is nothing to change, whatever its layout', () => {
    const { result } = codemod(GROUPED);

    expect(result).toEqual({
      ok: true,
      changes: [],
      notes: ['the config is in groups already: nothing to do'],
    });
  });

  test('the dry run and --write exit 0, say so and leave the file as it was', () => {
    const { root } = codemod(GROUPED);

    for (const args of [[], ['--write']]) {
      const result = run(root, args);

      expect(result.code, args.join(' ')).toBe(0);
      expect(result.stdout, args.join(' ')).toContain('in groups already');
    }

    expect(readFileSync(join(root, CONFIG), 'utf8')).toBe(GROUPED);
  });

  test('a board holding old page keys is flat, not a grouped no-op', () => {
    const { result } = codemod(OLD_BOARD);

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.changes).toHaveLength(1);
    expect(result.changes[0]?.text).toContain('page: { owner:');
  });

  test('a half-grouped config is still refused, exit 2, nothing written', () => {
    for (const [text, reason] of [
      [HALF, 'a key the config does not have'],
      [HALF_ON_BRACE_LINE, 'the first key is on the line of `{`'],
    ]) {
      const { root, result } = codemod(text);

      expect(result.ok, text).toBe(false);
      expect(result.ok ? '' : result.reason, text).toContain(reason);

      const cli = run(root, ['--write']);

      expect(cli.code, text).toBe(2);
      expect(cli.stderr, text).toContain('nothing was written');
      expect(readFileSync(join(root, CONFIG), 'utf8')).toBe(text);
    }
  });
});
