import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigCodemod } from '../../config/codemod.ts';
import { ConfigFormat } from '../../config/format.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

const CONFIG = '.configs/vulcan.config.mts';

/** A made-up value: no refusal may repeat it, or any part of a statement or a key that holds it. */
const FAKE = 'fake9137';

afterAll(removeProjects);

const reasonOf = async (opts: {
  files: Record<string, string>;
  split?: boolean;
}): Promise<string> => {
  const root = createProject({ files: opts.files });

  const read = (path: string): string | undefined => {
    return existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : undefined;
  };

  const result = await ConfigCodemod.run({ root, read, split: opts.split });

  return result.ok ? '' : result.reason;
};

const lines = (...text: string[]): string => {
  return `${text.join('\n')}\n`;
};

/** A config that exports an object with these lines inside. */
const config = (...inside: string[]): string => {
  return lines('export default {', ...inside, '};');
};

/** A config that takes `agents` from a module of the old split. */
const FOLDING = lines(
  `import { ${FAKE}List } from './vulcan/index.mts';`,
  '',
  'export default {',
  `  agents: ${FAKE}List,`,
  '};',
);

const INDEX = '.configs/vulcan/index.mts';

const MODULE = '.configs/vulcan/list.mts';

const LIST = `export const ${FAKE}List = ['claude'];\n`;

const APPS_START = '// vulcan:apps:start';

const APPS_END = '// vulcan:apps:end';

interface ICase {
  name: string;
  /** The words that say which refusal it is. */
  kind: string;
  files: Record<string, string>;
  split?: boolean;
  places: string[];
}

const CASES: ICase[] = [
  {
    name: 'no default export',
    kind: 'no `export default`',
    files: { [CONFIG]: `const ${FAKE} = 1;\n` },
    places: [CONFIG],
  },
  {
    name: 'a default export that is no object literal',
    kind: 'is not an object literal',
    files: { [CONFIG]: lines('', `export default make('${FAKE}');`) },
    places: [`${CONFIG} line 2`],
  },
  {
    name: 'a spread',
    kind: 'has a spread',
    files: { [CONFIG]: config(`  ...{ a: '${FAKE}' },`) },
    places: [`${CONFIG} line 2`],
  },
  {
    name: 'a computed key',
    kind: 'computed key',
    files: { [CONFIG]: config(`  ['${FAKE}']: 1,`) },
    places: [`${CONFIG} line 2`],
  },
  {
    name: 'a spread inside project',
    kind: '`project` is not an object literal the codemod can open',
    files: {
      [CONFIG]: config('  project: {', `    ...{ a: '${FAKE}' },`, '  },', '  agents: [],'),
    },
    places: [`${CONFIG} line 3`],
  },
  {
    name: 'a first key on the line of the brace',
    kind: 'first key is on the line of',
    files: { [CONFIG]: lines(`export default { ${FAKE}: 1,`, '  agents: [],', '};') },
    places: [`${CONFIG} line 1`],
  },
  {
    name: 'two keys on one line',
    kind: 'shares its line',
    files: { [CONFIG]: config(`  ${FAKE}A: 1, ${FAKE}B: 2,`) },
    places: [`${CONFIG} line 2`],
  },
  {
    name: 'a project that is no object literal',
    kind: '`project` is not an object literal',
    files: { [CONFIG]: config(`  project: make('${FAKE}'),`, '  agents: [],') },
    places: [`${CONFIG} line 2`],
  },
  {
    name: 'a knowledge that is no object literal beside okf',
    kind: '`knowledge` is not an object literal',
    files: { [CONFIG]: config(`  knowledge: make('${FAKE}'),`, '  okf: {},') },
    places: [`${CONFIG} line 2`],
  },
  {
    name: 'a doctor with a layout key',
    kind: 'has a `layout` key',
    files: { [CONFIG]: config(`  doctor: { layout: '${FAKE}' },`) },
    places: [`${CONFIG} line 2`],
  },
  {
    name: 'a key the config does not have',
    kind: 'a key the config does not have',
    files: { [CONFIG]: config('  agents: [],', `  ${FAKE}: 1,`) },
    places: [`${CONFIG} line 3`],
  },
  {
    name: 'a group that is no object literal',
    kind: 'a group is not an object literal',
    split: true,
    files: { [CONFIG]: config(`  agent: make('${FAKE}'),`) },
    places: [`${CONFIG} line 2`],
  },
  {
    name: 'a comment in an object on one line',
    kind: 'on one line holds a comment',
    files: { [CONFIG]: config(`  project: { key: '${FAKE}' /* ${FAKE} */ },`, '  agents: [],') },
    places: [`${CONFIG} line 2`],
  },
  {
    name: 'a statement before the export',
    kind: 'a statement besides imports',
    split: true,
    files: {
      [CONFIG]: lines(`const token = '${FAKE}';`, '', 'export default {', '  agents: [],', '};'),
    },
    places: [`${CONFIG} line 1`],
  },
  {
    name: 'an apps block without apps',
    kind: 'does not declare `const apps`',
    split: true,
    files: {
      [CONFIG]: lines(
        APPS_START,
        `const ${FAKE} = 1;`,
        APPS_END,
        'export default {',
        '  agents: [],',
        '};',
      ),
    },
    places: [`${CONFIG} line 1`],
  },
  {
    name: 'an apps block with no project group',
    kind: 'no `project` group',
    split: true,
    files: {
      [CONFIG]: lines(
        APPS_START,
        `const apps = '${FAKE}';`,
        APPS_END,
        'export default {',
        '  agents: [],',
        '};',
      ),
    },
    places: [`${CONFIG} line 1`],
  },
  {
    name: "a group module that is somebody else's",
    kind: 'exists and is not one of the modules',
    split: true,
    files: {
      [CONFIG]: config('  agents: [],'),
      '.configs/vulcan/agent.mts': `export const agent = '${FAKE}';\n`,
    },
    places: ['.configs/vulcan/agent.mts'],
  },
  {
    name: 'a re-export that leaves the modules folder',
    kind: 'is not under',
    split: true,
    files: {
      [CONFIG]: FOLDING,
      [INDEX]: `export { ${FAKE}List } from '../../${FAKE}.mts';\n`,
    },
    places: [`${INDEX} line 1`],
  },
  {
    name: 'a re-export of a file that is not there',
    kind: 'is not readable',
    split: true,
    files: { [CONFIG]: FOLDING, [INDEX]: `export { ${FAKE}List } from './${FAKE}.mts';\n` },
    places: [`${INDEX} line 1`],
  },
  {
    name: 'an index with more than re-exports on the way to a value',
    kind: 'a statement besides re-exports: folding',
    split: true,
    files: {
      [CONFIG]: FOLDING,
      [INDEX]: lines(`export { ${FAKE}List } from './list.mts';`, `const token = '${FAKE}';`),
      [MODULE]: LIST,
    },
    places: [`${INDEX} line 2`],
  },
  {
    name: 'a module with more than its value',
    kind: 'holds more than the type import',
    split: true,
    files: {
      [CONFIG]: FOLDING,
      [INDEX]: `export { ${FAKE}List } from './list.mts';\n`,
      [MODULE]: `${LIST}export const token = '${FAKE}';\n`,
    },
    places: [`${MODULE} line 2`],
  },
  {
    name: 'a value two export stars give',
    kind: 'more than one `export *`',
    split: true,
    files: {
      [CONFIG]: FOLDING,
      [INDEX]: lines("export * from './list.mts';", "export * from './other.mts';"),
      [MODULE]: LIST,
      '.configs/vulcan/other.mts': LIST,
    },
    places: [`${INDEX} line 1`, `${INDEX} line 2`],
  },
  {
    name: 'a value no module gives',
    kind: 'is exported under the name',
    split: true,
    files: { [CONFIG]: FOLDING, [INDEX]: '' },
    places: [INDEX],
  },
  {
    name: 'an export star under a name',
    kind: 'an `export * as`',
    split: true,
    files: {
      [CONFIG]: FOLDING,
      [INDEX]: "export * from './barrel.mts';\n",
      '.configs/vulcan/barrel.mts': lines(
        `export * as ${FAKE}All from './list.mts';`,
        "export * from './list.mts';",
      ),
      [MODULE]: LIST,
    },
    places: ['.configs/vulcan/barrel.mts line 1'],
  },
  {
    name: 'an index that re-exports a file the run does not fold',
    kind: 'a re-export of a file this run does not fold',
    split: true,
    files: {
      [CONFIG]: FOLDING,
      [INDEX]: lines("export * from './list.mts';", `export * from './${FAKE}.mts';`),
      [MODULE]: LIST,
      [`.configs/vulcan/${FAKE}.mts`]: 'export const other = 1;\n',
    },
    places: [`${INDEX} line 2`],
  },
  {
    name: 'an index with a statement of its own',
    kind: 'the file would be replaced',
    split: true,
    files: {
      [CONFIG]: config('  agents: [],'),
      [INDEX]: lines('', `export const token = '${FAKE}';`),
    },
    places: [`${INDEX} line 2`],
  },
  {
    name: 'an index that exports a name the run does not fold',
    kind: 'an export this run does not fold',
    split: true,
    files: {
      [CONFIG]: config('  agents: [],'),
      [INDEX]: `export { ${FAKE}Other } from './list.mts';\n`,
      [MODULE]: LIST,
    },
    places: [`${INDEX} line 1`],
  },
  {
    name: 'a lost import',
    kind: 'would be lost',
    split: true,
    files: { [CONFIG]: lines(`import { ${FAKE} } from './${FAKE}.mts';`, config('  agents: [],')) },
    places: [`${CONFIG} line 1`],
  },
  {
    name: 'a name no written file would import',
    kind: 'without importing it',
    split: true,
    files: {
      [CONFIG]: lines(
        `import { ${FAKE} } from './vulcan/${FAKE}.mts';`,
        config(`  agents: [...${FAKE}],`),
      ),
      [`.configs/vulcan/${FAKE}.mts`]: `export const ${FAKE} = [];\n`,
    },
    places: ['.configs/vulcan/agent.mts', `${CONFIG} line 1`],
  },
  {
    name: 'a syntax error the config has already',
    kind: 'a syntax error: fix it',
    files: { [CONFIG]: config(`  agents: ['${FAKE}',`, "  name: 'demo',") },
    places: [`${CONFIG} line`],
  },
  {
    name: 'a syntax error the output would have',
    kind: 'would have a syntax error',
    files: { [CONFIG]: config(`  agents: ['${FAKE}'] /* ${FAKE} */,`, "  name: 'demo',") },
    places: [CONFIG, 'of the planned file'],
  },
];

describe('config-groups refusals give the place and the kind, never the words', () => {
  for (const entry of CASES) {
    test(entry.name, async () => {
      const reason = await reasonOf({ files: entry.files, split: entry.split });

      expect(reason).toContain(entry.kind);

      for (const place of entry.places) {
        expect(reason).toContain(place);
      }

      expect(reason).not.toContain(FAKE);
      expect(reason).not.toContain('token');
    });
  }
});

describe('a fold refusal says which key of the config failed', () => {
  test('the place of the key comes before the reason', async () => {
    const reason = await reasonOf({
      split: true,
      files: {
        [CONFIG]: FOLDING,
        [INDEX]: `export { ${FAKE}List } from './list.mts';\n`,
        [MODULE]: `${LIST}export const other = '${FAKE}';\n`,
      },
    });

    expect(reason).toStartWith(`${CONFIG} line 4: ${MODULE} line 2: `);
    expect(reason).not.toContain(FAKE);
  });
});

describe('config format shares those refusals', () => {
  const refusalCases = [
    ['a spread', config(`  ...{ a: '${FAKE}' },`)],
    ['a computed key', config(`  ['${FAKE}']: 1,`)],
    ['two keys on one line', config(`  ${FAKE}B: 2, agents: 1,`)],
  ];

  for (const [name, text] of refusalCases) {
    test(name, async () => {
      const root = createProject({ files: {} });
      const result = await ConfigFormat.format({ text, root });

      expect(result.ok ? '' : result.reason).toContain(`${CONFIG} line 2`);
      expect(result.ok ? '' : result.reason).not.toContain(FAKE);
    });
  }
});
