import { afterAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { VulcanConfigSchema } from '../../config/schema.ts';
import { DoctorRunner } from '../../doctor/index.ts';
import type { TLayoutSettings } from '../../config/sections/doctor/index.ts';
import { LayoutBaseline } from '../../layout/baseline.ts';
import { LayoutCheck } from '../../layout/check.ts';
import type { ILayoutFileText } from '../../layout/common/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const SETTINGS: TLayoutSettings = {
  maxLines: 600,
  minSubfolders: 3,
  pluralAllow: [],
  generated: [],
};

/** The findings, as `rule path`, of `files` under `src`; `texts` gives a file its line count and head, the rest have 10 lines. */
const findingsOf = (opts: {
  files: string[];
  texts?: Record<string, ILayoutFileText>;
  settings?: Partial<TLayoutSettings>;
  roots?: string[];
}): string[] => {
  return LayoutCheck.check({
    files: opts.files,
    roots: opts.roots ?? ['src'],
    settings: { ...SETTINGS, ...opts.settings },
    read: ({ file }) => {
      return opts.texts?.[file] ?? { lines: 10, head: '' };
    },
  }).map((finding) => {
    return `${finding.rule} ${finding.path}`;
  });
};

describe('LayoutCheck.check: plural-suffix', () => {
  test('a plural role names its singular; ies, an irregular plural and a role before .test count', () => {
    const findings = LayoutCheck.check({
      files: [
        'src/user.helpers.ts',
        'src/db.repositories.tsx',
        'src/a.aliases.ts',
        'src/order.services.test.ts',
      ],
      roots: ['src'],
      settings: SETTINGS,
      read: () => {
        return { lines: 1, head: '' };
      },
    });

    expect(
      findings.map((finding) => {
        return finding.message;
      }),
    ).toEqual([
      'the role "aliases" is plural: name the file a.alias.ts',
      'the role "repositories" is plural: name the file db.repository.tsx',
      'the role "services" is plural: name the file order.service.test.ts',
      'the role "helpers" is plural: name the file user.helper.ts',
    ]);
  });

  test('a singular role, a stem that ends in s, the allow list and the project list pass', () => {
    expect(
      findingsOf({
        files: [
          'src/user.helper.ts',
          'src/constants.ts',
          'src/button.stories.tsx',
          'src/theme.css.ts',
          'src/user.class.ts',
          'src/job.status.ts',
          'src/types.d.ts',
          'src/news.feeds.ts',
          'src/app.news.ts',
          'src/README.helpers.md',
          'src/x.statuses.ts',
          'src/y.constructor.ts',
          'src/z.toString.ts',
        ],
        settings: { pluralAllow: ['news', 'feeds', 'statuses'] },
      }),
    ).toEqual([]);
  });
});

describe('LayoutCheck.check: utility-name', () => {
  test('a file named for the role utility, or utilities (which plural-suffix also reports), is a finding', () => {
    expect(findingsOf({ files: ['src/a/record.utility.ts'] })).toEqual([
      'utility-name src/a/record.utility.ts',
    ]);
    expect(findingsOf({ files: ['src/a/record.utilities.ts'] })).toEqual([
      'plural-suffix src/a/record.utilities.ts',
      'utility-name src/a/record.utilities.ts',
    ]);
  });

  test('a source file in a folder named utilities or utility is a finding, once per file, at any depth', () => {
    expect(findingsOf({ files: ['src/utilities/parse.ts', 'src/utility/x.ts'] })).toEqual([
      'utility-name src/utilities/parse.ts',
      'utility-name src/utility/x.ts',
    ]);
    expect(findingsOf({ files: ['src/a/utilities/b/parse.ts'] })).toEqual([
      'utility-name src/a/utilities/b/parse.ts',
    ]);
  });

  test('a file named for the word itself, in any case, is a finding', () => {
    expect(findingsOf({ files: ['src/a/utility.ts', 'src/a/Utilities.ts'] })).toEqual([
      'utility-name src/a/Utilities.ts',
      'utility-name src/a/utility.ts',
    ]);
    expect(findingsOf({ files: ['src/a/record.Utility.ts', 'src/Utilities/parse.ts'] })).toEqual([
      'utility-name src/a/record.Utility.ts',
      'utility-name src/Utilities/parse.ts',
    ]);
  });

  test('the message says what is wrong and names the folder on a folder hit', () => {
    const messages = LayoutCheck.check({
      files: ['src/a/record.utility.ts', 'src/utilities/parse.ts'],
      roots: ['src'],
      settings: SETTINGS,
      read: () => {
        return { lines: 1, head: '' };
      },
    })
      .filter((finding) => {
        return finding.rule === 'utility-name';
      })
      .map((finding) => {
        return finding.message;
      });

    expect(messages[0]).toContain('`Utility` says nothing about what the class holds');
    expect(messages[0]).toContain('src/a/record.utility.ts');
    expect(messages[1]).toContain('the folder src/utilities');
  });

  test('util and utils are Utility words too: the role part, the stem, a folder, in any case', () => {
    expect(findingsOf({ files: ['src/a/record.util.ts'] })).toEqual([
      'utility-name src/a/record.util.ts',
    ]);
    expect(findingsOf({ files: ['src/a/record.utils.ts'] })).toEqual([
      'plural-suffix src/a/record.utils.ts',
      'utility-name src/a/record.utils.ts',
    ]);
    expect(findingsOf({ files: ['src/a/util.ts', 'src/a/Utils.ts'] })).toEqual([
      'utility-name src/a/util.ts',
      'utility-name src/a/Utils.ts',
    ]);
    expect(findingsOf({ files: ['src/utils/parse.ts', 'src/a/Util/x.ts'] })).toEqual([
      'utility-name src/a/Util/x.ts',
      'utility-name src/utils/parse.ts',
    ]);
  });

  test('a name that only contains util or utils, and a file that is not source, pass', () => {
    expect(
      findingsOf({ files: ['src/a/utils-config.ts', 'src/a/utilize.ts', 'src/utils/README.md'] }),
    ).toEqual([]);
  });

  test('a name that only contains the word, and a file that is not source, pass', () => {
    expect(
      findingsOf({
        files: ['src/parser/parser.ts', 'src/a/utility-types.ts', 'src/utilities/README.md'],
      }),
    ).toEqual([]);
  });

  test('a baseline entry of the rule accepts the finding like any other rule', () => {
    const findings = LayoutCheck.check({
      files: ['src/utilities/parse.ts', 'src/a/record.utility.ts'],
      roots: ['src'],
      settings: SETTINGS,
      read: () => {
        return { lines: 1, head: '' };
      },
    });
    const split = LayoutBaseline.split({
      findings,
      entries: [{ rule: 'utility-name', path: 'src/utilities/parse.ts' }],
    });

    expect(
      split.open.map((finding) => {
        return finding.path;
      }),
    ).toEqual(['src/a/record.utility.ts']);
    expect(
      split.accepted.map((finding) => {
        return finding.path;
      }),
    ).toEqual(['src/utilities/parse.ts']);
    expect(split.stale).toEqual([]);
  });
});

describe('LayoutCheck.check: mixed-folder', () => {
  const folders = ['src/a/x.ts', 'src/b/x.ts', 'src/c/x.ts'];

  test('three subfolders and a loose source file is a finding; index.ts and index.tsx are not loose', () => {
    expect(findingsOf({ files: [...folders, 'src/main.ts'] })).toEqual(['mixed-folder src']);
    expect(findingsOf({ files: [...folders, 'src/index.ts', 'src/index.tsx'] })).toEqual([]);
  });

  test('two subfolders, or loose files that are not source, are not; a deeper folder is read too', () => {
    expect(findingsOf({ files: ['src/a/x.ts', 'src/b/x.ts', 'src/main.ts'] })).toEqual([]);
    expect(findingsOf({ files: [...folders, 'src/README.md'] })).toEqual([]);
    expect(
      findingsOf({
        files: ['src/ui/a/x.tsx', 'src/ui/b/x.tsx', 'src/ui/c/x.tsx', 'src/ui/app.tsx'],
      }),
    ).toEqual(['mixed-folder src/ui']);
    expect(
      findingsOf({ files: [...folders, 'src/main.ts'], settings: { minSubfolders: 4 } }),
    ).toEqual([]);
  });

  test('a root inside another root counts its files once, under the outer root', () => {
    const files = [
      'backends/api/src/a/x.ts',
      'backends/api/src/b/x.ts',
      'backends/api/src/c/x.ts',
      'backends/api/src/main.ts',
      'backends/api/src/user.helpers.ts',
    ];

    expect(findingsOf({ files, roots: ['backends', 'backends/api'] })).toEqual([
      'mixed-folder backends/api/src',
      'plural-suffix backends/api/src/user.helpers.ts',
    ]);
    expect(findingsOf({ files, roots: ['backends/api', 'backends'] })).toEqual(
      findingsOf({ files, roots: ['backends', 'backends/api'] }),
    );
  });

  test('only folders under a root are read', () => {
    expect(findingsOf({ files: [...folders, 'src/main.ts'], roots: ['lib'] })).toEqual([]);
  });
});

describe('LayoutCheck.check: long-file', () => {
  test('over the limit is a finding, the limit itself is not', () => {
    expect(
      findingsOf({
        files: ['src/a.ts', 'src/b.tsx'],
        texts: { 'src/a.ts': { lines: 601, head: '' }, 'src/b.tsx': { lines: 600, head: '' } },
      }),
    ).toEqual(['long-file src/a.ts']);
  });

  test('a generated header comment or a generated glob skips the file; the word in code does not', () => {
    const long = (head: string): ILayoutFileText => {
      return { lines: 900, head };
    };

    expect(
      findingsOf({
        files: ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/gen/d.ts', 'src/e.ts'],
        texts: {
          'src/a.ts': long('// Code generated by protoc. DO NOT EDIT.\nexport {};'),
          'src/b.ts': long('/**\n * This file is auto-generated.\n */\nexport {};'),
          'src/c.ts': long("import { x } from './generated-block.ts';"),
          'src/gen/d.ts': long(''),
          'src/e.ts': long('// do not edit by hand'),
        },
        settings: { generated: ['src/gen/**'] },
      }),
    ).toEqual(['long-file src/c.ts']);
  });

  test('a file the reader cannot read is skipped', () => {
    expect(
      LayoutCheck.check({
        files: ['src/a.ts'],
        roots: ['src'],
        settings: SETTINGS,
        read: () => {
          return undefined;
        },
      }),
    ).toEqual([]);
  });

  const long = { lines: 601, head: '' };

  test('the default is 600 lines, and a test file is never too long', () => {
    expect(VulcanConfigSchema.parse({}).doctor.layout.maxLines).toBe(600);

    const files = [
      'src/a.test.ts',
      'src/b.test.tsx',
      'src/__tests__/helper.ts',
      'src/__tests__/deep/fixture.ts',
      'src/a.spec.ts',
      'src/a.testing.ts',
      'src/a.specific.ts',
      'src/test.ts',
    ];
    const texts = Object.fromEntries(
      files.map((file) => {
        return [file, long];
      }),
    );

    expect(
      findingsOf({ files, texts }).filter((finding) => {
        return finding.startsWith('long-file');
      }),
    ).toEqual([
      'long-file src/a.specific.ts',
      'long-file src/a.testing.ts',
      'long-file src/test.ts',
    ]);
  });

  test('a test file keeps the other rules', () => {
    expect(findingsOf({ files: ['src/user.helpers.test.ts'] })).toEqual([
      'plural-suffix src/user.helpers.test.ts',
    ]);
  });
});

describe('LayoutCheck.roots', () => {
  const config = (opts: { input: Record<string, unknown> }) => {
    return VulcanConfigSchema.parse(opts.input);
  };

  test('the package paths and the managed layout folders, without retired packages and other', () => {
    expect(
      LayoutCheck.roots({
        config: config({
          input: {
            packages: [
              { dir: 'core', name: 'core' },
              { dir: 'old', name: 'old', retired: true },
              { dir: 'web', name: 'web', path: 'apps/web' },
            ],
            layout: { backend: 'backends', shared: ['libs'], other: 'docs' },
          },
        }),
        files: [],
      }),
    ).toEqual(['packages/core', 'apps/web', 'backends', 'libs']);
  });

  test('with none declared, every outermost src folder', () => {
    expect(
      LayoutCheck.roots({
        config: config({ input: {} }),
        files: ['src/a.ts', 'tools/x/src/b.ts', 'tools/x/src/src/c.ts', 'README.md', 'docs/src'],
      }),
    ).toEqual(['src', 'tools/x/src']);
  });
});

describe('LayoutBaseline', () => {
  test('splits the findings into open and accepted, lists stale entries, and writes sorted entries', () => {
    const root = createProject({ files: {} });
    const findings = LayoutCheck.check({
      files: ['src/z.helpers.ts', 'src/a.models.ts'],
      roots: ['src'],
      settings: SETTINGS,
      read: () => {
        return { lines: 700, head: '' };
      },
    });

    expect(LayoutBaseline.write({ root, findings: findings.slice(0, 2) })).toBe(2);
    expect(
      JSON.parse(readFileSync(join(root, '.configs/vulcan/layout/baseline.json'), 'utf8')),
    ).toEqual([
      { rule: 'long-file', path: 'src/a.models.ts' },
      { rule: 'plural-suffix', path: 'src/a.models.ts' },
    ]);

    const read = LayoutBaseline.read({ root });
    const entries = 'entries' in read ? read.entries : [];
    const split = LayoutBaseline.split({
      findings: findings.filter((finding) => {
        return finding.rule !== 'long-file';
      }),
      entries,
    });

    expect(
      split.open.map((finding) => {
        return finding.path;
      }),
    ).toEqual(['src/z.helpers.ts']);
    expect(
      split.accepted.map((finding) => {
        return finding.path;
      }),
    ).toEqual(['src/a.models.ts']);
    expect(split.stale).toEqual([{ rule: 'long-file', path: 'src/a.models.ts' }]);
  });

  test('no file is an empty baseline; a file that is not one says why', () => {
    const root = createProject({ files: {} });

    expect(LayoutBaseline.read({ root })).toEqual({ entries: [] });
    const notJson = createProject({ files: { '.configs/vulcan/layout/baseline.json': '{' } });
    const unparsed = LayoutBaseline.read({ root: notJson });

    expect('error' in unparsed && unparsed.error).toContain('is not JSON');

    const broken = createProject({
      files: { '.configs/vulcan/layout/baseline.json': '[{ "rule": "too-long", "path": "a" }]' },
    });
    const result = LayoutBaseline.read({ root: broken });

    expect('error' in result && result.error).toContain(
      'one of plural-suffix, mixed-folder, utility-name, acronym-name, long-file',
    );
  });
});

describe('a baseline at the old path', () => {
  const OLD = '.configs/layout-baseline.json';
  const MOVE =
    'mkdir -p .configs/vulcan/layout && mv .configs/layout-baseline.json .configs/vulcan/layout/baseline.json';

  test('stops the check with the command that moves it, with or without a new one', () => {
    const only = createProject({ files: { [OLD]: '[]' } });
    const both = createProject({
      files: { [OLD]: '[]', '.configs/vulcan/layout/baseline.json': '[]' },
    });

    for (const root of [only, both]) {
      const result = LayoutBaseline.read({ root });

      expect('error' in result && result.error).toContain(MOVE);
    }
  });
});

/** A git repository holding `files`, all tracked. */
const repository = (opts: { files: Record<string, string> }): string => {
  const root = createProject({ files: opts.files });

  for (const args of [
    ['init', '-q', '-b', 'main'],
    ['add', '-A'],
  ]) {
    spawnSync('git', args, { cwd: root });
  }

  return root;
};

const PROJECT = {
  '.configs/vulcan.config.mts': 'export default {\n  project: { name: "demo" },\n};\n',
  'src/a/x.ts': '',
  'src/b/x.ts': '',
  'src/c/x.ts': '',
  'src/main.ts': '',
  'src/user.helpers.ts': '',
  'src/long.ts': 'export const a = 1;\n'.repeat(601),
};

describe('vulcan check layout', () => {
  test('reads the tracked files from disk: a link is skipped, the line count is exact', () => {
    const root = repository({ files: PROJECT });

    symlinkSync(join(root, 'src/long.ts'), join(root, 'src/link.ts'));
    spawnSync('git', ['add', '-A'], { cwd: root });

    expect(LayoutCheck.readFile({ root, file: 'src/long.ts' })?.lines).toBe(601);
    expect(LayoutCheck.readFile({ root, file: 'src/link.ts' })).toBeUndefined();
  });

  test('exits 1 on new findings, writes the baseline, then exits 0 with each finding as info', () => {
    const root = repository({ files: PROJECT });
    const first = runCli({ args: ['check', 'layout'], cwd: root });

    expect(first.code).toBe(1);
    expect(first.stderr).toContain(
      'warning [plural-suffix] src/user.helpers.ts: the role "helpers" is plural',
    );
    expect(first.stderr).toContain('warning [mixed-folder] src:');
    expect(first.stderr).toContain('warning [long-file] src/long.ts: 601 lines');
    expect(first.stderr).toContain(
      'vulcan check layout: 3 new, 0 in the baseline, 0 stale baseline entries',
    );

    const write = runCli({ args: ['check', 'layout', '--write-baseline'], cwd: root });

    expect(write.code).toBe(0);
    expect(write.stdout).toContain('wrote 3 finding(s) to .configs/vulcan/layout/baseline.json');

    const second = runCli({ args: ['check', 'layout'], cwd: root });

    expect(second.code).toBe(0);
    expect(second.stderr).toContain('info [long-file] src/long.ts: 601 lines');
    expect(second.stderr).toContain(
      'vulcan check layout: 0 new, 3 in the baseline, 0 stale baseline entries',
    );
  });

  test('a long file is a warning that leaves the exit code 0; a mixed folder and a plural role still fail', () => {
    const codeOf = (files: Record<string, string>) => {
      const root = repository({
        files: { '.configs/vulcan.config.mts': PROJECT['.configs/vulcan.config.mts'], ...files },
      });

      return runCli({ args: ['check', 'layout'], cwd: root });
    };

    const long = codeOf({ 'src/long.ts': PROJECT['src/long.ts'] });

    expect(long.code, long.stderr).toBe(0);
    expect(long.stderr).toContain('warning [long-file] src/long.ts: 601 lines');
    expect(long.stderr).toContain('vulcan check layout: 1 new, 0 in the baseline');
    expect(codeOf({ 'src/user.helpers.ts': '', 'src/long.ts': PROJECT['src/long.ts'] }).code).toBe(
      1,
    );
    expect(
      codeOf({ 'src/a/x.ts': '', 'src/b/x.ts': '', 'src/c/x.ts': '', 'src/main.ts': '' }).code,
    ).toBe(1);
  });

  test('--prune-baseline drops the stale entries, adds no new finding and keeps the exit code of a plain run', () => {
    const root = repository({ files: PROJECT });

    runCli({ args: ['check', 'layout', '--write-baseline'], cwd: root });

    const file = join(root, '.configs/vulcan/layout/baseline.json');
    const entries: { rule: string; path: string }[] = JSON.parse(readFileSync(file, 'utf8'));

    writeFileSync(
      file,
      JSON.stringify([...entries, { rule: 'plural-suffix', path: 'src/gone.helpers.ts' }]),
    );
    writeFileSync(join(root, 'src/new.items.ts'), '');
    spawnSync('git', ['add', '-A'], { cwd: root });

    const plain = runCli({ args: ['check', 'layout'], cwd: root });

    expect(plain.stderr).toContain(
      'src/gone.helpers.ts: in the baseline, no longer found; run with --prune-baseline',
    );
    expect(plain.code).toBe(1);

    const prune = runCli({ args: ['check', 'layout', '--prune-baseline'], cwd: root });

    expect(prune.stdout).toContain(
      'pruned 1 stale entry from .configs/vulcan/layout/baseline.json, 3 kept',
    );
    expect(prune.stderr).toContain('1 new, 3 in the baseline, 0 stale baseline entries');
    expect(prune.stderr).toContain('warning [plural-suffix] src/new.items.ts');
    expect(prune.code).toBe(1);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(entries);

    const before = readFileSync(file, 'utf8');
    const again = runCli({ args: ['check', 'layout', '--prune-baseline'], cwd: root });

    expect(again.stdout).toContain('nothing to prune in .configs/vulcan/layout/baseline.json');
    expect(readFileSync(file, 'utf8')).toBe(before);
  });

  test('--prune-baseline: a path variant of an open finding is dropped and not added, an all-stale baseline becomes empty, and a no-op leaves the file untouched', () => {
    const root = repository({ files: PROJECT });
    const file = join(root, '.configs/vulcan/layout/baseline.json');

    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      JSON.stringify([
        { rule: 'plural-suffix', path: './src/user.helpers.ts' },
        { rule: 'plural-suffix', path: './src/user.helpers.ts' },
      ]),
    );

    const prune = runCli({ args: ['check', 'layout', '--prune-baseline'], cwd: root });

    expect(prune.stdout).toContain(
      'pruned 1 stale entry from .configs/vulcan/layout/baseline.json, 0 kept',
    );
    expect(prune.stderr).toContain('warning [plural-suffix] src/user.helpers.ts');
    expect(readFileSync(file, 'utf8')).toBe('[]\n');

    const before = statSync(file).mtimeMs;

    runCli({ args: ['check', 'layout', '--prune-baseline'], cwd: root });

    expect(statSync(file).mtimeMs).toBe(before);
  });

  test('--prune-baseline writes nothing for a baseline that is not valid or at the old path, and refuses both flags', () => {
    const broken = repository({
      files: { ...PROJECT, '.configs/vulcan/layout/baseline.json': '{' },
    });
    const moved = repository({ files: { ...PROJECT, '.configs/layout-baseline.json': '[]' } });

    expect(runCli({ args: ['check', 'layout', '--prune-baseline'], cwd: broken }).code).toBe(1);
    expect(readFileSync(join(broken, '.configs/vulcan/layout/baseline.json'), 'utf8')).toBe('{');

    const result = runCli({ args: ['check', 'layout', '--prune-baseline'], cwd: moved });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('mv .configs/layout-baseline.json');
    expect(existsSync(join(moved, '.configs/vulcan/layout/baseline.json'))).toBe(false);
    expect(
      runCli({ args: ['check', 'layout', '--prune-baseline', '--write-baseline'], cwd: broken })
        .code,
    ).toBe(2);
  });

  test('exits 2 on bad arguments, 1 outside a git work tree and on a baseline that is not valid', () => {
    const root = repository({ files: PROJECT });
    const outside = runCli({
      args: ['check', 'layout'],
      cwd: createProject({ files: { '.configs/vulcan.config.mts': 'export default {};\n' } }),
    });

    expect(runCli({ args: ['check'], cwd: root }).code).toBe(2);
    expect(runCli({ args: ['check', 'layout', '--fix'], cwd: root }).code).toBe(2);
    expect(outside.code).toBe(1);
    expect(outside.stderr).toContain('is not in a git work tree');

    mkdirSync(join(root, '.configs/vulcan/layout'), { recursive: true });
    writeFileSync(join(root, '.configs/vulcan/layout/baseline.json'), '{');

    expect(runCli({ args: ['check', 'layout'], cwd: root }).code).toBe(1);
  });

  test('--write-baseline writes nothing while a baseline is at the old path', () => {
    const root = repository({ files: { ...PROJECT, '.configs/layout-baseline.json': '[]' } });
    const write = runCli({ args: ['check', 'layout', '--write-baseline'], cwd: root });

    expect(write.code).toBe(1);
    expect(write.stderr).toContain('mv .configs/layout-baseline.json');
    expect(existsSync(join(root, '.configs/vulcan/layout/baseline.json'))).toBe(false);
  });

  test('reads a listing of more than 1 MB', () => {
    const root = repository({ files: { 'README.md': '' } });
    const stem = 'a'.repeat(200);
    const blob = spawnSync('git', ['hash-object', '-w', '--stdin'], { cwd: root, input: '' })
      .stdout.toString()
      .trim();
    const entries = Array.from({ length: 6000 }, (_, index) => {
      return `100644 ${blob}\tsrc/${stem}${index}.ts`;
    });

    spawnSync('git', ['update-index', '--index-info'], {
      cwd: root,
      input: `${entries.join('\n')}\n`,
    });

    const tracked = LayoutCheck.trackedFiles({ root });
    const listing = spawnSync('git', ['ls-files', '-z'], {
      cwd: root,
      maxBuffer: 64 * 1024 * 1024,
    });

    expect(listing.stdout.length).toBeGreaterThan(1024 * 1024);
    expect('files' in tracked && tracked.files.length).toBe(6001);
  });

  test('the doctor warns, naming the cause, when git gives no listing in a work tree', async () => {
    const root = repository({ files: PROJECT });

    writeFileSync(join(root, '.git/index'), 'not an index');

    const warnings = await DoctorRunner.runWarnings({ root });

    expect(
      warnings
        .filter((entry) => {
          return entry.check === 'file-layout';
        })
        .map((entry) => {
          return entry.message;
        }),
    ).toEqual([expect.stringContaining('git ls-files gave no listing')]);
  });

  test('the doctor says nothing outside a git work tree', async () => {
    const root = createProject({ files: PROJECT });
    const warnings = await DoctorRunner.runWarnings({ root });

    expect(
      warnings.filter((entry) => {
        return entry.check === 'file-layout';
      }),
    ).toEqual([]);
  });

  test('the doctor warns once per rule for new findings and notes the accepted ones', async () => {
    const root = repository({ files: PROJECT });

    const ofLayout = (list: { check: string; file: string; message: string }[]) => {
      return list
        .filter((entry) => {
          return entry.check === 'file-layout';
        })
        .map((entry) => {
          return `${entry.file}: ${entry.message}`;
        });
    };

    const result = await DoctorRunner.runWarnings({ root });
    expect(ofLayout(result)).toEqual([
      'src/user.helpers.ts: plural-suffix: the role "helpers" is plural: name the file user.helper.ts',
      'src: mixed-folder: 3 subfolders beside 3 loose file(s) (long.ts, main.ts, user.helpers.ts): move the files into a subfolder; only index.ts or index.tsx stays beside subfolders',
      'src/long.ts: long-file: 601 lines, over check.layout.maxLines (600): split it by concern',
    ]);

    LayoutBaseline.write({
      root,
      findings: [{ rule: 'long-file', path: 'src/gone.ts', message: '' }],
    });

    const staleNotes = await DoctorRunner.runNotes({ root, env: {} });

    expect(ofLayout(staleNotes)).toEqual([
      '.configs/vulcan/layout/baseline.json: 1 baseline entry matches nothing any more: run `bun node_modules/.bin/vulcan check layout --prune-baseline`',
    ]);
    const openWarnings = await DoctorRunner.runWarnings({ root });

    expect(ofLayout(openWarnings)).toHaveLength(3);

    runCli({ args: ['check', 'layout', '--write-baseline'], cwd: root });

    const adoptedWarnings = await DoctorRunner.runWarnings({ root });

    expect(ofLayout(adoptedWarnings)).toEqual([]);
    const adoptedNotes = await DoctorRunner.runNotes({ root, env: {} });

    expect(ofLayout(adoptedNotes)).toEqual([
      '.configs/vulcan/layout/baseline.json: 3 layout finding(s) accepted in the baseline',
    ]);
  });
});

describe('LayoutCheck.check: acronym-name', () => {
  const exported = (names: string[]): Record<string, ILayoutFileText> => {
    return { 'src/a/sender.ts': { lines: 10, head: '', exported: names } };
  };

  test('an exported name that spells an acronym in mixed case is a finding, once per file', () => {
    expect(
      findingsOf({
        files: ['src/a/sender.ts'],
        texts: exported(['HttpSender', 'IApiPart', 'ManifestJson', 'TSqlClient', 'getUrls']),
      }),
    ).toEqual(['acronym-name src/a/sender.ts']);
  });

  test('upper case, a lower-case start, Sqlite and a word that only contains one pass', () => {
    expect(
      findingsOf({
        files: ['src/a/sender.ts'],
        texts: exported([
          'HTTPSender',
          'httpClient',
          'apiBase',
          'SqliteStore',
          'Apiary',
          'Curl',
          'getURLs',
          'IAPIs',
        ]),
      }),
    ).toEqual([]);
  });

  test('a test file and a file with no exports are not read', () => {
    expect(
      findingsOf({
        files: ['src/a/sender.test.ts', 'src/a/plain.ts'],
        texts: { 'src/a/sender.test.ts': { lines: 10, head: '', exported: ['HttpSender'] } },
      }),
    ).toEqual([]);
  });

  test('the message names the identifiers and how to spell them', () => {
    const [finding] = LayoutCheck.check({
      files: ['src/a/sender.ts'],
      roots: ['src'],
      settings: SETTINGS,
      read: () => {
        return { lines: 10, head: '', exported: ['HttpSender', 'JsonValue'] };
      },
    });

    expect(finding?.message).toContain('HttpSender');
    expect(finding?.message).toContain('HTTPSender');
    expect(finding?.message).toContain('JSONValue');
  });

  test('a plural keeps a lower-case s: Urls is a finding that asks for URLs', () => {
    const [finding] = LayoutCheck.check({
      files: ['src/a/sender.ts'],
      roots: ['src'],
      settings: SETTINGS,
      read: () => {
        return { lines: 10, head: '', exported: ['getUrls'] };
      },
    });

    expect(finding?.message).toContain('getUrls -> getURLs');
  });

  test('the reader lists async functions, defaults, vars, namespaces and export lists', () => {
    expect(
      LayoutCheck.exportedNames({
        text: [
          'export async function loadJson() {}',
          'export default class HttpSender {}',
          'export var apiKey = 1;',
          'export namespace SqlTools {}',
          'export { IApiPart, type TUrlOf, Inner as ManifestJson } from "./x";',
          'export type { JsonValue };',
          '',
        ].join('\n'),
      }),
    ).toEqual([
      'loadJson',
      'HttpSender',
      'apiKey',
      'SqlTools',
      'IApiPart',
      'TUrlOf',
      'ManifestJson',
      'JsonValue',
    ]);
  });

  test('the reader lists what a file exports: classes, interfaces, types, consts, functions, enums', () => {
    const root = createProject({
      files: {
        'src/a.ts': [
          'export class HttpSender {}',
          'export interface IApiPart {}',
          'export type TUrlOf = string;',
          'export const jsonOf = 1;',
          'export abstract class BaseJson {}',
          'export function urlOf() {}',
          'export declare const enum SqlMode {}',
          'class Hidden {}',
          'const apiBase = 1;',
          '',
        ].join('\n'),
      },
    });

    expect(LayoutCheck.readFile({ root, file: 'src/a.ts' })?.exported).toEqual([
      'HttpSender',
      'IApiPart',
      'TUrlOf',
      'jsonOf',
      'BaseJson',
      'urlOf',
      'SqlMode',
    ]);
  });
});
