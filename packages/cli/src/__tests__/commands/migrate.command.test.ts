import { afterAll, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { ToolRunner } from '../../commands/x.command.ts';
import { VulcanTools } from '../../common/index.ts';
import { commitAll, git, initRepo } from '../helpers/git-repo.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';
import type { ICliResult } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const atlasBin = ToolRunner.resolveBin({ name: VulcanTools.ATLAS });

const built = atlasBin !== undefined && existsSync(atlasBin);

const ENTRY = `---
title: Thing.make moves to a factory
packages: ['@venizia/kernel']
migration:
  - id: thing-factory
    symbols: [Thing.make]
    upgrade: { before: "Thing.make()", after: "ThingFactory.build()" }
    downgrade: { steps: ["Call Thing.make() again"] }
    codemod: stub-cm
---

# Changelog - 2026-02-01

<Badge type="danger" text="Breaking Change" />
`;

/** `migrate` asks npm whether it is ahead of the atlas: a test asks an address that refuses at once, never the real registry. */
const run = (opts: { args: string[]; cwd: string }): ICliResult => {
  return runCli({ ...opts, env: { VULCAN_NPM_REGISTRY: 'http://127.0.0.1:9' } });
};

/** A framework repository with two tagged releases and one breaking entry between them, and an app on the first. */
const world = (): { framework: string; app: string } => {
  const framework = createProject({
    files: {
      '.configs/vulcan.config.mts': `export default { project: { packages: [
    { dir: 'kernel', name: '@venizia/kernel' },
    { dir: 'dev-configs', name: '@venizia/dev-configs' },
  ] }, knowledge: { bundle: '.agents/knowledge', changelogs: 'changes', atlas: { tagPattern: '<dir>-v<version>' } } };
`,
      '.agents/knowledge/index.md': '# Probe\n',
    },
  });

  initRepo({ cwd: framework });
  git({ cwd: framework, args: ['tag', 'kernel-v1.0.0'] });
  mkdirSync(join(framework, 'changes'));
  writeFileSync(join(framework, 'changes', '2026-02-01-thing-factory.md'), ENTRY);
  commitAll({ cwd: framework });
  commitAll({ cwd: framework });
  git({ cwd: framework, args: ['tag', 'kernel-v1.1.0'] });

  const app = createProject({
    files: {
      'package.json': JSON.stringify({ dependencies: { '@venizia/kernel': '1.0.0' } }),
      'src/a.ts': "import { Thing } from '@venizia/kernel';\n\nThing.make();\n",
    },
  });

  return { framework, app };
};

describe('vulcan migrate', () => {
  test('a missing or other subcommand exits 2 with the usage', () => {
    const { framework } = world();

    for (const args of [['migrate'], ['migrate', 'nope']]) {
      const result = run({ args, cwd: framework });

      expect(result.code, args.join(' ')).toBe(2);
      expect(result.stderr, args.join(' ')).toContain('vulcan migrate plan [--package <name>]');
    }
  });

  test.skipIf(!built)(
    'plan reads the project the command runs in and prints where the app is touched',
    () => {
      const { framework, app } = world();
      const result = run({
        args: ['migrate', 'plan', '--package', '@venizia/kernel', '--to', 'latest', '--app', app],
        cwd: framework,
      });

      expect(result.stderr).toBe('');
      expect(result.code).toBe(0);
      expect(result.stdout).toContain('## @venizia/kernel: 1.0.0 to 1.1.0');
      expect(result.stdout).toContain('src/a.ts:3 (Thing.make)');
      expect(result.stdout).toContain('ThingFactory.build()');
    },
  );

  test.skipIf(!built)('plan --format json is the tool answer, and a rollback reverses it', () => {
    const { framework, app } = world();
    const up = run({
      args: [
        'migrate',
        'plan',
        '--package',
        '@venizia/kernel',
        '--to',
        '1.1.0',
        '--format',
        'json',
        '--app',
        app,
      ],
      cwd: framework,
    });
    const down = run({
      args: [
        'migrate',
        'plan',
        '--package',
        '@venizia/kernel',
        '--from',
        '1.1.0',
        '--to',
        '1.0.0',
        '--app',
        app,
      ],
      cwd: framework,
    });

    expect(JSON.parse(up.stdout).plans[0].steps[0].id).toBe('thing-factory');
    expect(down.stdout).toContain('A downgrade');
    expect(down.stdout).toContain('Call Thing.make() again');
  });

  test.skipIf(!built)(
    'apply runs the linked codemod through a stub devz on a clean git app; --force and a dirty tree',
    () => {
      const { framework, app } = world();
      const log = join(framework, 'devz.log');

      // Installed as a package manager does: the binary inside the package that carries it, a link in .bin.
      const installed = join(app, 'node_modules', '@venizia', 'dev-configs', 'bin', 'devz');

      mkdirSync(dirname(installed), { recursive: true });
      mkdirSync(join(app, 'node_modules', '.bin'), { recursive: true });
      writeFileSync(
        installed,
        `#!/bin/sh\necho "$@" >> "${log}"\ncase " $* " in *" --list "*) echo stub-cm ;; esac\n`,
      );
      chmodSync(installed, 0o755);
      symlinkSync('../@venizia/dev-configs/bin/devz', join(app, 'node_modules', '.bin', 'devz'));
      writeFileSync(join(app, '.gitignore'), 'node_modules\n');
      initRepo({ cwd: app });

      const args = [
        'migrate',
        'apply',
        '--package',
        '@venizia/kernel',
        '--to',
        '1.1.0',
        '--app',
        app,
      ];

      writeFileSync(join(app, 'src', 'a.ts'), '// edited\n');

      const refused = run({ args, cwd: framework });

      expect(refused.code).toBe(1);
      expect(refused.stderr).toContain('uncommitted');

      commitAll({ cwd: app });

      const applied = run({ args, cwd: framework });

      expect(applied.stderr).toBe('');
      expect(applied.code).toBe(0);
      expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([
        'codemod --list',
        'codemod stub-cm . --write',
      ]);
      expect(applied.stdout).toContain('Ran `stub-cm`');
    },
  );

  test.skipIf(!built)(
    'plan reads a project whose config is still flat (the one tool allowed to); another command refuses it',
    () => {
      const { framework, app } = world();

      writeFileSync(
        join(framework, '.configs/vulcan.config.mts'),
        `export default { packages: [
    { dir: 'kernel', name: '@venizia/kernel' },
  ], knowledge: { bundle: '.agents/knowledge', changelogs: 'changes' }, atlas: { tagPattern: '<dir>-v<version>' } };
`,
      );

      const plan = run({
        args: ['migrate', 'plan', '--package', '@venizia/kernel', '--to', 'latest', '--app', app],
        cwd: framework,
      });
      const other = run({ args: ['project', 'doctor'], cwd: framework });

      expect(plan.stderr).not.toContain('flat shape');
      expect(plan.code, plan.stderr).toBe(0);
      expect(plan.stdout).toContain('## @venizia/kernel: 1.0.0 to 1.1.0');
      expect(other.stderr).toContain('the config is in the flat shape');
      expect(other.code).toBe(1);
    },
  );

  test('a usage error of apply exits 2', () => {
    const { framework } = world();

    expect(run({ args: ['migrate', 'apply'], cwd: framework }).code).toBe(2);
  });

  test.skipIf(!built)(
    'from a sub-folder with no config it runs in the enclosing project and scans that folder',
    () => {
      const { framework } = world();
      const web = join(framework, 'apps', 'web');

      mkdirSync(join(web, 'src'), { recursive: true });
      writeFileSync(
        join(web, 'package.json'),
        JSON.stringify({ dependencies: { '@venizia/kernel': '1.0.0' } }),
      );
      writeFileSync(
        join(web, 'src', 'a.ts'),
        "import { Thing } from '@venizia/kernel';\n\nThing.make();\n",
      );

      const here = run({
        args: ['migrate', 'plan', '--package', '@venizia/kernel', '--to', 'latest'],
        cwd: web,
      });

      expect(here.stderr).toBe('');
      expect(here.code).toBe(0);
      expect(here.stdout).toContain('## @venizia/kernel: 1.0.0 to 1.1.0');
      expect(here.stdout).toContain('src/a.ts:3 (Thing.make)');

      // A relative --app is read from the folder the command was run in, not from the project root.
      const above = run({
        args: ['migrate', 'plan', '--package', '@venizia/kernel', '--to', 'latest', '--app', 'web'],
        cwd: join(framework, 'apps'),
      });

      expect(above.code).toBe(0);
      expect(above.stdout).toContain('src/a.ts:3 (Thing.make)');
    },
  );

  test.skipIf(!built)(
    'a configured source that cannot be served is a Warning in the plan and a reason in the error',
    () => {
      const framework = createProject({
        files: {
          '.configs/vulcan.config.mts': `export default { project: { packages: [{ dir: 'kernel', name: '@venizia/kernel' }] }, knowledge: { bundle: '.agents/knowledge', atlas: {
    tagPattern: '<dir>-v<version>',
    sources: [{ name: 'ghost', repo: '/nonexistent/ghost.git', ref: 'v1' }],
  } } };
`,
          '.agents/knowledge/index.md': '# Probe\n',
        },
      });

      initRepo({ cwd: framework });
      git({ cwd: framework, args: ['tag', 'kernel-v1.0.0'] });

      const { app } = world();
      const plan = run({
        args: [
          'migrate',
          'plan',
          '--package',
          '@venizia/kernel',
          '--from',
          '1.0.0',
          '--to',
          '1.0.0',
          '--app',
          app,
        ],
        cwd: framework,
      });
      const missing = run({
        args: [
          'migrate',
          'plan',
          '--package',
          '@venizia/ignis',
          '--from',
          '1.0.0',
          '--to',
          '2.0.0',
          '--app',
          app,
        ],
        cwd: framework,
      });

      expect(plan.code).toBe(0);
      expect(plan.stdout).toContain(
        'Warning: 1 of 2 sources are ready; ghost could not be indexed',
      );
      expect(missing.code).toBe(1);
      expect(missing.stderr).toContain('not served by any atlas source');
      expect(missing.stderr).toContain('ghost could not be indexed');
    },
  );

  test('outside any project the old message stays', () => {
    const { app } = world();
    const result = run({
      args: ['migrate', 'plan', '--package', '@venizia/kernel', '--to', 'latest'],
      cwd: app,
    });

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('nothing to serve');
  });

  test.skipIf(!built)('an unknown version exits 1 with the message on stderr', () => {
    const { framework, app } = world();
    const result = run({
      args: ['migrate', 'plan', '--package', '@venizia/kernel', '--to', '9.9.9', '--app', app],
      cwd: framework,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("unknown version '9.9.9'");
    expect(result.stdout).toBe('');
  });
});
