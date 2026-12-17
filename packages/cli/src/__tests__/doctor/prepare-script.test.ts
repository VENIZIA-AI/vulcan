import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import { ProjectLayout } from '../../common/constants.ts';
import { VulcanConfigSchema } from '../../config/index.ts';
import { CloneChecks } from '../../doctor/clone-checks.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const context = (root: string) => {
  return {
    root,
    config: VulcanConfigSchema.parse({}),
    configFile: '.configs/vulcan.config.mts',
  };
};

const runPrepare = (root: string) => {
  return SpawnUtility.spawnSyncBounded({
    cmd: ['sh', '-c', ProjectLayout.PREPARE_SCRIPT],
    cwd: root,
    env: { ...process.env },
    stdout: 'pipe',
    stderr: 'pipe',
  });
};

describe('the prepare script cannot fail an install', () => {
  test('without the bin it prints a note and exits 0', () => {
    const run = runPrepare(createProject({ files: {} }));

    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString()).toContain('not installed yet');
  });

  test('with a bin whose sync fails it prints a note and exits 0', () => {
    const root = createProject({
      files: { 'node_modules/.bin/vulcan': 'console.error("boom");\nprocess.exit(3);\n' },
    });
    const run = runPrepare(root);

    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString()).toContain('sync did not finish');
    expect(run.stdout.toString()).toContain('config codemod config-groups . --write');
  });

  test('with a working bin it runs `sync --quiet` with no terminal on its input', async () => {
    const root = createProject({
      files: {
        'node_modules/.bin/vulcan':
          "await Bun.write('ran.txt', `${process.argv.slice(2).join(' ')}|${process.stdin.isTTY === true ? 'tty' : 'no-tty'}`);\n",
      },
    });
    const run = runPrepare(root);

    expect(run.exitCode).toBe(0);
    const result = await Bun.file(join(root, 'ran.txt')).text();
    expect(result).toBe('project sync --quiet|no-tty');
  });

  test('the script text reads no terminal and always exits 0', () => {
    expect(ProjectLayout.PREPARE_SCRIPT).toContain('vulcan project sync --quiet < /dev/null');
    expect(ProjectLayout.PREPARE_SCRIPT.endsWith('exit 0')).toBe(true);
  });
});

/** The old spelling, built so that the gate over retired names does not read it as a use. */
const OLD_SYNC = ['bun node_modules/.bin/vulcan', 'sync'].join(' '); // retired-form: the old spelling the doctor still reads

describe('doctor and the prepare script', () => {
  test('a root package.json with no prepare script gets a note that prints the line; one that runs sync gets none; no package.json none', () => {
    const none = createProject({ files: { 'package.json': '{ "name": "x" }' } });
    const has = createProject({
      files: {
        'package.json': JSON.stringify({ scripts: { prepare: ProjectLayout.PREPARE_SCRIPT } }),
      },
    });
    const noPackage = createProject({ files: {} });
    const found = CloneChecks.checkPrepareScript(context(none));

    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('"prepare"');
    expect(found[0]?.message).toContain('vulcan project sync');
    expect(CloneChecks.checkPrepareScript(context(has))).toEqual([]);

    for (const script of [
      { postinstall: 'bun node_modules/.bin/vulcan project sync' },
      { prepare: 'make vulcan-sync' },
    ]) {
      const other = createProject({
        files: { 'package.json': JSON.stringify({ scripts: script }) },
      });

      expect(CloneChecks.checkPrepareScript(context(other))).toEqual([]);
    }

    expect(CloneChecks.checkPrepareScript(context(noPackage))).toEqual([]);
  });

  test('a prepare that runs a make target is followed through the Makefile: one level, two levels, an include, a prerequisite', () => {
    const sync = '\tbun node_modules/.bin/vulcan project sync\n';
    const cases: Record<string, Record<string, string>> = {
      'one level': {
        Makefile: `setup:\n\tgit config core.hooksPath .githooks\n\tmake sync\nsync:\n${sync}`,
      },
      'two levels': {
        Makefile: `setup:\n\t$(MAKE) mid\nmid:\n\t@make -s sync\nsync:\n${sync}`,
      },
      'a prerequisite': { Makefile: `setup: sync\n\techo done\nsync:\n${sync}` },
      'an include': {
        Makefile: 'include make/*.mk\nsetup:\n\tmake sync\n',
        'make/sync.mk': `sync:\n${sync}`,
      },
    };

    const caseEntries = Object.entries(cases);

    for (const [name, files] of caseEntries) {
      const root = createProject({
        files: { ...files, 'package.json': JSON.stringify({ scripts: { prepare: 'make setup' } }) },
      });

      expect([name, CloneChecks.checkPrepareScript(context(root))]).toEqual([name, []]);
    }
  });

  test('a call that points make elsewhere, a comment, an echo and another tool are not a pass; a + prefix and a variable path are', () => {
    const sync = 'bun node_modules/.bin/vulcan project sync';
    const cases: Record<string, [string, boolean]> = {
      'make -C': [`setup:\n\tmake -C sub x\nx:\n\t${sync}\n`, false],
      'make -f': [`setup:\n\tmake -f other.mk x\nx:\n\t${sync}\n`, false],
      'after cd': [`setup:\n\tcd tools && make x\nx:\n\t${sync}\n`, false],
      comment: [`setup:\n\t# ${sync}\n`, false],
      echo: [`setup:\n\t@echo "run ${sync}"\n`, false],
      'another tool': ['setup:\n\tnpx other project sync\n', false],
      'a word after make on the next line': [
        `setup:\n\t$(MAKE) build\n\t@echo b\nb:\n\t${sync}\nbuild:\n\t@true\n`,
        false,
      ],
      'plus prefix': [`setup:\n\t+$(MAKE) x\nx:\n\t${sync}\n`, true],
      'variable path': ['setup:\n\t@bun $(VULCAN) project sync\n', true],
      'conditional recipe': [`setup:\n\tmake x\nifeq (1,2)\nx:\n\t${sync}\nendif\n`, false],
      continuation: [`setup: \\\n  x\n\techo hi\nx:\n\t${sync}\n`, true],
    };

    const caseEntries = Object.entries(cases);

    for (const [name, [makefile, isPass]] of caseEntries) {
      const root = createProject({
        files: {
          Makefile: makefile,
          'package.json': JSON.stringify({ scripts: { prepare: 'make setup' } }),
        },
      });

      expect([name, CloneChecks.checkPrepareScript(context(root)).length === 0]).toEqual([
        name,
        isPass,
      ]);
    }
  });

  test('an include outside the project is not read, and only the Makefile make would read counts', () => {
    const sync = 'bun node_modules/.bin/vulcan project sync';
    const outside = createProject({ files: { 'x.mk': `x:\n\t${sync}\n` } });
    const root = createProject({
      files: {
        Makefile: `include ${outside}/x.mk\ninclude ../*/x.mk\nsetup:\n\tmake x\n`,
        GNUmakefile: 'setup:\n\techo hi\n',
        'package.json': JSON.stringify({ scripts: { prepare: 'make setup' } }),
      },
    });

    expect(CloneChecks.checkPrepareScript(context(root))).toHaveLength(1);
  });

  test('a make target that never reaches sync, a target no rule names and a cycle each get a note that keeps the script', () => {
    const cases: Record<string, string> = {
      'never reaches': 'setup:\n\techo hi\n',
      'no such target': 'other:\n\techo hi\n',
      cycle: 'setup:\n\tmake a\na:\n\tmake b\nb:\n\tmake a\n',
    };

    const caseEntries = Object.entries(cases);

    for (const [name, makefile] of caseEntries) {
      const root = createProject({
        files: {
          Makefile: makefile,
          'package.json': JSON.stringify({ scripts: { prepare: 'make setup' } }),
        },
      });
      const found = CloneChecks.checkPrepareScript(context(root));

      expect([name, found.length]).toEqual([name, 1]);
      expect(found[0]?.message).toContain('runs make setup');
      expect(found[0]?.message).toContain('keep the rest of the script');
      expect(found[0]?.message).not.toContain('set "prepare"');
    }
  });

  test('the old name in the install script is called out with the script to use; a script that has both forms is quiet', () => {
    const old = createProject({
      files: {
        'package.json': JSON.stringify({
          scripts: { prepare: `${OLD_SYNC} --quiet < /dev/null; exit 0` },
        }),
      },
    });
    const found = CloneChecks.checkPrepareScript(context(old));

    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('the old `sync` name');
    expect(found[0]?.message).toContain('vulcan project sync --quiet');

    const both = createProject({
      files: {
        'package.json': JSON.stringify({
          scripts: {
            prepare: `${OLD_SYNC} --quiet`,
            postinstall: 'bun node_modules/.bin/vulcan project sync --quiet',
          },
        }),
      },
    });

    expect(CloneChecks.checkPrepareScript(context(both))).toEqual([]);
  });

  test('a prepare that runs another script of the package is followed: bun run, npm run, yarn, two levels, make behind it; a script that never reaches sync keeps the note', () => {
    const sync = 'bun node_modules/.bin/vulcan project sync --quiet';

    const check = (scripts: Record<string, string>, files: Record<string, string> = {}) => {
      return CloneChecks.checkPrepareScript(
        context(
          createProject({ files: { 'package.json': JSON.stringify({ scripts }), ...files } }),
        ),
      );
    };

    expect(check({ prepare: 'bun run setup', setup: sync })).toEqual([]);
    expect(check({ prepare: 'npm run setup', setup: `echo hi && ${sync}` })).toEqual([]);
    expect(check({ prepare: 'yarn setup', setup: sync })).toEqual([]);
    expect(check({ prepare: 'bun run a', a: 'bun run b', b: sync })).toEqual([]);
    expect(
      check(
        { prepare: 'bun run setup', setup: 'make hooks' },
        { Makefile: 'hooks:\n\tbun node_modules/.bin/vulcan project sync\n' },
      ),
    ).toEqual([]);
    expect(check({ prepare: 'bun run --silent setup', setup: sync })).toEqual([]);
    expect(check({ prepare: 'npm run -s setup', setup: sync })).toEqual([]);
    expect(check({ prepare: 'bun run setup', setup: 'echo nothing' })).toHaveLength(1);
    expect(check({ prepare: 'bun run missing' })).toHaveLength(1);
    expect(check({ prepare: 'bun run a', a: 'bun run b', b: 'bun run a' })).toHaveLength(1);
  });

  test('git tracking .claude/settings.json is a warning with the git command; untracked is quiet', () => {
    const tracked = createProject({ files: { '.claude/settings.json': '{}\n' } });
    const untracked = createProject({ files: { '.claude/settings.json': '{}\n' } });

    for (const root of [tracked, untracked]) {
      Bun.spawnSync(['git', 'init', '-q'], { cwd: root });
    }

    Bun.spawnSync(['git', 'add', '-f', '.claude/settings.json'], { cwd: tracked });

    const found = CloneChecks.checkClaudeSettingsTracked(context(tracked));

    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('git rm --cached .claude/settings.json');
    expect(CloneChecks.checkClaudeSettingsTracked(context(untracked))).toEqual([]);
  });
});
