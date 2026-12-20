import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LocalChoice } from '../../agents/index.ts';
import { ProjectLayout, VULCAN_VERSION } from '../../common/index.ts';
import { DoctorChecks, DoctorRunner, Makefile } from '../../doctor/index.ts';
import { ProjectScaffold } from '../../init/index.ts';
import { initRepo } from '../helpers/git-repo.helper.ts';
import { isolateOwnerReplySwitch } from '../helpers/owner-reply-env.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';
import { CapturedStderr } from '../helpers/stderr.helper.ts';

let stderr: CapturedStderr;

beforeEach(() => {
  stderr = CapturedStderr.start();
});

afterAll(removeProjects);

isolateOwnerReplySwitch();

const MAKE_INCLUDE = 'include node_modules/@venizia/vulcan/base/make/vulcan.mk\n';

/** What `init` writes: `bun lint` and `bun fmt` read these two files. */
const LINT_CONFIGS = {
  '.configs/linters/lint.toml': ProjectScaffold.renderTemplate({
    template: 'lint.toml',
    name: 'demo',
  }),
};

const FMT_CONFIG = ProjectScaffold.renderTemplate({ template: 'fmt.toml', name: 'demo' });

/** The layout before `bun lint`: oxlint and ESLint configs, and `[fmt]` in bunfig.toml. */
const OLD_BUNFIG = [
  'telemetry = false',
  '',
  '[fmt]',
  'printWidth = 100',
  'singleQuote = true',
  'arrowParens = "always"',
  'flavor = "oxfmt"',
  '',
].join('\n');

const FMT_SCRIPT = 'bun --config=.configs/formatters/fmt.toml fmt --no-script';

const LINT_SCRIPT = 'bun --config=.configs/linters/lint.toml lint --no-script';

/** A root manifest whose scripts hand both configs to Bun. */
const SCRIPTED_PACKAGE = JSON.stringify({
  name: 'demo',
  workspaces: ['services/*'],
  scripts: { fmt: FMT_SCRIPT, lint: LINT_SCRIPT },
  devDependencies: { '@venizia/dev-configs': '0.3.1-0' },
});

const OLD_LINT_CONFIGS = {
  '.configs/lints/oxlint.config.mts':
    "import { defineConfig } from 'oxlint';\nimport { oxlintConfigs } from '@venizia/dev-configs/linters';\n\nexport default defineConfig(oxlintConfigs);\n",
  '.configs/lints/eslint.config.mjs':
    "import { namingConventionConfigs } from '@venizia/dev-configs/linters';\n\nexport default namingConventionConfigs;\n",
};

const CONFORMANT: Record<string, string> = {
  '.configs/vulcan.config.mts':
    "export default { agent: { rules: { 'V-W02-001': 'read-only' } } };\n",
  'package.json': '{ "name": "demo", "devDependencies": { "@venizia/dev-configs": "0.3.1-0" } }',
  'AGENTS.md': '# x\n',
  '.agents/rules/README.md': '# Rules\n',
  '.agents/knowledge/index.md': '# k\n',
  Makefile: `${MAKE_INCLUDE}\nbuild:\n\t@echo build\n`,
  '.mcp.json':
    '{ "mcpServers": { "atlas": { "command": "bun", "args": ["node_modules/.bin/vulcan", "atlas", "mcp", "--root", "."] } } }\n',
  '.configs/formatters/fmt.toml': FMT_CONFIG,
  ...LINT_CONFIGS,
};

const createSyncedProject = (opts: { files: Record<string, string> }): string => {
  const root = createProject({ files: opts.files });

  runCli({ args: ['project', 'sync'], cwd: root });

  return root;
};

/** The project keeps its own rules in the old file of tables: the files of these tests, whose own finding is the old layout. */
const { '.agents/rules/README.md': _readme, ...WITHOUT_TREE } = CONFORMANT;

const OLD_LAYOUT = WITHOUT_TREE;

/** The checks, apart from the old layout every project of OLD_LAYOUT has. */
const runChecksOfRules = async (opts: { root: string }) => {
  const violations = await DoctorRunner.runChecks({ root: opts.root });

  return violations.filter((violation) => {
    return !(violation.check === DoctorChecks.LAYOUT && violation.file === '.agents/rules.md');
  });
};

const findChecks = async (opts: { root: string }): Promise<string[]> => {
  const violations = await runChecksOfRules({ root: opts.root });

  return violations.map((violation) => {
    return violation.check;
  });
};

/** Registered last: it fails on an unclaimed line, and a failing hook skips the hooks after it. */
afterEach(() => {
  stderr.restore();
});

describe('doctor', () => {
  test('a conformant, synced project has no violations and exits 0', async () => {
    const root = createSyncedProject({ files: CONFORMANT });

    const result2 = await DoctorRunner.runChecks({ root });
    expect(result2).toEqual([]);
    const result = runCli({ args: ['project', 'doctor'], cwd: root });

    expect(result.code).toBe(0);
    expect(result.stderr).toContain('vulcan project doctor: OK');
  }, 30_000);

  test('no config: a config violation, exit 1, no stack trace', () => {
    const result = runCli({ args: ['project', 'doctor'], cwd: createProject({ files: {} }) });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('no .configs/vulcan.config.mts found');
    expect(result.stderr).not.toContain('    at ');
  });

  test('a package name with a capital letter: a config violation that names it, exit 1', () => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts':
          "export default { project: { packages: [{ dir: 'kernel', name: '@Acme/Kernel' }] } };\n",
      },
    });
    const result = runCli({ args: ['project', 'doctor'], cwd: root });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("package name '@Acme/Kernel' is not an npm package name");
    expect(result.stderr).not.toContain('    at ');
  });

  test('a missing AGENTS.md, rules file or knowledge bundle', async () => {
    const withoutAgents = Object.fromEntries(
      Object.entries(CONFORMANT).filter(([path]) => {
        return path !== 'AGENTS.md';
      }),
    );

    const result = await findChecks({ root: createSyncedProject({ files: withoutAgents }) });
    expect(result).toContain(DoctorChecks.LAYOUT);
  });

  test('the old file of rules fails with the codemod that moves it, and the tree passes', async () => {
    const old = createSyncedProject({
      files: { ...OLD_LAYOUT, '.agents/rules.md': '| ID | Rule |\n|---|---|\n' },
    });
    const tree = createSyncedProject({
      files: {
        ...CONFORMANT,
        '.agents/rules/write/general/W-09.md':
          '---\nid: W-09\ntitle: "x"\ndescription: "x"\ngroup: write\ntopic: general\n---\n\n# x\n\nStay.\n',
      },
    });
    const oldFound = await DoctorRunner.runChecks({ root: old });
    const treeChecks = await findChecks({ root: tree });
    const treeFound = await DoctorRunner.runChecks({ root: tree });

    expect(
      oldFound
        .map((item) => {
          return item.message;
        })
        .join('\n'),
    ).toContain('config codemod rules-tree --write');
    expect(treeChecks).toEqual([]);
    expect(treeFound).toEqual([]);
  });

  test('a project rule in the base namespace V-', async () => {
    const root = createSyncedProject({
      files: { ...OLD_LAYOUT, '.agents/rules.md': '| V-W-99 | mine | SOFT |\n' },
    });

    const result = await findChecks({ root });
    expect(result).toEqual([DoctorChecks.RULE_IDS]);
  });

  test('Extends V-Z-99: the base carries no such rule', () => {
    const root = createSyncedProject({
      files: {
        ...OLD_LAYOUT,
        '.agents/rules.md': '| **W-06** | **Extends V-W00-001 and V-Z-99.** stay | SOFT |\n',
      },
    });
    const result = runCli({ args: ['project', 'doctor'], cwd: root });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      `[${DoctorChecks.RULE_IDS}] .agents/rules.md: V-Z-99 is not a base rule`,
    );
    expect(result.stderr).not.toContain('V-W00-001');
  });

  test('a rule of a pack the project did not turn on says which pack holds it; with the pack on, it is known', async () => {
    const rules = '| **C-30** | **Extends V-C09-001.** mine | SOFT |\n';
    const off = createSyncedProject({ files: { ...OLD_LAYOUT, '.agents/rules.md': rules } });
    const on = createSyncedProject({
      files: {
        ...CONFORMANT,
        '.configs/vulcan.config.mts':
          "export default { agent: { rules: { 'V-W02-001': 'read-only' }, packs: ['venizia'] } };\n",
        '.agents/rules.md': rules,
      },
    });

    const result = await runChecksOfRules({ root: off });
    expect(
      result.map((item) => {
        return item.message;
      }),
    ).toEqual(["V-C09-001 is in the venizia pack - add 'venizia' to agent.packs in the config"]);
    const result2 = await findChecks({ root: on });
    expect(result2).toEqual([]);
  });

  test('a V- ID the base does not carry, extended or in a first cell', async () => {
    const root = createSyncedProject({
      files: {
        ...OLD_LAYOUT,
        '.agents/rules.md':
          '| **C-03** | **Extends V-C-03.** mine | SOFT |\n| V-W-05 | x | SOFT |\n',
      },
    });
    const violations = await runChecksOfRules({ root });

    expect(
      violations.map((violation) => {
        return violation.message;
      }),
    ).toEqual([
      'V-C-03 is not a base rule - give the extension a bare ID',
      'V-W-05 is not a base rule - give the extension a bare ID',
    ]);
  });

  test("a downstream project's form: bold bare IDs define, V- IDs the base carries are references", async () => {
    const markdown = [
      '| ID | Rule |',
      '|---|---|',
      '| **W-00** | **Extends V-W02-001 (slot `read-only`).** mine |',
      '| **S-01** | **Extends V-S03-001 and V-S03-002.** mine |',
      '| V-W01-001, V-W01-002 | the guard-writes hook asks |',
      '| **V-C08-001** | quoted from the base |',
    ].join('\n');
    const root = createSyncedProject({ files: { ...OLD_LAYOUT, '.agents/rules.md': markdown } });

    const result = await findChecks({ root });
    expect(result).toEqual([]);
  });

  test("bare W/S/P/B/C IDs are the project's own: they never collide with the base", async () => {
    const rows = ['W-01', 'W-02', 'S-05', 'P-03', 'B-02', 'C-18'].map((id) => {
      return `| ${id} | mine | SOFT |`;
    });
    const root = createSyncedProject({
      files: { ...OLD_LAYOUT, '.agents/rules.md': `${rows.join('\n')}\n` },
    });

    const result = await findChecks({ root });
    expect(result).toEqual([]);
  });

  test('a config keyed by a bare slot ID is no slot choice: only the V- slot IDs take one', () => {
    const root = createProject({
      files: {
        ...CONFORMANT,
        '.configs/vulcan.config.mts':
          "export default { agent: { rules: { 'W-01': 'read-only' } } };\n",
      },
    });

    expect(runCli({ args: ['project', 'doctor'], cwd: root }).stderr).toContain(
      'W-01 is not a slot - only V-W02-001 take a choice',
    );
  });

  test('a slot choice keyed by the earlier ID is read as the current one, and doctor warns once', async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        '.configs/vulcan.config.mts':
          "export default { agent: { rules: { 'V-W-01': 'read-only' } } };\n",
      },
    });

    const checks = await findChecks({ root });

    expect(checks).toEqual([]);

    const warnings = await DoctorRunner.runWarnings({ root });

    expect(
      warnings
        .filter((warning) => {
          return warning.check === DoctorChecks.RULE_IDS;
        })
        .map((warning) => {
          return warning.message;
        }),
    ).toEqual(['rules: V-W-01 is now V-W02-001 - write the new ID']);
  });

  test('a missing slot choice', async () => {
    const root = createSyncedProject({
      files: { ...CONFORMANT, '.configs/vulcan.config.mts': 'export default {};\n' },
    });

    const result = await findChecks({ root });
    expect(result).toContain(DoctorChecks.RULE_SLOTS);
  });

  test('an unknown slot option', async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        '.configs/vulcan.config.mts':
          "export default { agent: { rules: { 'V-W02-001': 'sometimes' } } };\n",
      },
    });

    const result = await findChecks({ root });
    expect(result).toContain(DoctorChecks.RULE_SLOTS);
  });

  test('a choice for an ID that is not a slot', async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        '.configs/vulcan.config.mts':
          "export default { agent: { rules: { 'V-W02-001': 'read-only', 'V-P01-001': 'x' } } };\n",
      },
    });

    const result = await findChecks({ root });
    expect(result).toEqual([DoctorChecks.RULE_SLOTS]);
  });

  test('a project skill shadowing a shipped skill', async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        '.agents/skills/vulz-research/SKILL.md': '---\nname: vulz-research\n---\n',
      },
    });

    const result = await findChecks({ root });
    expect(result).toContain(DoctorChecks.SKILLS);
  });

  test('a Makefile without the include', async () => {
    const root = createSyncedProject({ files: { ...CONFORMANT, Makefile: 'build:\n\t@echo\n' } });

    const result = await findChecks({ root });
    expect(result).toEqual([DoctorChecks.MAKE]);
  });

  test('a Makefile redefining a shipped target', async () => {
    const root = createSyncedProject({
      files: { ...CONFORMANT, Makefile: `${MAKE_INCLUDE}okf-check:\n\t@echo mine\n` },
    });

    const result = await findChecks({ root });
    expect(result).toEqual([DoctorChecks.MAKE]);
  });

  test('a shipped target redefined in an included make/*.mk is found, and named by its file', () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        Makefile: `${MAKE_INCLUDE}include make/*.mk\n`,
        'make/knowledge.mk': 'okf-check:\n\t@echo mine\nproject-only:\n\t@echo fine\n',
      },
    });
    const result = runCli({ args: ['project', 'doctor'], cwd: root });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      `[${DoctorChecks.MAKE}] make/knowledge.mk: 'okf-check' is a shipped target`,
    );
    expect(result.stderr).not.toContain('project-only');
  });

  test('the shipped vulcan.mk include is never read as project targets', async () => {
    const root = createSyncedProject({
      files: { ...CONFORMANT, Makefile: `${MAKE_INCLUDE}include make/*.mk\n` },
    });

    const result = await findChecks({ root });
    expect(result).toEqual([]);
  });

  test('never synced: one adapters violation, and the missing manifest (a project that publishes nothing has no descriptor)', async () => {
    const root = createProject({ files: CONFORMANT });

    initRepo({ cwd: root });

    const result = await findChecks({ root });
    expect(result).toEqual([DoctorChecks.ADAPTERS, DoctorChecks.MANIFEST]);
    // Outside a repository there is nothing to track: the project publishes nothing, so only the local manifest is missing.
    const outside = await findChecks({ root: createProject({ files: CONFORMANT }) });
    expect(outside).toEqual([DoctorChecks.ADAPTERS, DoctorChecks.MANIFEST]);
  });

  test('a .git that git cannot read: the descriptor is kept, so it is missing too', async () => {
    const root = createProject({ files: CONFORMANT });

    mkdirSync(join(root, '.git'));

    const result = await findChecks({ root });
    expect(result).toEqual([
      DoctorChecks.ADAPTERS,
      DoctorChecks.MANIFEST,
      DoctorChecks.MANIFEST,
      DoctorChecks.MANIFEST,
    ]);
  });

  test('a hand-written CLAUDE.md', async () => {
    const root = createSyncedProject({ files: { ...CONFORMANT, 'CLAUDE.md': '# mine\n' } });

    const result = await findChecks({ root });
    expect(result).toEqual([DoctorChecks.ADAPTERS]);
  });

  test('an invalid .claude/settings.json', async () => {
    const root = createSyncedProject({ files: CONFORMANT });

    writeFileSync(join(root, '.claude', 'settings.json'), '{ nope');
    const result = await findChecks({ root });
    expect(result).toEqual([DoctorChecks.ADAPTERS]);

    stderr.claim({ parts: ['[readSettingsFile] ', '/.claude/settings.json | JSON Parse error'] });
  });

  test('no @venizia/dev-configs devDependency', async () => {
    const root = createSyncedProject({
      files: { ...CONFORMANT, 'package.json': '{ "name": "demo" }' },
    });

    const result = await findChecks({ root });
    expect(result).toEqual([DoctorChecks.STYLE]);
  });

  test('the message names the style package the way init installs it', async () => {
    const root = createSyncedProject({
      files: { ...CONFORMANT, 'package.json': '{ "name": "demo" }' },
    });
    const [violation] = await runChecksOfRules({ root });

    expect(violation?.message).toContain(
      `add ${ProjectLayout.styleSpecOf({ version: VULCAN_VERSION })} as a devDependency`,
    );
  });

  test('a lint config that does not build on the shared one', async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        '.configs/lints/oxlint.config.mts': 'export default { agent: { rules: {} } };\n',
      },
    });

    const result = await findChecks({ root });
    expect(result).toEqual([DoctorChecks.STYLE]);
  });

  test('a lint config left directly in .configs/ is not read by the style check', async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        '.configs/oxlint.config.mts':
          "import { defineConfig } from 'oxlint';\nimport { oxlintConfigs } from '@venizia/dev-configs/linters';\n\nexport default defineConfig(oxlintConfigs);\n",
      },
    });
    const violations = await DoctorRunner.runChecks({ root });

    expect(
      violations.filter((violation) => {
        return violation.file === '.configs/oxlint.config.mts';
      }),
    ).toEqual([]);
  });

  test('a lint config under lints/ is where the style check looks', async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        '.configs/lints/eslint.config.mjs': 'export default [];\n',
      },
    });

    const result = await findChecks({ root });
    expect(result).toEqual([DoctorChecks.STYLE]);
  });

  test('a lint.toml under linters/ is where the style check looks', async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        '.configs/linters/lint.toml': '[lint]\nconfig = "oxlint.config.ts"\n',
      },
    });

    const result = await findChecks({ root });
    expect(result).toEqual([DoctorChecks.STYLE]);
  });

  test('a lint.toml whose config is a project file that imports the shared style passes', async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        '.configs/linters/lint.toml': '[lint]\nconfig = ".configs/linters/oxlint.config.ts"\n',
        '.configs/linters/oxlint.config.ts':
          "import { oxlintConfigs } from '@venizia/dev-configs/linters';\n\nexport default oxlintConfigs;\n",
      },
    });

    const result = await findChecks({ root });
    expect(result).toEqual([]);
  });

  test('a lint.toml whose config is a project file that does not import it fails', async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        '.configs/linters/lint.toml': '[lint]\nconfig = ".configs/linters/oxlint.config.ts"\n',
        '.configs/linters/oxlint.config.ts': 'export default {};\n',
      },
    });

    const result = await findChecks({ root });
    expect(result).toEqual([DoctorChecks.STYLE]);
  });

  test('a lint.toml and no lint script: one warning', async () => {
    const root = createSyncedProject({ files: CONFORMANT });
    const warnings = await DoctorRunner.runWarnings({ root });

    expect(
      warnings.filter((item) => {
        return item.check === DoctorChecks.STYLE;
      }),
    ).toEqual([
      {
        check: DoctorChecks.STYLE,
        file: 'package.json',
        message: `.configs/linters/lint.toml is here, but no "lint" script hands it to Bun: a bare bun lint uses Bun's defaults and says nothing - add "lint": "${LINT_SCRIPT}"`,
      },
    ]);
  });

  test('a project still on the oxlint and ESLint configs under lints/ passes', async () => {
    const { '.configs/linters/lint.toml': _lint, ...rest } = CONFORMANT;
    const root = createSyncedProject({ files: { ...rest, ...OLD_LINT_CONFIGS } });

    const result = await findChecks({ root });
    expect(result).toEqual([]);
  });

  test('a package lint config is checked too', async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        'packages/app/.configs/lints/oxlint.config.mts': 'export default {};\n',
      },
    });

    const result = await findChecks({ root });
    expect(result).toEqual([DoctorChecks.STYLE]);
  });

  // D9: the style package comes from the package whose .configs/ holds the lint config (a downstream project's shape).
  const PACKAGE_LINT_CONFIGS = Object.fromEntries(
    Object.entries(LINT_CONFIGS).map(([file, text]) => {
      return [join('packages', 'app', file), text];
    }),
  );
  const WITHOUT_ROOT_STYLE = Object.fromEntries(
    Object.entries(CONFORMANT).filter(([file]) => {
      return !(file in LINT_CONFIGS);
    }),
  );

  test('the style package declared by the package that holds the lint configs is enough', async () => {
    const root = createSyncedProject({
      files: {
        ...WITHOUT_ROOT_STYLE,
        'package.json': '{ "name": "demo" }',
        'packages/app/package.json':
          '{ "name": "@demo/app", "devDependencies": { "@venizia/dev-configs": "0.3.1-0" } }',
        ...PACKAGE_LINT_CONFIGS,
      },
    });

    const result = await findChecks({ root });
    expect(result).toEqual([]);
  });

  test('a package lint config whose package and root both lack the style package fails', async () => {
    const root = createSyncedProject({
      files: {
        ...WITHOUT_ROOT_STYLE,
        'package.json': '{ "name": "demo" }',
        'packages/app/package.json': '{ "name": "@demo/app" }',
        ...PACKAGE_LINT_CONFIGS,
      },
    });

    const result = await findChecks({ root });
    expect(result).toEqual([DoctorChecks.STYLE]);
  });

  test('a retired package is still an owner of the style check', async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        '.configs/vulcan.config.mts':
          "export default { project: { packages: [{ dir: 'kit', name: '@demo/kit', path: 'backends/kit', retired: true }] }, agent: { rules: { 'V-W02-001': 'read-only' } } };\n",
        'backends/kit/package.json': '{ "name": "@demo/kit" }',
        'backends/kit/.configs/lints/oxlint.config.mts': 'export default {};\n',
      },
    });
    const violations = await DoctorRunner.runChecks({ root });

    expect(
      violations.map((violation) => {
        return [violation.check, violation.file];
      }),
    ).toEqual([[DoctorChecks.STYLE, 'backends/kit/.configs/lints/oxlint.config.mts']]);
  });

  test("a configured package outside packages/ is an owner too (a downstream project's backends/kit)", async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        '.configs/vulcan.config.mts':
          "export default { project: { packages: [{ dir: 'kit', name: '@demo/kit', path: 'backends/kit' }] }, agent: { rules: { 'V-W02-001': 'read-only' } } };\n",
        'backends/kit/package.json': '{ "name": "@demo/kit" }',
        'backends/kit/.configs/lints/oxlint.config.mts': 'export default {};\n',
      },
    });
    const violations = await DoctorRunner.runChecks({ root });

    expect(
      violations.map((violation) => {
        return [violation.check, violation.file];
      }),
    ).toEqual([[DoctorChecks.STYLE, 'backends/kit/.configs/lints/oxlint.config.mts']]);
  });

  test('every violation goes to stderr with its check and file; nothing to stdout', () => {
    const root = createProject({
      files: { ...OLD_LAYOUT, '.agents/rules.md': '| V-W-99 | mine | SOFT |\n' },
    });
    const result = runCli({ args: ['project', 'doctor'], cwd: root });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`[${DoctorChecks.RULE_IDS}]`);
    expect(result.stderr).toContain('.agents/rules.md');
    expect(result.stdout).toBe('');
  });
});

describe('doctor on a clean checkout', () => {
  test('adapters that were never written are one line with the fix, not one stale line per file', async () => {
    const root = createProject({ files: CONFORMANT });
    const result = await DoctorRunner.runChecks({ root });
    const adapters = result.filter((violation) => {
      return violation.check === DoctorChecks.ADAPTERS;
    });

    expect(adapters).toHaveLength(1);
    expect(adapters[0]?.message).toBe(
      "not synced yet - run 'bun node_modules/.bin/vulcan project sync' (make vulcan-sync) first",
    );
    expect(adapters[0]?.message).not.toContain('stale');
  });

  test('an adapter that exists but differs stays a stale line naming its file', async () => {
    const root = createSyncedProject({ files: CONFORMANT });

    writeFileSync(join(root, '.claude/settings.json'), '{ "permissions": { "allow": ["x"] } }\n');
    const result = await DoctorRunner.runChecks({ root });
    const adapters = result.filter((violation) => {
      return violation.check === DoctorChecks.ADAPTERS;
    });

    expect(
      adapters.map((violation) => {
        return violation.file;
      }),
    ).toContain('.claude/settings.json');
    expect(
      adapters.every((violation) => {
        return !violation.message.includes('not synced yet');
      }),
    ).toBe(true);
  });
});

describe('doctor: the scaffold is filled in', () => {
  const WORKSPACES_PACKAGE =
    '{ "name": "demo", "workspaces": ["apps/*"], "devDependencies": { "@venizia/dev-configs": "0.3.1-0" } }';

  test('a workspaces project that declares no packages fails', async () => {
    const root = createSyncedProject({
      files: { ...CONFORMANT, 'package.json': WORKSPACES_PACKAGE },
    });
    const violations = await DoctorRunner.runChecks({ root });

    expect(
      violations.map((violation) => {
        return violation.check;
      }),
    ).toEqual([DoctorChecks.SCAFFOLD]);
    expect(violations[0]?.message).toContain('packages');
  });

  test('the same project passes once the config lists its packages', async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        'package.json': WORKSPACES_PACKAGE,
        '.configs/vulcan.config.mts':
          "export default { project: { packages: [{ dir: 'api', name: '@demo/api', path: 'apps/api' }] }, agent: { rules: { 'V-W02-001': 'read-only' } } };\n",
      },
    });

    const result = await DoctorRunner.runChecks({ root });
    expect(result).toEqual([]);
  });

  test('a single-package project needs no packages', async () => {
    const result = await DoctorRunner.runChecks({
      root: createSyncedProject({ files: CONFORMANT }),
    });
    expect(result).toEqual([]);
  });

  test('a knowledge index that still carries the scaffold marker fails', async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        '.agents/knowledge/index.md':
          '# k\n\n<!-- vulcan:scaffold - describe the project, then delete this line -->\n',
      },
    });
    const violations = await DoctorRunner.runChecks({ root });

    expect(
      violations.map((violation) => {
        return violation.check;
      }),
    ).toEqual([DoctorChecks.SCAFFOLD]);
    expect(violations[0]?.file).toBe('.agents/knowledge/index.md');
  });
});

describe('doctor: apps', () => {
  test('a layout folder outside workspaces and an app outside every layout folder are violations', async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        'package.json':
          '{ "name": "demo", "workspaces": ["services/*"], "devDependencies": { "@venizia/dev-configs": "0.3.1-0" } }',
        '.configs/vulcan.config.mts':
          "export default { project: { layout: { backend: 'services', frontend: 'web' }, packages: [{ dir: 'core-api', name: 'core-api', path: 'apps/core-api' }] }, agent: { rules: { 'V-W02-001': 'read-only' } } };\n",
      },
    });
    const violations = await DoctorRunner.runChecks({ root });
    const apps = violations
      .filter((violation) => {
        return violation.check === DoctorChecks.APPS;
      })
      .map((violation) => {
        return violation.message;
      });

    expect(apps).toContain("layout.frontend 'web' is not in package.json workspaces - add 'web/*'");
    expect(apps).toContain(
      'package core-api lives at apps/core-api, outside every layout folder (services, web)',
    );
  });

  test('a lib package may live outside every layout folder, if a workspace glob covers it', async () => {
    const files = (opts: { workspaces: string }) => {
      return {
        ...CONFORMANT,
        'package.json': `{ "name": "demo", "workspaces": ${opts.workspaces}, "devDependencies": { "@venizia/dev-configs": "0.3.1-0" } }`,
        '.configs/vulcan.config.mts':
          "export default { project: { layout: { backend: 'services' }, packages: [{ dir: 'merchant', name: '@nx/merchant', path: 'frontends/features/merchant', type: 'lib' }] }, agent: { rules: { 'V-W02-001': 'read-only' } } };\n",
      };
    };

    const covered = createSyncedProject({
      files: files({ workspaces: '["services/*", "frontends/features/*"]' }),
    });
    const uncovered = createSyncedProject({ files: files({ workspaces: '["services/*"]' }) });

    const result = await DoctorRunner.runChecks({ root: covered });
    expect(result).toEqual([]);
    const result2 = await DoctorRunner.runChecks({ root: uncovered });
    expect(
      result2
        .filter((violation) => {
          return violation.check === DoctorChecks.APPS;
        })
        .map((violation) => {
          return violation.message;
        }),
    ).toContain(
      "package merchant lives at frontends/features/merchant, which no workspace glob covers - add 'frontends/features/*' to workspaces",
    );
  });

  test('workspace globs written folder/** or ./folder/* cover the layout folder', async () => {
    for (const globs of [['services/**'], ['./services/*'], ['./services/**']]) {
      const root = createSyncedProject({
        files: {
          ...CONFORMANT,
          'package.json': `{ "name": "demo", "workspaces": ${JSON.stringify(globs)}, "devDependencies": { "@venizia/dev-configs": "0.3.1-0" } }`,
          '.configs/vulcan.config.mts':
            "export default { project: { layout: { backend: 'services' }, packages: [{ dir: 'core-api', name: 'core-api', path: 'services/core-api' }] }, agent: { rules: { 'V-W02-001': 'read-only' } } };\n",
        },
      });

      const result = await DoctorRunner.runChecks({ root });
      expect(result).toEqual([]);
    }
  });

  test('a glob for a different folder still leaves the layout folder uncovered', async () => {
    const root = createSyncedProject({
      files: {
        ...CONFORMANT,
        'package.json':
          '{ "name": "demo", "workspaces": ["./other/**"], "devDependencies": { "@venizia/dev-configs": "0.3.1-0" } }',
        '.configs/vulcan.config.mts':
          "export default { project: { layout: { backend: 'services' } }, agent: { rules: { 'V-W02-001': 'read-only' } } };\n",
      },
    });
    const result = await DoctorRunner.runChecks({ root });
    const apps = result.filter((violation) => {
      return violation.check === DoctorChecks.APPS;
    });

    expect(
      apps.map((violation) => {
        return violation.message;
      }),
    ).toContain("layout.backend 'services' is not in package.json workspaces - add 'services/*'");
  });

  test('a project without a layout is not checked', async () => {
    const result = await findChecks({ root: createSyncedProject({ files: CONFORMANT }) });
    expect(result).not.toContain(DoctorChecks.APPS);
  });
});

describe('doctor: agent-hooks', () => {
  const hooks = (opts: {
    value: Record<string, unknown>;
    agents?: string[];
  }): Record<string, string> => {
    return {
      ...CONFORMANT,
      '.agents/local/profile.json': LocalChoice.render({
        agents: opts.agents ?? ['claude', 'antigravity'],
      }),
      '.agents/hooks.json': JSON.stringify({ ...opts.value, 'vulcan-guards': {} }),
    };
  };

  const found = async (files: Record<string, string>) => {
    const result = await DoctorRunner.runChecks({ root: createSyncedProject({ files }) });

    return result.filter((violation) => {
      return violation.check === DoctorChecks.AGENT_HOOKS;
    });
  };

  const COMMAND = { type: 'command', command: 'true' };

  test('a SessionStart written as a matcher group, which makes agy ignore the whole file, is a violation naming it', async () => {
    const result = await found(
      hooks({ value: { 'my-start': { SessionStart: [{ matcher: '.*', hooks: [COMMAND] }] } } }),
    );

    expect(result).toHaveLength(1);
    expect(result[0]?.file).toBe('.agents/hooks.json');
    expect(result[0]?.message).toContain('my-start');
    expect(result[0]?.message).toContain('SessionStart[0]');
    expect(result[0]?.message).toContain('VULCAN guards do not run');
  });

  test('a flat SessionStart and Stop, a file that is not there and an empty object are clean', async () => {
    const flat = await found(
      hooks({ value: { ok: { SessionStart: [COMMAND], Stop: [COMMAND] } } }),
    );
    const none = await found(CONFORMANT);
    const empty = await found(hooks({ value: {} }));

    expect([flat, none, empty]).toEqual([[], [], []]);
  });

  test('a project that does not use Antigravity is not told about its hooks file', async () => {
    const bad = { 'my-start': { SessionStart: [{ matcher: '.*', hooks: [COMMAND] }] } };

    const result2 = await found(hooks({ value: bad, agents: ['claude'] }));
    expect(result2).toEqual([]);
  });
});

describe('doctor: agents', () => {
  test('a broken local choice file is a violation that says how to fix it', async () => {
    const root = createSyncedProject({
      files: { ...CONFORMANT, '.agents/local/profile.json': '{ nope' },
    });
    const result = await DoctorRunner.runChecks({ root });
    const agents = result.filter((violation) => {
      return violation.check === DoctorChecks.AGENTS;
    });

    expect(agents).toEqual([
      {
        check: DoctorChecks.AGENTS,
        file: '.agents/local/profile.json',
        message:
          '.agents/local/profile.json is not valid JSON - fix it (or move it aside), then run: vulcan project sync --agents <list>',
      },
    ]);
  });

  test('a stored choice that leaves Claude out means no Claude adapters are checked', async () => {
    const root = createProject({
      files: {
        ...CONFORMANT,
        '.agents/local/profile.json': LocalChoice.render({ agents: ['omp'] }),
      },
    });

    runCli({ args: ['project', 'sync'], cwd: root });

    const result = await DoctorRunner.runChecks({ root });
    expect(
      result.map((violation) => {
        return violation.check;
      }),
    ).not.toContain(DoctorChecks.ADAPTERS);
  });
});

describe('Makefile.parseMakeTargets', () => {
  test('reads rule targets; skips recipes, variables, .PHONY and pattern rules', () => {
    const makefile =
      'A := 1\nB ?= 2\n.PHONY: x\nbuild: dep\n\t@echo\nokf-check:\n\techo\n$(T): %-x:\n';

    expect(Makefile.parseMakeTargets({ makefile })).toEqual(['build', 'okf-check']);
  });
});

describe('doctor: bun fmt (warnings)', () => {
  const formatWarnings = async (opts: { root: string }) => {
    const warnings = await DoctorRunner.runWarnings(opts);

    return warnings.filter((item) => {
      return item.check === DoctorChecks.FORMAT;
    });
  };

  const PACKAGES = "[{ dir: 'api', name: 'api', path: 'services/api' }]";

  const project = (opts: { files: Record<string, string | null> }): string => {
    return createSyncedProject({
      files: Object.fromEntries(
        Object.entries({
          ...CONFORMANT,
          'bunfig.toml': OLD_BUNFIG,
          '.configs/formatters/fmt.toml': null,
          'package.json':
            '{ "name": "demo", "workspaces": ["services/*"], "devDependencies": { "@venizia/dev-configs": "0.3.1-0" } }',
          '.configs/vulcan.config.mts': `export default { project: { layout: { backend: 'services' }, packages: ${PACKAGES} }, agent: { rules: { 'V-W02-001': 'read-only' } } };\n`,
          'services/api/package.json': JSON.stringify({ name: 'api', scripts: { lint: 'x' } }),
          ...opts.files,
        }).filter((entry): entry is [string, string] => {
          return entry[1] !== null;
        }),
      ),
    });
  };

  const ADD_SECTION =
    'add a [fmt] table to .configs/formatters/fmt.toml (printWidth = 100, singleQuote = true, arrowParens = "always", flavor = "oxfmt"): without it bun fmt formats with Bun\'s defaults, not the shared style';
  const FLAVOR_ADVICE =
    'without it bun fmt uses its default style when oxfmt is not a dependency, and the output changes';

  test('the old layout passes: [fmt] in a bunfig.toml and no fmt.toml', async () => {
    const result = await formatWarnings({ root: project({ files: {} }) });
    expect(result).toEqual([]);
  });

  test('no bunfig.toml and no fmt.toml: one warning', async () => {
    const root = project({ files: { 'bunfig.toml': null } });

    const result = await formatWarnings({ root });
    expect(result).toEqual([
      {
        check: DoctorChecks.FORMAT,
        file: '.configs/formatters/fmt.toml',
        message: `missing - ${ADD_SECTION}`,
      },
    ]);
  });

  test('a bunfig.toml without [fmt]: one warning', async () => {
    const root = project({ files: { 'bunfig.toml': 'telemetry = false\n' } });

    const result = await formatWarnings({ root });
    expect(result).toEqual([
      {
        check: DoctorChecks.FORMAT,
        file: '.configs/formatters/fmt.toml',
        message: `missing - ${ADD_SECTION}`,
      },
    ]);
  });

  test('a [fmt] section is found with comments and spacing, and only as a table header', async () => {
    for (const text of [
      '[fmt]\nflavor = "oxfmt"\n',
      "  [fmt]  # style\nflavor = 'oxfmt'\n",
      'telemetry = false\n\n[fmt]\nsemi = false\nflavor = "oxfmt"\n',
    ]) {
      const root = project({ files: { 'bunfig.toml': text } });

      const result = await formatWarnings({ root });
      expect(result, text).toEqual([]);
    }

    const root = project({ files: { 'bunfig.toml': '# [fmt] is not set here\nfmt = 1\n' } });

    const result2 = await formatWarnings({ root });
    expect(result2.length).toBe(1);
  });

  test('the files init writes pass: [fmt] lives in .configs/formatters/fmt.toml, not in bunfig.toml', async () => {
    const root = project({
      files: {
        'bunfig.toml': null,
        '.configs/formatters/fmt.toml': FMT_CONFIG,
        'package.json': SCRIPTED_PACKAGE,
      },
    });

    const result = await formatWarnings({ root });

    expect(result).toEqual([]);
  });

  test('a fmt.toml without [fmt]: one warning naming it', async () => {
    const root = project({
      files: {
        'bunfig.toml': null,
        '.configs/formatters/fmt.toml': 'printWidth = 100\n',
        'package.json': SCRIPTED_PACKAGE,
      },
    });

    const result = await formatWarnings({ root });

    expect(result).toEqual([
      {
        check: DoctorChecks.FORMAT,
        file: '.configs/formatters/fmt.toml',
        message: `no [fmt] section - ${ADD_SECTION}`,
      },
    ]);
  });

  test('a fmt.toml [fmt] section without the oxfmt flavor: one warning naming it', async () => {
    const root = project({
      files: {
        'bunfig.toml': null,
        '.configs/formatters/fmt.toml': '[fmt]\nprintWidth = 100\n',
        'package.json': SCRIPTED_PACKAGE,
      },
    });

    const result = await formatWarnings({ root });

    expect(result).toEqual([
      {
        check: DoctorChecks.FORMAT,
        file: '.configs/formatters/fmt.toml',
        message: `[fmt] has no flavor = "oxfmt" - ${FLAVOR_ADVICE}`,
      },
    ]);
  });

  test('a fmt.toml and no fmt script: one warning, a bare bun fmt would use the defaults', async () => {
    const root = project({
      files: { 'bunfig.toml': null, '.configs/formatters/fmt.toml': FMT_CONFIG },
    });
    const result = await formatWarnings({ root });

    expect(result).toEqual([
      {
        check: DoctorChecks.FORMAT,
        file: 'package.json',
        message: `.configs/formatters/fmt.toml is here, but no "fmt" script hands it to Bun: a bare bun fmt uses Bun's defaults and says nothing - add "fmt": "${FMT_SCRIPT}"`,
      },
    ]);
  });

  test('a fmt script with --no-script and no --config is not enough', async () => {
    const root = project({
      files: {
        'bunfig.toml': null,
        '.configs/formatters/fmt.toml': FMT_CONFIG,
        'package.json': JSON.stringify({
          name: 'demo',
          workspaces: ['services/*'],
          scripts: { fmt: 'bun fmt --no-script' },
          devDependencies: { '@venizia/dev-configs': '0.3.1-0' },
        }),
      },
    });
    const result = await formatWarnings({ root });

    expect(result).toHaveLength(1);
    expect(result[0].message).toContain('the "fmt" script does not');
  });

  test('a package with its own fmt.toml needs its own fmt script', async () => {
    const root = project({
      files: {
        'bunfig.toml': null,
        '.configs/formatters/fmt.toml': FMT_CONFIG,
        'package.json': SCRIPTED_PACKAGE,
        'services/api/.configs/formatters/fmt.toml': FMT_CONFIG,
      },
    });
    const result = await formatWarnings({ root });

    expect(result).toHaveLength(1);
    expect(result[0].file).toBe('services/api/package.json');
  });

  test('a [fmt] table in bunfig.toml beside the fmt.toml: one warning to delete it', async () => {
    const root = project({
      files: {
        'bunfig.toml': OLD_BUNFIG,
        '.configs/formatters/fmt.toml': FMT_CONFIG,
        'package.json': SCRIPTED_PACKAGE,
      },
    });
    const warnings = await DoctorRunner.runWarnings({ root });

    expect(
      warnings.filter((item) => {
        return item.file === 'bunfig.toml';
      }),
    ).toEqual([
      {
        check: DoctorChecks.FORMAT,
        file: 'bunfig.toml',
        message:
          '[fmt] is also in .configs/formatters/fmt.toml, which the fmt script hands to Bun: delete the [fmt] table here',
      },
    ]);
  });

  test('the fmt script that passes the config and --no-script is the standard one', async () => {
    const root = project({
      files: {
        'bunfig.toml': null,
        '.configs/formatters/fmt.toml': FMT_CONFIG,
        'package.json': JSON.stringify({
          name: 'demo',
          workspaces: ['services/*'],
          scripts: { fmt: 'bun --config=.configs/formatters/fmt.toml fmt --no-script' },
          devDependencies: { '@venizia/dev-configs': '0.3.1-0' },
        }),
      },
    });

    const result = await formatWarnings({ root });

    expect(result).toEqual([]);
  });

  test('a fmt script in the root package.json: one warning', async () => {
    const root = project({
      files: {
        'package.json': JSON.stringify({
          name: 'demo',
          workspaces: ['services/*'],
          scripts: { fmt: 'oxfmt .' },
          devDependencies: { '@venizia/dev-configs': '0.3.1-0' },
        }),
      },
    });

    const result = await formatWarnings({ root });
    expect(result).toEqual([
      {
        check: DoctorChecks.FORMAT,
        file: 'package.json',
        message:
          'defines a "fmt" script without --no-script: bun fmt runs it instead of formatting - make it "bun --config=.configs/formatters/fmt.toml fmt --no-script", or rename it (the standard names are lint, lint:fix and fmt)',
      },
    ]);
  });

  test('a fmt script in a package: one warning naming that package.json', async () => {
    const root = project({
      files: {
        'services/api/package.json': JSON.stringify({
          name: 'api',
          scripts: { lint: 'x', fmt: 'x' },
        }),
      },
    });
    const warnings = await formatWarnings({ root });

    expect(warnings).toHaveLength(1);
    expect(warnings[0].file).toBe('services/api/package.json');
  });

  test('an oxfmt config left in .configs/formatters/ is unused: one warning to delete it', async () => {
    const root = project({
      files: { 'services/api/.configs/formatters/oxfmt.config.mts': 'export default {};\n' },
    });

    const result = await formatWarnings({ root });
    expect(result).toEqual([
      {
        check: DoctorChecks.FORMAT,
        file: 'services/api/.configs/formatters/oxfmt.config.mts',
        message:
          'not used any more: bun fmt formats with the [fmt] table of .configs/formatters/fmt.toml - delete it',
      },
    ]);
  });

  test('an oxfmt config bun fmt loads by itself overrides [fmt]: one warning per file', async () => {
    const root = project({
      files: { '.oxfmtrc.json': '{}\n', 'services/api/oxfmt.config.ts': 'export default {};\n' },
    });
    const message =
      'bun fmt loads it and it overrides the [fmt] table of .configs/formatters/fmt.toml - delete it, or move its settings to [fmt]';

    const result = await formatWarnings({ root });
    expect(result).toEqual([
      { check: DoctorChecks.FORMAT, file: '.oxfmtrc.json', message },
      { check: DoctorChecks.FORMAT, file: 'services/api/oxfmt.config.ts', message },
    ]);
  });

  test('a [fmt] copy in an app folder: one warning, the root is the one decider', async () => {
    const root = project({
      files: { 'services/api/bunfig.toml': OLD_BUNFIG },
    });

    const result = await formatWarnings({ root });
    expect(result).toEqual([
      {
        check: DoctorChecks.FORMAT,
        file: 'services/api/bunfig.toml',
        message:
          'a [fmt] copy: the settings of the root decide, and a copy here can drift from them - delete the table',
      },
    ]);
  });

  test("a bunfig.toml in an app folder without [fmt] is not the check's business", async () => {
    const root = project({ files: { 'services/api/bunfig.toml': '[install]\nexact = true\n' } });

    const result = await formatWarnings({ root });
    expect(result).toEqual([]);
  });

  test('a bunfig.toml [fmt] section without the oxfmt flavor: one warning', async () => {
    const root = project({
      files: { 'bunfig.toml': '[fmt]\nprintWidth = 100\n' },
    });

    const result = await formatWarnings({ root });
    expect(result).toEqual([
      {
        check: DoctorChecks.FORMAT,
        file: 'bunfig.toml',
        message: `[fmt] has no flavor = "oxfmt" - ${FLAVOR_ADVICE}`,
      },
    ]);
  });

  test('doctor prints the warning lines and stays green', () => {
    const root = project({ files: { 'bunfig.toml': null } });
    const result = runCli({ args: ['project', 'doctor'], cwd: root });

    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toContain('  warning [format] .configs/formatters/fmt.toml: missing - ');
  });
});

describe('doctor: the layout before bun lint (notes)', () => {
  const layoutNotes = async (opts: { root: string }) => {
    const notes = await DoctorRunner.runNotes({ root: opts.root, env: {} });

    return notes.filter((note) => {
      return note.check === DoctorChecks.STYLE || note.check === DoctorChecks.FORMAT;
    });
  };

  const { '.configs/linters/lint.toml': _lint, ...WITHOUT_LINT_TOML } = CONFORMANT;

  test('the layout init writes has no note', async () => {
    const root = createSyncedProject({ files: CONFORMANT });

    const result = await layoutNotes({ root });

    expect(result).toEqual([]);
  });

  test('oxlint and ESLint configs under lints/ with no lint.toml: one note naming the new file', async () => {
    const root = createSyncedProject({ files: { ...WITHOUT_LINT_TOML, ...OLD_LINT_CONFIGS } });
    const notes = await layoutNotes({ root });

    expect(notes).toHaveLength(1);
    expect(notes[0].check).toBe(DoctorChecks.STYLE);
    expect(notes[0].file).toBe('.configs/lints');
    expect(notes[0].message).toContain('.configs/linters/lint.toml');
    expect(notes[0].message).toContain('bun lint');
  });

  test('old configs left beside a lint.toml are warned about, one per file, and not noted', async () => {
    const root = createSyncedProject({ files: { ...CONFORMANT, ...OLD_LINT_CONFIGS } });
    const warnings = await DoctorRunner.runWarnings({ root });

    expect(
      warnings
        .filter((item) => {
          return item.file.startsWith('.configs/lints/');
        })
        .toSorted((a, b) => {
          return a.file.localeCompare(b.file);
        })
        .map((item) => {
          return [item.check, item.file, item.message];
        }),
    ).toEqual([
      [
        DoctorChecks.STYLE,
        '.configs/lints/eslint.config.mjs',
        'bun lint reads .configs/linters/lint.toml only: delete this file',
      ],
      [
        DoctorChecks.STYLE,
        '.configs/lints/oxlint.config.mts',
        'bun lint reads .configs/linters/lint.toml only: delete this file',
      ],
    ]);

    const result = await layoutNotes({ root });

    expect(result).toEqual([]);
  });

  test('[fmt] in bunfig.toml with no fmt.toml: one note naming the new file', async () => {
    const { '.configs/formatters/fmt.toml': _fmt, ...rest } = CONFORMANT;
    const root = createSyncedProject({ files: { ...rest, 'bunfig.toml': OLD_BUNFIG } });
    const notes = await layoutNotes({ root });

    expect(notes).toHaveLength(1);
    expect(notes[0].check).toBe(DoctorChecks.FORMAT);
    expect(notes[0].file).toBe('bunfig.toml');
    expect(notes[0].message).toContain('.configs/formatters/fmt.toml');
  });

  test('doctor prints the new file names in its notes', () => {
    const { '.configs/formatters/fmt.toml': _fmt, ...rest } = CONFORMANT;
    const root = createSyncedProject({ files: { ...rest, 'bunfig.toml': OLD_BUNFIG } });
    const result = runCli({ args: ['project', 'doctor'], cwd: root });

    expect(result.stderr).toContain('info [format] bunfig.toml');
    expect(result.stderr).toContain('.configs/formatters/fmt.toml');
  });

  test('doctor stays green on the old layout and prints the notes', () => {
    const { '.configs/formatters/fmt.toml': _fmt, ...rest } = WITHOUT_LINT_TOML;
    const root = createSyncedProject({
      files: { ...rest, ...OLD_LINT_CONFIGS, 'bunfig.toml': OLD_BUNFIG },
    });
    const result = runCli({ args: ['project', 'doctor'], cwd: root });

    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toContain('.configs/linters/lint.toml');
  });
});

describe('doctor: the atlas server is registered the canonical way (warnings)', () => {
  const ENTRY =
    '"atlas": { "command": "bun", "args": ["node_modules/.bin/vulcan", "atlas", "mcp", "--root", "."] }';

  const MCP = (opts: { name?: string; root?: string }): string => {
    return JSON.stringify({
      mcpServers: {
        [opts.name ?? 'atlas']: {
          command: 'bun',
          args: ['node_modules/.bin/vulcan', 'atlas', 'mcp', '--root', opts.root ?? '.'],
        },
      },
    });
  };

  const mcpWarnings = async (opts: { root: string }) => {
    const warnings = await DoctorRunner.runWarnings(opts);

    return warnings.filter((item) => {
      return item.check === DoctorChecks.MCP;
    });
  };

  // sync writes the canonical file; a test then replaces it, as a hand edit or a tracked file would.
  const project = (opts: { mcp?: string; agents?: string[] }) => {
    const root = createSyncedProject({ files: CONFORMANT });

    if (opts.agents !== undefined) {
      writeFileSync(
        join(root, '.agents/local/profile.json'),
        LocalChoice.render({ agents: opts.agents }),
      );
    }

    if (opts.mcp !== undefined) {
      writeFileSync(join(root, '.mcp.json'), opts.mcp);
    }

    return root;
  };

  test('the canonical entry sync wrote and the enabled server: no warning', async () => {
    const result = await mcpWarnings({ root: project({}) });
    expect(result).toEqual([]);
  });

  test('no .mcp.json: the adapters check says not synced yet, the mcp check stays quiet', async () => {
    const root = project({});

    rmSync(join(root, '.mcp.json'));

    const result = await mcpWarnings({ root });
    expect(result).toEqual([]);
    const result2 = await DoctorRunner.runChecks({ root });
    expect(
      result2.some((violation) => {
        return violation.check === DoctorChecks.ADAPTERS;
      }),
    ).toBe(true);
  });

  test('a file that is not JSON', async () => {
    const warnings = await mcpWarnings({ root: project({ mcp: '{ nope' }) });

    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toBe(`not valid JSON - it must hold ${ENTRY} under mcpServers`);
  });

  test('the atlas server under another name: Claude never auto-enables it', async () => {
    const warnings = await mcpWarnings({ root: project({ mcp: MCP({ name: 'ignis-atlas' }) }) });

    expect(warnings).toEqual([
      {
        check: DoctorChecks.MCP,
        file: '.mcp.json',
        message: `no server named atlas (found: ignis-atlas): a differently named server is not enabled automatically - use ${ENTRY}`,
      },
    ]);
  });

  test('the line an earlier sync wrote is reported as out of date, with the command that rewrites it', async () => {
    const legacy = JSON.stringify({
      mcpServers: {
        atlas: {
          command: 'bun',
          args: ['x', '--no-install', 'vulcan', 'x', 'atlas', 'mcp', '--root', '.'], // retired-form: the entry an earlier release wrote, which a sync still recognises
        },
      },
    });
    const warnings = await mcpWarnings({ root: project({ mcp: legacy }) });

    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain('out of date');
    expect(warnings[0].message).toContain('bunx');
    expect(warnings[0].message).toContain('vulcan project sync');
  });

  test('the entry of the release before the scopes is reported as out of date, with the old form named', async () => {
    const previous = JSON.stringify({
      mcpServers: {
        atlas: {
          command: 'bun',
          args: ['node_modules/.bin/vulcan', 'x', 'atlas', 'mcp', '--root', '.'], // retired-form: the entry of the release before the scopes
        },
      },
    });
    const warnings = await mcpWarnings({ root: project({ mcp: previous }) });

    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain('out of date');
    expect(warnings[0].message).toContain('old `x atlas` form');
  });

  test('an atlas entry that serves another root', async () => {
    const warnings = await mcpWarnings({ root: project({ mcp: MCP({ root: '../ignis' }) }) });

    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toBe(
      `the atlas entry is { "command": "bun", "args": ["node_modules/.bin/vulcan", "atlas", "mcp", "--root", "../ignis"] }, expected ${ENTRY}`,
    );
  });

  test('a machine whose agents do not read .mcp.json is not asked about it', async () => {
    const root = project({ agents: ['cursor'], mcp: MCP({ root: '../ignis' }) });

    const result = await mcpWarnings({ root });
    expect(
      result.map((item) => {
        return item.file;
      }),
    ).not.toContain('.mcp.json');
  });

  test('the managed Claude settings that do not enable atlas', async () => {
    const root = project({ mcp: MCP({}) });

    writeFileSync(
      join(root, '.claude/settings.json'),
      JSON.stringify({ enabledMcpjsonServers: ['ignis-knowledge'] }),
    );

    const result = await mcpWarnings({ root });
    expect(result).toEqual([
      {
        check: DoctorChecks.MCP,
        file: '.claude/settings.json',
        message:
          'enabledMcpjsonServers does not include atlas (has: ignis-knowledge): Claude asks before using the server - run vulcan project sync',
      },
    ]);
  });

  test('no Claude settings yet: silent about them', async () => {
    const root = project({ mcp: MCP({}) });

    rmSync(join(root, '.claude/settings.json'), { force: true });
    const result = await mcpWarnings({ root });
    expect(result).toEqual([]);
  });

  test('doctor prints them as warnings and stays green', () => {
    const root = project({ mcp: MCP({ root: '../ignis' }) });
    const result = runCli({ args: ['project', 'doctor'], cwd: root });

    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toContain('  warning [mcp] .mcp.json: the atlas entry is');
  });
});

describe('the owner reply switch', () => {
  test('a note says when VULCAN_OWNER_REPLY=off is set in the shell that runs doctor', async () => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts':
          "export default { agent: { rules: { 'V-W02-001': 'read-only' } } };\n",
      },
    });

    const notesOf = async (env: Record<string, string>): Promise<string[]> => {
      const notes = await DoctorRunner.runNotes({ root, env });

      return notes
        .filter((note) => {
          return note.file === 'VULCAN_OWNER_REPLY';
        })
        .map((note) => {
          return note.message;
        });
    };

    const set = await notesOf({ VULCAN_OWNER_REPLY: 'off' });

    expect(set).toHaveLength(1);
    expect(set[0]).toContain('gets no owner shape card');
    const result = await notesOf({ VULCAN_OWNER_REPLY: 'OFF' });
    expect(result).toEqual([]);
    const result2 = await notesOf({});
    expect(result2).toEqual([]);
  });

  test('a warning says when a Claude Code settings file of the project sets the switch in env', async () => {
    const config = "export default { agent: { rules: { 'V-W02-001': 'read-only' } } };\n";
    const flagged = createProject({
      files: {
        '.configs/vulcan.config.mts': config,
        '.claude/settings.local.json': JSON.stringify({ env: { VULCAN_OWNER_REPLY: 'off' } }),
      },
    });
    const harmless = createProject({
      files: {
        '.configs/vulcan.config.mts': config,
        '.claude/settings.json': JSON.stringify({ env: { VULCAN_OWNER_REPLY: 'on' } }),
      },
    });

    const warningsOf = async (root: string): Promise<string[]> => {
      const warnings = await DoctorRunner.runWarnings({ root });

      return warnings
        .filter((warning) => {
          return warning.message.includes('VULCAN_OWNER_REPLY');
        })
        .map((warning) => {
          return warning.file;
        });
    };

    const result = await warningsOf(flagged);
    expect(result).toEqual(['.claude/settings.local.json']);
    const result2 = await warningsOf(harmless);
    expect(result2).toEqual([]);
  });
});
