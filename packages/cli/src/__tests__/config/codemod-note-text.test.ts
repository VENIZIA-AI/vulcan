import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigCodemod } from '../../config/codemod.ts';
import { ConfigTypesCodemod } from '../../config/config-types.ts';
import { ConfigTypeNames } from '../../config/type-names.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

const CONFIG = '.configs/vulcan.config.mts';

const MODULE = '.configs/vulcan/rules.mts';

/** A made-up value: no note may repeat it, whether it is a statement, a key or a name the user chose. */
const FAKE = 'fake9137';

const PACKAGE = "'@venizia/vulcan'";

afterAll(removeProjects);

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

const lines = (...text: string[]): string => {
  return `${text.join('\n')}\n`;
};

interface ICase {
  name: string;
  text: string;
  /** The words that say which note it is. */
  kind: string;
  line: number;
  /** Whether the file is left as it is by config-types. */
  isLeft: boolean;
}

const CASES: ICase[] = [
  {
    name: 'a re-export from the package',
    text: lines('', `export type { VulcanConfig as ${FAKE} } from ${PACKAGE};`),
    kind: 'a re-export of VulcanConfig',
    line: 2,
    isLeft: true,
  },
  {
    name: 'a type read through import()',
    text: lines('', `export type A = import(${PACKAGE}).${FAKE};`),
    kind: 'reads a type through import()',
    line: 2,
    isLeft: true,
  },
  {
    name: 'an earlier name read through a namespace import',
    text: lines(
      `import type * as ${FAKE} from ${PACKAGE};`,
      `export type A = ${FAKE}.TFlatConfig;`,
    ),
    kind: 'TFlatConfig is read through',
    line: 2,
    isLeft: true,
  },
  {
    name: 'a member that is no group type',
    text: lines(
      `import type { VulcanConfig as ${FAKE} } from ${PACKAGE};`,
      `export type A = ${FAKE}.${FAKE}Member;`,
    ),
    kind: 'not a group type this codemod knows',
    line: 2,
    isLeft: true,
  },
  {
    name: 'a name imported twice',
    text: lines(
      `import type { VulcanConfig } from ${PACKAGE};`,
      `import type { VulcanConfig as ${FAKE} } from ${PACKAGE};`,
    ),
    kind: 'imports VulcanConfig twice',
    line: 2,
    isLeft: true,
  },
  {
    name: 'a key of the flat shape',
    text: lines(
      `import type { VulcanConfig as ${FAKE} } from ${PACKAGE};`,
      `export type A = ${FAKE}['${FAKE}Key'];`,
    ),
    kind: 'a key of the flat shape',
    line: 2,
    isLeft: true,
  },
  {
    name: 'an import exported again',
    text: lines(
      `import type { TFlatConfig as ${FAKE} } from ${PACKAGE};`,
      `export type { ${FAKE} };`,
    ),
    kind: 'exports TFlatConfig again',
    line: 1,
    isLeft: true,
  },
  {
    name: 'a name of VULCAN the file declares itself',
    text: lines(
      `import type { VulcanConfig } from ${PACKAGE};`,
      `const VulcanConfigType = '${FAKE}';`,
      'export type A = VulcanConfig;',
    ),
    kind: 'takes a name the codemod needs',
    line: 2,
    isLeft: true,
  },
  {
    name: 'a name another package gives the file',
    text: lines(
      `import type { VulcanConfig } from ${PACKAGE};`,
      `import type { VulcanConfigType } from './${FAKE}.mts';`,
      'export type A = VulcanConfig;',
    ),
    kind: 'takes a name the codemod needs',
    line: 2,
    isLeft: true,
  },
  {
    name: 'an alias the file declares again',
    text: lines(
      `import type { TFlatConfig as ${FAKE} } from ${PACKAGE};`,
      `export const f = (): void => { const ${FAKE} = 1; };`,
    ),
    kind: 'takes a name the codemod needs',
    line: 2,
    isLeft: true,
  },
];

const joined = (result: { ok: boolean; notes?: string[]; reason?: string }): string => {
  return [...(result.notes ?? []), result.reason ?? ''].join('\n');
};

describe('config-types notes give the place and the kind, never the words', () => {
  for (const entry of CASES) {
    test(entry.name, async () => {
      const { root, read } = project({ [CONFIG]: entry.text });
      const result = await ConfigTypesCodemod.run({ root, read });
      const text = joined(result);

      expect(text).toContain(`${CONFIG} line ${entry.line}: `);
      expect(text).toContain(entry.kind);
      expect(text).not.toContain(FAKE);
      expect(result.ok && result.changes.length === 0).toBe(entry.isLeft);
    });
  }
});

describe('config-groups prints the same notes, for a module it keeps', () => {
  for (const entry of CASES) {
    test(entry.name, async () => {
      const { root, read } = project({
        [CONFIG]: lines(
          "import { rules } from './vulcan/rules.mts';",
          '',
          'export default {',
          '  rules,',
          '};',
        ),
        [MODULE]: `${entry.text}export const rules = {};\n`,
      });
      const result = await ConfigCodemod.run({ root, read });
      const text = joined(result);

      expect(text).toContain(`${MODULE} line ${entry.line}: `);
      expect(text).toContain(entry.kind);
      expect(text).not.toContain(FAKE);
      expect(
        result.ok &&
          result.changes.every((change) => {
            return change.path !== MODULE;
          }),
      ).toBe(true);
    });
  }
});

describe('a note says which text its line belongs to', () => {
  test('a file config-groups writes: the planned text, before its type names change', async () => {
    const { root, read } = project({
      [CONFIG]: lines(
        `export type A = import(${PACKAGE}).TFlatConfig;`,
        'export default {',
        "  agents: ['claude'],",
        '};',
      ),
    });
    const result = await ConfigCodemod.run({ root, read });

    expect(joined(result)).toContain(
      `${CONFIG} line 1: it reads a type through import(): check its name by hand (a line of the planned file, before its type names change)`,
    );
  });

  test('a line that moved in the planned text is the planned one, not the one on disk', async () => {
    const { root, read } = project({
      [CONFIG]: lines(
        `import type { VulcanConfig } from ${PACKAGE};`,
        '',
        'export default {',
        '  rules: {} as VulcanConfig.Fake,',
        '};',
      ),
    });
    const result = await ConfigCodemod.run({ root, read });

    expect(joined(result)).toContain(
      `${CONFIG} line 5: a member that is not a group type this codemod knows: check it by hand (a line of the planned file, before its type names change)`,
    );
  });

  test('a module config-groups keeps and changes: the file as it was read', async () => {
    const { root, read } = project({
      [CONFIG]: lines(
        "import { rules } from './vulcan/rules.mts';",
        '',
        'export default {',
        '  rules,',
        '};',
      ),
      [MODULE]: lines(
        `import type { TFlatConfig } from ${PACKAGE};`,
        `export type A = import(${PACKAGE}).Other;`,
        "export const rules: TFlatConfig['rules'] = {};",
      ),
    });
    const result = await ConfigCodemod.run({ root, read });

    expect(joined(result)).toContain(
      `${MODULE} line 2: it reads a type through import(): check its name by hand (a line of the file before this run)`,
    );
  });

  test('a file config-types changes, where a removed import moves the lines', async () => {
    const { root, read } = project({
      [CONFIG]: lines(
        `import type { TFlatConfig } from ${PACKAGE};`,
        `import type { TVulcanConfigInput } from ${PACKAGE};`,
        'export type A = TFlatConfig;',
        `export type B = import(${PACKAGE}).Other;`,
      ),
    });
    const result = await ConfigTypesCodemod.run({ root, read });

    expect(joined(result)).toContain(
      `${CONFIG} line 4: it reads a type through import(): check its name by hand (a line of the file before this run)`,
    );
    expect(result.ok ? result.changes[0]?.text?.split('\n')[2] : '').toContain('import(');
  });
});

describe('the codemod commands: exit 0, the file as it was, and no value on screen', () => {
  const files = {
    '.agents/local/vulcan.manifest.json': '{}',
    [CONFIG]: lines(
      `import type { VulcanConfig as ${FAKE} } from ${PACKAGE};`,
      `export type A = ${FAKE}['${FAKE}Key'];`,
      'export default {};',
    ),
  };

  for (const name of ['config-types', 'type-names']) {
    test(name, () => {
      const { root, read } = project(files);
      const result = runCli({ cwd: root, args: ['config', 'codemod', name, '.', '--write'] });

      expect(result.code).toBe(0);
      expect(`${result.stdout}${result.stderr}`).not.toContain(FAKE);
      expect(read(CONFIG)).toBe(files[CONFIG]);
    });
  }

  test('type-names renames a key without printing the entry', async () => {
    const { root, read } = project({
      [CONFIG]: lines(
        'export default {',
        `  packages: [{ dir: '${FAKE}', name: '${FAKE}', kind: 'lib' }],`,
        '};',
      ),
    });
    const result = await ConfigTypeNames.run({ root, read });

    expect(joined(result)).toContain(`${CONFIG}: 1 key(s) renamed`);
    expect(joined(result)).not.toContain(FAKE);
  });
});
