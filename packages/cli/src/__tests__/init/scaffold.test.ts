import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProjectLayout, VULCAN_VERSION } from '../../common/index.ts';
import { createFakeCommand } from '../helpers/fake-command.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const STYLED_PACKAGE =
  '{ "name": "demo", "devDependencies": { "@venizia/dev-configs": "0.3.1-0" } }';

/** Tests never run a real install. */
const NO_INSTALL = { VULCAN_NO_INSTALL: '1' };

/** What init asks `bun add` for here: the tag follows the version of this CLI. */
const STYLE_SPEC = ProjectLayout.styleSpecOf({ version: VULCAN_VERSION });

const SCAFFOLD = [
  'AGENTS.md',
  '.configs/vulcan.config.mts',
  '.configs/linters/lint.toml',
  '.configs/formatters/fmt.toml',
  '.agents/rules/README.md',
  '.agents/knowledge/index.md',
  'Makefile',
];

describe('vulcan project init', () => {
  test('an empty project gets the whole layer, mts config by default', () => {
    const root = createProject({ files: { 'package.json': STYLED_PACKAGE } });

    expect(runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL }).code).toBe(0);

    for (const path of SCAFFOLD) {
      expect(existsSync(join(root, path))).toBe(true);
    }

    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toContain('How to work in demo');
    expect(readFileSync(join(root, 'Makefile'), 'utf8')).toContain(
      'include node_modules/@venizia/vulcan/base/make/vulcan.mk',
    );
    expect(readFileSync(join(root, '.configs/linters/lint.toml'), 'utf8')).toContain(
      '@venizia/dev-configs',
    );
  });

  test('the format settings are .configs/formatters/fmt.toml, and bunfig.toml holds no [fmt]', () => {
    const root = createProject({ files: { 'package.json': STYLED_PACKAGE } });

    runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    const fmt = readFileSync(join(root, '.configs/formatters/fmt.toml'), 'utf8').split('\n');

    expect(fmt).toContain('[fmt]');
    expect(fmt).toContain('flavor = "oxfmt"');
    expect(fmt.join('\n')).toContain(
      '[fmt.sortImports]\nnewlinesBetween = false\ngroups = [\n  [\n    "subpath",\n    "internal",\n  ],\n  [\n    "builtin",\n    "external",\n  ],\n  [\n    "parent",\n    "sibling",\n    "index",\n  ],\n  "unknown",\n]\n',
    );
    expect(readFileSync(join(root, 'bunfig.toml'), 'utf8')).not.toContain('[fmt]');
  });

  test('the lint.toml names the preset of the shared style, and no ESLint or oxlint config is written', () => {
    const root = createProject({ files: { 'package.json': STYLED_PACKAGE } });

    runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    const lint = readFileSync(join(root, '.configs/linters/lint.toml'), 'utf8').split('\n');

    expect(lint).toContain('[lint]');
    expect(lint).toContain('ignorePatterns = ["**/*.d.ts"]');
    expect(
      lint.some((line) => {
        return line.startsWith('config = ') && line.includes('@venizia/dev-configs');
      }),
    ).toBe(true);
    expect(existsSync(join(root, '.configs/lints'))).toBe(false);
  });

  test('a workspaces root is told the fmt script only: it has no lint.toml', () => {
    const root = createProject({
      files: { 'package.json': '{ "name": "demo", "workspaces": ["apps/*"] }' },
    });
    const { stderr } = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    expect(stderr).toContain('"fmt": "bun --config=.configs/formatters/fmt.toml fmt --no-script"');
    expect(stderr).not.toContain('"lint"');
    expect(stderr).not.toContain('lint:fix');
  });

  test('a script the project already has is not listed again', () => {
    const root = createProject({
      files: {
        'package.json': JSON.stringify({ name: 'demo', scripts: { fmt: 'x', 'lint:fix': 'x' } }),
      },
    });
    const { stderr } = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    expect(stderr).toContain('"lint": "bun --config=.configs/linters/lint.toml lint --no-script"');
    expect(stderr).not.toContain('"fmt"');
    expect(stderr).not.toContain('"lint:fix"');
  });

  test('the scripts to add are listed in what is left to do: init never edits package.json', () => {
    const root = createProject({ files: { 'package.json': STYLED_PACKAGE } });
    const { stderr } = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    expect(stderr).toContain('bun --config=.configs/linters/lint.toml lint --no-script');
    expect(stderr).toContain('bun --config=.configs/formatters/fmt.toml fmt --no-script');
  });

  test('the lint:fix script leaves arrow-body-style out: its fix drops type operators', () => {
    const root = createProject({ files: { 'package.json': STYLED_PACKAGE } });
    const { stderr } = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    expect(stderr).toContain(
      '"lint:fix": "bun --config=.configs/linters/lint.toml lint --no-script --fix --rule=arrow-body-style:off"',
    );
  });

  test('a root .dockerignore is created when there is none, and reported', () => {
    const root = createProject({ files: { 'package.json': STYLED_PACKAGE } });
    const result = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    expect(result.stderr).toContain('created  .dockerignore');

    const lines = readFileSync(join(root, '.dockerignore'), 'utf8').split('\n');

    expect(lines).toContain('**/node_modules');
    expect(lines).toContain('.git');
    expect(lines).toContain('.cursor/mcp.json');
    expect(lines).not.toContain('bun.lock');

    const secrets = ['**/.env', '**/.env.*', '!**/.env.example'].map((line) => {
      return lines.indexOf(line);
    });

    expect(
      secrets.every((index) => {
        return index > 0;
      }),
    ).toBe(true);
    expect(secrets).toEqual(
      [...secrets].sort((a, b) => {
        return a - b;
      }),
    );
  });

  test('a root bunfig.toml with telemetry off is created when there is none, and reported', () => {
    const root = createProject({ files: { 'package.json': STYLED_PACKAGE } });
    const result = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });
    const text = readFileSync(join(root, 'bunfig.toml'), 'utf8');

    expect(result.stderr).toContain('created  bunfig.toml');
    expect(text.split('\n')).toContain('telemetry = false');
    expect(text).not.toContain('[fmt]');
    // No release-age gate: it fails a fresh install whose floors are the latest versions.
    expect(text).not.toContain('minimumReleaseAge');
  });

  test('an existing bunfig.toml is kept byte for byte and reported, and sync leaves it alone', () => {
    const root = createProject({
      files: { 'package.json': STYLED_PACKAGE, 'bunfig.toml': '[install]\nexact = true\n' },
    });
    const result = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    expect(result.stderr).toContain('kept     bunfig.toml');
    expect(readFileSync(join(root, 'bunfig.toml'), 'utf8')).toBe('[install]\nexact = true\n');

    runCli({ args: ['project', 'sync', '--agents', 'omp'], cwd: root, env: NO_INSTALL });

    expect(readFileSync(join(root, 'bunfig.toml'), 'utf8')).toBe('[install]\nexact = true\n');
  });

  test('an existing .dockerignore is kept byte for byte and reported', () => {
    const root = createProject({
      files: { 'package.json': STYLED_PACKAGE, '.dockerignore': 'mine\n' },
    });
    const result = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    expect(result.stderr).toContain('kept     .dockerignore');
    expect(readFileSync(join(root, '.dockerignore'), 'utf8')).toBe('mine\n');
  });

  test('the config is always .mts: --config is an unknown argument, and nothing is written', () => {
    const root = createProject({ files: { 'package.json': STYLED_PACKAGE } });
    const result = runCli({
      args: ['project', 'init', '--config', 'ts'],
      cwd: root,
      env: NO_INSTALL,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("vulcan project init: unknown argument '--config'");
    expect(existsSync(join(root, 'AGENTS.md'))).toBe(false);
  });

  test('never overwrites: existing files are kept, and the missing include is printed', () => {
    const root = createProject({
      files: {
        'package.json': STYLED_PACKAGE,
        'AGENTS.md': '# mine\n',
        Makefile: 'build:\n\t@echo\n',
      },
    });
    const result = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toBe('# mine\n');
    expect(readFileSync(join(root, 'Makefile'), 'utf8')).toBe('build:\n\t@echo\n');
    expect(result.stderr).toContain('include node_modules/@venizia/vulcan/base/make/vulcan.mk');
  });

  test('a .mjs config is no config: init writes the .mts one beside it', () => {
    const root = createProject({
      files: {
        'package.json': STYLED_PACKAGE,
        '.configs/vulcan.config.mjs': 'export default {};\n',
      },
    });

    runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });
    expect(existsSync(join(root, '.configs/vulcan.config.mts'))).toBe(true);
  });

  test('missing .gitignore entries are written, existing lines kept', () => {
    const root = createProject({
      files: { '.gitignore': 'node_modules/\n', 'package.json': STYLED_PACKAGE },
    });

    runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toBe(
      'node_modules/\nCLAUDE.md\nCLAUDE.*.md\n.claude/\n.agents/plans\n.agents/local/\n.agents/tmp/\n**/.env\n**/.env.*\n!**/.env.example\n',
    );
  });

  describe('a .gitignore that already has .env rules', () => {
    const ignored = (opts: { root: string; name: string }): boolean => {
      return (
        Bun.spawnSync(['git', 'check-ignore', '-q', '--no-index', opts.name], { cwd: opts.root })
          .exitCode === 0
      );
    };

    const initialised = (gitignore: string): { root: string; stderr: string } => {
      const root = createProject({
        files: { '.gitignore': gitignore, 'package.json': STYLED_PACKAGE },
      });
      const result = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

      Bun.spawnSync(['git', 'init', '-q'], { cwd: root });

      return { root, stderr: result.stderr };
    };

    test("the user's own negations survive: the secret block is not appended after them", () => {
      const { root, stderr } = initialised('.env*\n!.env.development\n!.env.test\n');
      const text = readFileSync(join(root, '.gitignore'), 'utf8');

      expect(text.startsWith('.env*\n!.env.development\n!.env.test\n')).toBe(true);
      expect(text).not.toContain('**/.env');
      expect(ignored({ root, name: '.env' })).toBe(true);
      expect(ignored({ root, name: '.env.local' })).toBe(true);
      expect(ignored({ root, name: '.env.development' })).toBe(false);
      expect(ignored({ root, name: '.env.test' })).toBe(false);
      expect(text).toContain('.agents/local/');
      expect(stderr).toContain('.gitignore has .env rules of its own and was left as it is');
    });

    test('a project that keeps .env.example in its own way is not made to ignore it', () => {
      const { root } = initialised('node_modules/\n!**/.env.example\n');

      expect(ignored({ root, name: '.env.example' })).toBe(false);
      expect(readFileSync(join(root, '.gitignore'), 'utf8')).not.toContain('**/.env.*');
    });

    test('a comment that mentions .env is not a rule: the block is written', () => {
      const { root, stderr } = initialised('# keep .env files out\nnode_modules/\n');

      expect(readFileSync(join(root, '.gitignore'), 'utf8')).toContain('**/.env.*');
      expect(ignored({ root, name: '.env.local' })).toBe(true);
      expect(stderr).not.toContain('has .env rules of its own');
    });
  });

  test('a .gitignore without a final newline gets one before the new lines', () => {
    const root = createProject({
      files: { '.gitignore': 'node_modules/', 'package.json': STYLED_PACKAGE },
    });

    runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toBe(
      'node_modules/\nCLAUDE.md\nCLAUDE.*.md\n.claude/\n.agents/plans\n.agents/local/\n.agents/tmp/\n**/.env\n**/.env.*\n!**/.env.example\n',
    );
  });

  test('the style package the scaffolded configs name is installed when undeclared, and no lint tool with it', () => {
    const root = createProject({ files: { 'package.json': '{ "name": "demo" }' } });
    const result = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    expect(result.stderr).toContain(`skipped  bun add -d --exact ${STYLE_SPEC}`);
    expect(readFileSync(join(root, 'package.json'), 'utf8')).toBe('{ "name": "demo" }');
  });

  test('the packages to install are listed before the install runs', () => {
    const root = createProject({ files: { 'package.json': '{ "name": "demo" }' } });
    const { stderr } = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });
    const listed = stderr.indexOf(`installing ${STYLE_SPEC}\n`);

    expect(listed).toBeGreaterThan(-1);
    expect(listed).toBeLessThan(stderr.indexOf('skipped  bun add'));
  });

  test('a failed install exits 1, says what to run, and still lists what is left', () => {
    const root = createProject({ files: { 'package.json': '{ "name": "demo" }' } });
    const result = runCli({
      args: ['project', 'init'],
      cwd: root,
      env: { VULCAN_BUN: createFakeCommand({ body: 'echo offline >&2; exit 7' }) },
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      `vulcan project init: 'bun add -d --exact ${STYLE_SPEC}' failed - run it yourself`,
    );
    expect(result.stderr).toContain('left to do:');
    expect(existsSync(join(root, 'AGENTS.md'))).toBe(true);
  });

  test('a directory without package.json is refused before anything is written', () => {
    const root = createProject({ files: {} });
    const result = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('no package.json');
    expect(result.stderr).toContain('bun init');
    expect(existsSync(join(root, 'AGENTS.md'))).toBe(false);
    expect(existsSync(join(root, '.configs'))).toBe(false);
  });

  test('a declared style package is not installed again', () => {
    const root = createProject({
      files: {
        'package.json':
          '{ "name": "demo", "devDependencies": { "@venizia/dev-configs": "0.3.1" } }',
      },
    });
    const result = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    expect(result.stderr).not.toContain('bun add');
  });

  test('a workspaces project installs the style package only', () => {
    const root = createProject({
      files: { 'package.json': '{ "name": "demo", "workspaces": ["apps/*"] }' },
    });
    const result = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    expect(result.stderr).toContain(
      `skipped  bun add -d --exact ${STYLE_SPEC} (VULCAN_NO_INSTALL)`,
    );
  });

  test('ends with a numbered list naming the scaffold marker', () => {
    const root = createProject({ files: { 'package.json': STYLED_PACKAGE } });
    const result = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    expect(result.stderr).toContain('left to do:');
    expect(result.stderr).toContain(
      '1. describe the project in .agents/knowledge/index.md, then delete the vulcan:scaffold line',
    );
    expect(result.stderr).toContain(
      'bun node_modules/.bin/vulcan project sync && bun node_modules/.bin/vulcan project doctor',
    );
  });

  test('init never scaffolds .mcp.json: sync writes it per machine, for the agents that read it', () => {
    const root = createProject({ files: { 'package.json': STYLED_PACKAGE } });
    const result = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    expect(existsSync(join(root, '.mcp.json'))).toBe(false);
    expect(result.stderr).not.toContain('.mcp.json');
  });

  test('an existing .mcp.json is left alone, with no hint about it', () => {
    const mine = '{ "mcpServers": { "other": { "command": "x" } } }\n';
    const root = createProject({ files: { 'package.json': STYLED_PACKAGE, '.mcp.json': mine } });
    const result = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    expect(readFileSync(join(root, '.mcp.json'), 'utf8')).toBe(mine);
    expect(result.stderr).not.toContain('.mcp.json');
    expect(result.stderr).not.toContain('the atlas server');
  });

  test('the Makefile explains itself when vulcan.mk is missing: a shipped target says to install first, the project own targets still run', () => {
    const root = createProject({ files: { 'package.json': STYLED_PACKAGE } });

    runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });
    writeFileSync(
      join(root, 'Makefile'),
      `${readFileSync(join(root, 'Makefile'), 'utf8')}\ninstall:\n\t@echo installing\n`,
    );

    // Under `make test` the parent's MAKEFLAGS would make the child print "Entering directory".
    const env = { ...process.env, MAKEFLAGS: '', MAKELEVEL: '', MFLAGS: '' };

    const make = (target: string) => {
      return Bun.spawnSync(['make', '--no-print-directory', target], {
        cwd: root,
        env,
        stderr: 'pipe',
        stdout: 'pipe',
      });
    };

    const shipped = make('okf-check-strict');
    const own = make('install');

    expect(shipped.exitCode).not.toBe(0);
    expect(shipped.stderr.toString()).toContain("run 'make install' (bun install) first");
    expect(shipped.stderr.toString()).not.toContain('No rule to make target');
    expect(own.exitCode).toBe(0);
    expect(own.stdout.toString()).toBe('installing\n');
    expect(own.stderr.toString()).toBe('');
  });

  test('a workspaces project keeps its lint configs per app: none is written at the root', () => {
    const root = createProject({
      files: { 'package.json': '{ "name": "demo", "workspaces": ["apps/*"] }' },
    });
    const result = runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });

    expect(existsSync(join(root, '.configs/linters'))).toBe(false);
    expect(existsSync(join(root, '.configs/formatters/fmt.toml'))).toBe(true);

    expect(existsSync(join(root, '.configs/vulcan.config.mts'))).toBe(true);
    expect(result.stderr).toContain('skipped');
    expect(result.stderr).toContain('per app');
  });

  test('the object form of workspaces counts too', () => {
    const root = createProject({
      files: { 'package.json': '{ "name": "demo", "workspaces": { "packages": ["apps/*"] } }' },
    });

    runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });
    expect(existsSync(join(root, '.configs/linters/lint.toml'))).toBe(false);
  });

  test('init, then sync: doctor names what is left to fill in, and is green once it is', () => {
    const root = createProject({ files: { 'package.json': STYLED_PACKAGE } });

    runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });
    runCli({ args: ['project', 'sync'], cwd: root });
    const raw = runCli({ args: ['project', 'doctor'], cwd: root });

    expect(raw.code).toBe(1);
    expect(raw.stderr).toContain('[scaffold] .agents/knowledge/index.md');

    const index = join(root, '.agents/knowledge/index.md');

    writeFileSync(
      index,
      readFileSync(index, 'utf8')
        .split('\n')
        .filter((line) => {
          return !line.includes('vulcan:scaffold');
        })
        .join('\n'),
    );
    const filled = runCli({ args: ['project', 'doctor'], cwd: root });

    expect(filled.stderr).toContain('vulcan project doctor: OK');
    expect(filled.code).toBe(0);
  });

  test('the scaffolded knowledge bundle is OKF v0.2 conformant', () => {
    const root = createProject({ files: { 'package.json': STYLED_PACKAGE } });

    runCli({ args: ['project', 'init'], cwd: root, env: NO_INSTALL });
    const check = runCli({ args: ['okf', 'check'], cwd: root });

    expect(check.code).toBe(0);
    expect(check.stdout).toContain('OKF v0.2');
  });
});
