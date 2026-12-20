import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigCodemod } from '../../config/codemod.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

const CONFIG = '.configs/vulcan.config.mts';

afterAll(removeProjects);

/** A made-up project holding exactly `files`. */
const project = (
  files: Record<string, string>,
): { root: string; read: (path: string) => string | undefined } => {
  const root = createProject({ files });

  return {
    root,
    read: (path) => {
      return existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : undefined;
    },
  };
};

/** What the codemod answers for a made-up project holding exactly `files`. */
const resultOf = (opts: { files: Record<string, string>; split?: boolean }) => {
  const { root, read } = project(opts.files);

  return ConfigCodemod.run({ root, read, split: opts.split });
};

/** The reason of a refusal; empty when the codemod did not refuse. */
const reasonOf = async (opts: {
  files: Record<string, string>;
  split?: boolean;
}): Promise<string> => {
  const result = await resultOf(opts);

  return result.ok ? '' : result.reason;
};

describe('config-groups refuses what it would lose', () => {
  test('a comment on the opening line of a multi-line project object', async () => {
    const reason = await reasonOf({
      files: {
        [CONFIG]: [
          'export default {',
          '  project: { // The opening line comment.',
          "    key: 'DEMO',",
          '  },',
          "  agents: ['claude'],",
          '};',
          '',
        ].join('\n'),
      },
    });

    expect(reason).toContain(`a comment would be lost (${CONFIG} line 2)`);
    expect(reason).not.toContain('The opening line comment');
  });

  test('a comment after the last key of a multi-line knowledge object', async () => {
    const reason = await reasonOf({
      files: {
        [CONFIG]: [
          'export default {',
          '  knowledge: {',
          "    bundle: '.agents/knowledge',",
          '    // The comment after the last key.',
          '  },',
          "  agents: ['claude'],",
          '};',
          '',
        ].join('\n'),
      },
    });

    expect(reason).toContain(`a comment would be lost (${CONFIG} line 4)`);
    expect(reason).not.toContain('The comment after the last key');
  });

  test('a ./vulcan/ import used inside a larger expression, with --split', async () => {
    const reason = await reasonOf({
      split: true,
      files: {
        [CONFIG]: [
          "import { extraAgents } from './vulcan/extra.mts';",
          '',
          'export default {',
          "  agents: [...extraAgents, 'claude'],",
          '};',
          '',
        ].join('\n'),
        '.configs/vulcan/extra.mts': "export const extraAgents = ['codex'];\n",
      },
    });

    expect(reason).toContain(
      `.configs/vulcan/agent.mts would use a name of ${CONFIG} line 1 without importing it`,
    );
    expect(reason).not.toContain('extraAgents');
  });

  test('an imported name used in shorthand form, with --split', async () => {
    const reason = await reasonOf({
      split: true,
      files: {
        [CONFIG]: [
          "import { extra } from './vulcan/extra.mts';",
          '',
          'export default {',
          '  rules: { extra },',
          '};',
          '',
        ].join('\n'),
        '.configs/vulcan/extra.mts': "export const extra = 'on';\n",
      },
    });

    expect(reason).toContain(
      `.configs/vulcan/agent.mts would use a name of ${CONFIG} line 1 without importing it`,
    );
    expect(reason).not.toContain('extra');
  });
});

/** The answer for a made-up config that imports with `line` and has `value` as its only key. */
const answer = (opts: { line: string; value: string; split?: boolean }) => {
  const before = project({
    [CONFIG]: [opts.line, '', 'export default {', `  ${opts.value},`, '};', ''].join('\n'),
  });

  return ConfigCodemod.run({ root: before.root, read: before.read, split: opts.split });
};

describe('config-groups refuses to lose an import', () => {
  test('a side-effect import, with --split', async () => {
    const result = await answer({
      line: "import './setup.mts';",
      value: "agents: ['claude']",
      split: true,
    });

    expect(result.ok ? '' : result.reason).toContain(
      `the import at ${CONFIG} line 1 would be lost`,
    );
    expect(result.ok ? '' : result.reason).not.toContain('setup.mts');
  });

  test('a side-effect import of an earlier split module, with --split', async () => {
    const result = await answer({
      line: "import './vulcan/setup.mts';",
      value: "agents: ['claude']",
      split: true,
    });

    expect(result.ok ? '' : result.reason).toContain(
      `the import at ${CONFIG} line 1 would be lost`,
    );
    expect(result.ok ? '' : result.reason).not.toContain('setup.mts');
  });

  test('a type-only import no value reads, with --split', async () => {
    const result = await answer({
      line: "import type { Agents } from './types.mts';",
      value: "agents: ['claude']",
      split: true,
    });

    expect(result.ok ? '' : result.reason).toContain(
      `the import at ${CONFIG} line 1 would be lost`,
    );
    expect(result.ok ? '' : result.reason).not.toContain('types.mts');
  });
});

describe('config-groups still moves a config that loses nothing', () => {
  test('an import used only in a value is carried into the module, with --split', async () => {
    const result = await answer({
      line: "import { list } from './lists.mts';",
      value: 'agents: [...list]',
      split: true,
    });

    expect(result.ok).toBe(true);
    expect(
      result.ok
        ? result.changes.find((change) => {
            return change.path.endsWith('agent.mts');
          })?.text
        : '',
    ).toContain("import { list } from '../lists.mts';");
  });

  test('a type-only import a value reads is carried, with --split', async () => {
    const result = await answer({
      line: "import type { Agents } from './types.mts';",
      value: "agents: ['claude'] as Agents",
      split: true,
    });

    expect(result.ok).toBe(true);
  });

  test('the same imports stay in a config kept in one file', async () => {
    const result = await answer({ line: "import './setup.mts';", value: "agents: ['claude']" });

    expect(result.ok).toBe(true);
  });

  test('comments above and after keys, with and without --split', async () => {
    const before = project({
      [CONFIG]: [
        '// The header.',
        'export default {',
        '  // Above the key.',
        "  agents: ['claude'], // After the key.",
        '};',
        '',
      ].join('\n'),
    });

    for (const split of [false, true]) {
      await expect(
        ConfigCodemod.run({ root: before.root, read: before.read, split }),
      ).resolves.toMatchObject({ ok: true });
    }
  });
});

describe('config-groups and the imports of its own package', () => {
  for (const split of [false, true]) {
    const form = split ? 'with --split' : 'in one file';

    test(`a config wrapped in defineConfig moves, ${form}`, async () => {
      const result = await resultOf({
        split,
        files: {
          [CONFIG]:
            "import { defineConfig } from '@venizia/vulcan';\n\nexport default defineConfig({\n  agents: ['claude'],\n});\n",
        },
      });

      expect(result.ok ? '' : result.reason).toBe('');
      expect(result.ok ? result.changes : []).not.toEqual([]);
    });

    test(`a type modifier import of the config type moves, ${form}`, async () => {
      const result = await resultOf({
        split,
        files: {
          [CONFIG]:
            "import { type VulcanConfig } from '@venizia/vulcan';\n\nexport default {\n  agents: ['claude'],\n} satisfies VulcanConfig;\n",
        },
      });

      expect(result.ok ? '' : result.reason).toBe('');
      expect(result.ok ? result.changes : []).not.toEqual([]);
    });
  }

  const typed =
    "import type { VulcanConfigType } from '@venizia/vulcan';\n\nexport default {\n  agents: ['claude'] as VulcanConfigType['project'],\n} satisfies VulcanConfigType;\n";

  test('a package type a value reads, which no module would import, is refused with --split', async () => {
    const reason = await reasonOf({ split: true, files: { [CONFIG]: typed } });

    expect(reason).toContain(
      `.configs/vulcan/agent.mts would use a name of ${CONFIG} line 1 without importing it`,
    );
    expect(reason).not.toContain('VulcanConfigType');
  });

  test('the same package type stays imported in a config kept in one file', async () => {
    await expect(reasonOf({ files: { [CONFIG]: typed } })).resolves.toBe('');
  });
});

describe('config-groups --split: the apps of the block', () => {
  test('apps read only inside a template string, in another group, is refused', async () => {
    const reason = await reasonOf({
      split: true,
      files: {
        [CONFIG]: [
          '// vulcan:apps:start - written by vulcan project init and add; edit outside this block',
          '// prettier-ignore',
          'const apps = { "layout": {}, "root": "apps" };',
          '// vulcan:apps:end',
          '',
          'export default {',
          "  name: 'p',",
          '  layout: apps.layout,',
          '  atlas: { paths: [`${apps.root}/*`] },',
          '};',
          '',
        ].join('\n'),
      },
    });

    expect(reason).toContain(
      `.configs/vulcan/knowledge.mts would use a name of ${CONFIG} line 3 without importing it`,
    );
    expect(reason).not.toContain('apps.root');
  });
});

describe('config-groups writes no file with a syntax error', () => {
  for (const split of [false, true]) {
    const form = split ? 'with --split' : 'in one file';

    test(`a comment before a comma, ${form}`, async () => {
      const reason = await reasonOf({
        split,
        files: {
          [CONFIG]:
            "export default {\n  agents: ['claude'] /* token-1234 */,\n  name: 'demo',\n};\n",
        },
      });

      expect(reason).toContain('would have a syntax error');
      expect(reason).toContain(split ? '.configs/vulcan/agent.mts' : CONFIG);
      expect(reason).not.toContain('token-1234');
    });

    test(`a config that has a syntax error already, ${form}`, async () => {
      const reason = await reasonOf({
        split,
        files: { [CONFIG]: "export default {\n  agents: ['claude',\n  name: 'demo',\n};\n" },
      });

      expect(reason).toContain(`${CONFIG} line 3: a syntax error`);
    });
  }
});

describe('config-groups: the reason names the place, never the words', () => {
  test('one of two identical comments is lost: both places are named', async () => {
    const before = project({
      [CONFIG]: [
        'export default {',
        '  project: { // token-1234',
        "    key: 'DEMO',",
        '  },',
        '  // token-1234',
        "  agents: ['claude'],",
        '};',
        '',
      ].join('\n'),
    });
    const result = await ConfigCodemod.run({ root: before.root, read: before.read });
    const reason = result.ok ? '' : result.reason;

    expect(reason).toContain(`${CONFIG} line 2, ${CONFIG} line 5`);
    expect(reason).not.toContain('token-1234');
    expect(reason).not.toContain('DEMO');
  });

  test('text in a string or a template that looks like a comment is no comment', async () => {
    const before = project({
      [CONFIG]: [
        'export default {',
        '  project: {',
        "    key: 'DEMO',",
        "    name: '// not a comment /* either */',",
        '  },',
        "  agents: [`${'claude'} // nor this`],",
        '};',
        '',
      ].join('\n'),
    });

    for (const split of [false, true]) {
      await expect(
        ConfigCodemod.run({ root: before.root, read: before.read, split }),
      ).resolves.toMatchObject({ ok: true });
    }
  });
});

describe('vulcan config codemod config-groups: a refused plan', () => {
  const files = {
    '.agents/local/vulcan.manifest.json': '{}',
    [CONFIG]:
      "export default {\n  project: { // Kept?\n    key: 'DEMO',\n  },\n  agents: ['claude'],\n};\n",
  };

  for (const flags of [[], ['--write']]) {
    test(`says nothing was written, exit 2, and leaves the file: ${flags.join('') || 'dry run'}`, () => {
      const { root, read } = project(files);
      const result = runCli({
        cwd: root,
        args: ['config', 'codemod', 'config-groups', '.', ...flags],
      });

      expect(result.code).toBe(2);
      expect(result.stderr).toContain('nothing was written');
      expect(read(CONFIG)).toBe(files[CONFIG]);
    });
  }
});
