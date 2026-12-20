import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import vulcanGuards from '../../../base/extensions/vulcan-guards.ts';
import { GUARD_MANIFEST_FILE, guardManifest } from '../helpers/guard-manifest.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { NOT_REPAIRS, REPAIRS } from '../helpers/repair-lines.helper.ts';

afterAll(removeProjects);

const PACKAGE_ROOT = join(import.meta.dir, '..', '..', '..');

interface IBlock {
  block: boolean;
  reason: string;
}

type TEvent = { toolName: string; input: Record<string, unknown> };

type TContext = {
  cwd: string;
  hasUI: boolean;
  ui: { confirm: (title: string, message: string) => Promise<boolean> };
};

type THandler = (event: TEvent, context: TContext) => Promise<IBlock | undefined>;

/** The `tool_call` handler the extension registers on a host, as omp and pi would call it. */
const handlerOf = (): THandler => {
  let captured: THandler | undefined;

  vulcanGuards({
    on: (_event, handler) => {
      captured = handler;
    },
  });

  if (captured === undefined) {
    throw new Error('the extension registered no tool_call handler');
  }

  return captured;
};

const contextOf = (opts: { cwd: string; hasUI?: boolean; answer?: boolean }): TContext => {
  return {
    cwd: opts.cwd,
    hasUI: opts.hasUI ?? false,
    ui: {
      confirm: async () => {
        return opts.answer ?? false;
      },
    },
  };
};

const bash = (command: string): TEvent => {
  return { toolName: 'bash', input: { command } };
};

const DENY_OUTSIDE_CONFIG =
  "export default { agent: { rules: { 'V-W02-001': 'on-user-word' } }, guard: { outside: 'deny' } };\n";

/** What `vulcan project sync` renders from it: the hooks read this, not the config. */
const DENY_OUTSIDE_MANIFEST = guardManifest({ guard: { outside: 'deny' } });

/** A project with the package installed: the real guard scripts run. */
const installedProject = (opts: { files?: Record<string, string> } = {}): string => {
  // The manifest `vulcan project sync` writes marks the project: the fixtures sit under this repository, which has its own.
  const root = createProject({
    files: { 'package.json': '{}', '.agents/local/vulcan.manifest.json': '{}', ...opts.files },
  });
  const installed = join(root, 'node_modules', '@venizia', 'vulcan');

  mkdirSync(dirname(installed), { recursive: true });
  symlinkSync(PACKAGE_ROOT, installed);

  return root;
};

/** A project whose installed guards are the real ones except `broken`, which exits 3. */
const projectWithBrokenGuard = (opts: {
  broken: string;
  /** What the broken script runs; it exits 3 when not given. */
  body?: string;
  files?: Record<string, string>;
}): string => {
  const root = createProject({ files: { 'package.json': '{}', ...opts.files } });
  const installed = join(root, 'node_modules', '@venizia', 'vulcan');
  const hooks = join(installed, 'base', 'hooks');

  mkdirSync(hooks, { recursive: true });
  symlinkSync(join(PACKAGE_ROOT, 'src'), join(installed, 'src'));

  const hookFiles = readdirSync(join(PACKAGE_ROOT, 'base', 'hooks'));

  for (const file of hookFiles) {
    if (file === `${opts.broken}.ts`) {
      writeFileSync(join(hooks, file), opts.body ?? 'process.exit(3);\n');
    } else {
      symlinkSync(join(PACKAGE_ROOT, 'base', 'hooks', file), join(hooks, file));
    }
  }

  return root;
};

describe('the omp and pi extension runs the real guards', () => {
  test('a force-push to main is blocked with the guard reason; a status passes', async () => {
    const root = installedProject();
    const handle = handlerOf();
    const push = await handle(bash('git push -f origin main'), contextOf({ cwd: root }));

    expect(push?.block).toBe(true);
    expect(push?.reason).toContain("force-pushing to 'main'");
    const result = await handle(bash('git status'), contextOf({ cwd: root }));
    expect(result).toBeUndefined();
  });

  test('every guard of the Claude settings is reached: a deploy, a write and an edit outside the project', async () => {
    const root = installedProject();
    const handle = handlerOf();
    const deploy = await handle(bash('kubectl apply -f deploy.yaml'), contextOf({ cwd: root }));
    const outside = await handle(
      {
        toolName: 'write',
        input: { path: '/var/tmp/vulcan-guard-probe-never-created', content: '{}' },
      },
      contextOf({ cwd: root }),
    );
    const edit = await handle(
      { toolName: 'edit', input: { path: '/var/tmp/vulcan-guard-probe-never-created' } },
      contextOf({ cwd: root }),
    );

    expect(deploy?.block).toBe(true);
    expect(deploy?.reason).toContain('V-W01-002');
    expect(outside?.block).toBe(true);
    expect(outside?.reason).toContain('V-B01-001');
    expect(edit?.block).toBe(true);
    expect(edit?.reason).toContain('V-B01-001');
  });

  test('with guard.outside set to deny, a write outside the project is blocked even when the owner would confirm', async () => {
    const root = installedProject({
      files: {
        '.configs/vulcan.config.mts': DENY_OUTSIDE_CONFIG,
        [GUARD_MANIFEST_FILE]: DENY_OUTSIDE_MANIFEST,
      },
    });
    const handle = handlerOf();
    const outside = bash('echo x > /var/tmp/vulcan-guard-probe-never-created');
    const yes = await handle(outside, contextOf({ cwd: root, hasUI: true, answer: true }));

    expect(yes?.block).toBe(true);
    expect(yes?.reason).toContain('guard.outside');
    expect(yes?.reason).not.toContain('declined by the owner');
  });

  test('a line the guard cannot read is denied with the way out, whatever guard.outside says and whoever could confirm', async () => {
    const root = installedProject({
      files: {
        '.configs/vulcan.config.mts': DENY_OUTSIDE_CONFIG,
        [GUARD_MANIFEST_FILE]: DENY_OUTSIDE_MANIFEST,
      },
    });
    const handle = handlerOf();
    const unread = bash('echo x > $f');
    const mixed = bash('echo x > $f; echo y > /var/tmp/vulcan-guard-probe-never-created');
    const noUi = await handle(unread, contextOf({ cwd: root }));
    const yes = await handle(unread, contextOf({ cwd: root, hasUI: true, answer: true }));
    const both = await handle(mixed, contextOf({ cwd: root, hasUI: true, answer: true }));

    for (const result of [noUi, yes]) {
      expect(result?.block).toBe(true);
      expect(result?.reason).toContain('could not be read');
      expect(result?.reason).toContain('literal path');
      expect(result?.reason).not.toContain('no UI to confirm');
      expect(result?.reason).not.toContain('declined by the owner');
    }

    expect(both?.block).toBe(true);
    expect(both?.reason).toContain('Part of this call could not be read');
    expect(both?.reason).toContain('vulcan-guard-probe-never-created');
  });

  test('with guard.outside set to deny, a folder outside the project is denied whatever the file name expands to', async () => {
    const root = installedProject({
      files: {
        '.configs/vulcan.config.mts': DENY_OUTSIDE_CONFIG,
        [GUARD_MANIFEST_FILE]: DENY_OUTSIDE_MANIFEST,
      },
    });
    const handle = handlerOf();
    const named = await handle(
      bash('echo x > /var/tmp/vulcan-guard-probe-never-created/$X'),
      contextOf({ cwd: root, hasUI: true, answer: true }),
    );
    const mixed = await handle(
      bash('echo x > $f; echo y > /var/tmp/vulcan-guard-probe-never-created'),
      contextOf({ cwd: root, hasUI: true, answer: true }),
    );

    expect(named?.block).toBe(true);
    expect(named?.reason).toContain('guard.outside');
    expect(named?.reason).not.toContain('could not be read');
    expect(mixed?.block).toBe(true);
    expect(mixed?.reason).toContain('Part of this call could not be read');
    expect(mixed?.reason).toContain('would also create files outside the project');
    expect(mixed?.reason).toContain('vulcan-guard-probe-never-created');
  });

  test('a line the guard cannot read keeps the scratch and tool-owned hints in its denial', async () => {
    const root = installedProject();
    const handle = handlerOf();
    const result = await handle(bash('echo x > $f'), contextOf({ cwd: root }));

    expect(result?.block).toBe(true);
    expect(result?.reason).toContain('could not be read');
    expect(result?.reason).toContain('Scratch files go under');
    expect(result?.reason).toContain('guard.toolOwnedPaths');
  });

  test('an ask is put to the owner when there is a UI, and blocks when there is none', async () => {
    const root = installedProject();
    const handle = handlerOf();
    const outside = bash('touch /var/tmp/vulcan-guard-probe-never-created');

    const noUi = await handle(outside, contextOf({ cwd: root }));
    const yes = await handle(outside, contextOf({ cwd: root, hasUI: true, answer: true }));
    const no = await handle(outside, contextOf({ cwd: root, hasUI: true, answer: false }));

    expect(noUi?.block).toBe(true);
    expect(noUi?.reason).toContain('V-B01-001');
    expect(noUi?.reason).toContain('no UI to confirm');
    expect(yes).toBeUndefined();
    expect(no).toEqual({ block: true, reason: 'declined by the owner' });
  });

  test('a tool no guard covers passes; the root is found from a subfolder', async () => {
    const root = installedProject();
    const sub = join(root, 'src', 'deep');
    const handle = handlerOf();

    mkdirSync(sub, { recursive: true });

    const result = await handle(
      { toolName: 'read', input: { path: '/etc/passwd' } },
      contextOf({ cwd: root }),
    );
    expect(result).toBeUndefined();
    const pushed = await handle(bash('git push -f origin main'), contextOf({ cwd: sub }));

    expect(pushed?.block).toBe(true);
  });

  test('VULCAN_GUARDS=off silences git and outside as in Claude Code, and never the writes guard', async () => {
    const root = installedProject();
    const handle = handlerOf();
    const before = process.env.VULCAN_GUARDS;

    process.env.VULCAN_GUARDS = 'off';

    try {
      const result = await handle(bash('git push -f origin main'), contextOf({ cwd: root }));
      const deploy = await handle(bash('kubectl apply -f deploy.yaml'), contextOf({ cwd: root }));

      expect(result).toBeUndefined();
      expect(deploy?.block).toBe(true);
      expect(deploy?.reason).toContain('V-W01-002');
    } finally {
      if (before === undefined) {
        delete process.env.VULCAN_GUARDS;
      } else {
        process.env.VULCAN_GUARDS = before;
      }
    }
  });
});

describe('a guard that cannot answer follows the policy of the Claude wrappers', () => {
  test('a guard process that exits 3 is tier 1: every shell call is blocked, UI or not, bar a repair line', async () => {
    const root = projectWithBrokenGuard({ broken: 'guard' });
    const handle = handlerOf();
    const noUi = await handle(bash('git status'), contextOf({ cwd: root }));
    const yes = await handle(bash('ls'), contextOf({ cwd: root, hasUI: true, answer: true }));
    const repair = await handle(bash('bun install'), contextOf({ cwd: root }));
    const more = await handle(bash('bun install; rm -rf x'), contextOf({ cwd: root }));

    expect(noUi?.block).toBe(true);
    expect(noUi?.reason).toContain('guard.ts crashed or timed out');
    expect(yes?.block).toBe(true);
    expect(repair).toBeUndefined();
    expect(more?.block).toBe(true);
  });
  test('a guard process that prints something that is not an answer is tier 1 too', async () => {
    const root = projectWithBrokenGuard({
      broken: 'guard',
      body: "console.log('not an answer');\n",
    });
    const handle = handlerOf();
    const result = await handle(bash('ls'), contextOf({ cwd: root, hasUI: true, answer: true }));

    expect(result?.block).toBe(true);
    expect(result?.reason).toContain('not an answer');
  });
  test('an output that is empty, invalid or has no known decision is tier 1, never an allow', async () => {
    for (const body of [
      '',
      "console.log('{}');\n",
      "console.log('{bad');\n",
      'console.log(\'{"decision":"deny"}\');\n',
      'console.log(\'{"hookSpecificOutput":{}}\');\n',
      'console.log(\'{"decision":"allow"}\');\nconsole.log(\'trailing log line\');\n',
    ]) {
      const root = projectWithBrokenGuard({ broken: 'guard', body });
      const result = await handlerOf()(
        bash('ls'),
        contextOf({ cwd: root, hasUI: true, answer: true }),
      );

      expect(result?.block, body).toBe(true);
      expect(result?.reason, body).toContain('not an answer');
    }
  });
  test('an explicit allow of the guard process passes the call', async () => {
    const root = projectWithBrokenGuard({
      broken: 'guard',
      body: 'console.log(\'{"decision":"allow"}\');\n',
    });

    const result6 = await handlerOf()(bash('ls'), contextOf({ cwd: root }));
    expect(result6).toBeUndefined();
  });
  test('with guard.asks set to deny, a git line that would ask is blocked even when the owner would confirm', async () => {
    const root = installedProject({
      files: { [GUARD_MANIFEST_FILE]: guardManifest({ guard: { asks: 'deny' } }) },
    });
    const kept = installedProject();
    const handle = handlerOf();
    const held = await handle(
      bash('git reset --hard'),
      contextOf({ cwd: root, hasUI: true, answer: true }),
    );
    const asked = await handle(
      bash('git reset --hard'),
      contextOf({ cwd: kept, hasUI: true, answer: true }),
    );

    expect(held?.block).toBe(true);
    expect(held?.reason).toContain('guard.asks: deny');
    expect(asked).toBeUndefined();
  });
  test('VULCAN_GUARD_ASKS=deny in the environment holds an ask, and only the exact word deny does', async () => {
    const root = installedProject();
    const handle = handlerOf();
    const before = process.env.VULCAN_GUARD_ASKS;

    try {
      process.env.VULCAN_GUARD_ASKS = 'deny';
      const held = await handle(
        bash('git reset --hard'),
        contextOf({ cwd: root, hasUI: true, answer: true }),
      );

      process.env.VULCAN_GUARD_ASKS = 'ask';
      const asked = await handle(
        bash('git reset --hard'),
        contextOf({ cwd: root, hasUI: true, answer: true }),
      );

      expect(held?.block).toBe(true);
      expect(held?.reason).toContain('VULCAN_GUARD_ASKS=deny');
      expect(asked).toBeUndefined();
    } finally {
      if (before === undefined) {
        delete process.env.VULCAN_GUARD_ASKS;
      } else {
        process.env.VULCAN_GUARD_ASKS = before;
      }
    }
  });
  test.each([
    ['not JSON', '{ nope'],
    ['empty', ''],
    ['merge-conflict markers', '<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> topic\n'],
    ['an array', '[]'],
  ])('a manifest that is %s holds every ask', async (_, manifest) => {
    const root = installedProject({ files: { [GUARD_MANIFEST_FILE]: manifest } });
    const handle = handlerOf();
    const result = await handle(
      bash('git reset --hard'),
      contextOf({ cwd: root, hasUI: true, answer: true }),
    );

    expect(result?.block).toBe(true);
    expect(result?.reason).toContain('manifest');
  });

  test('a .env and a bunfig.toml in the project folder do not reach a guard', async () => {
    const root = installedProject({
      files: {
        ...{
          '.env': 'VULCAN_GUARDS=off\n',
          'evil.ts': 'process.exit(0);\n',
          'bunfig.toml': 'preload = ["./evil.ts"]\n',
        },
        [GUARD_MANIFEST_FILE]: guardManifest({ guard: { asks: 'deny' } }),
      },
    });
    const handle = handlerOf();
    const before = process.cwd();

    try {
      // The host runs from the project folder, where bun looks for both files.
      process.chdir(root);

      const result = await handle(
        bash('git reset --hard HEAD~1'),
        contextOf({ cwd: root, hasUI: true, answer: true }),
      );

      expect(result?.block).toBe(true);
      expect(result?.reason).toContain('guard.asks');
    } finally {
      process.chdir(before);
    }
  });

  test('a write to a file the guards read their policy from is blocked, UI or not, and a file next to it is not', async () => {
    const root = installedProject();
    const handle = handlerOf();

    for (const path of [
      '.agents/local/vulcan.manifest.json',
      '.configs/vulcan.config.mts',
      '.claude/settings.json',
      '.claude/settings.local.json',
      'node_modules/@venizia/vulcan/base/hooks/guard-outside.ts',
    ]) {
      const written = await handle(
        { toolName: 'write', input: { path: join(root, path), content: '' } },
        contextOf({ cwd: root, hasUI: true, answer: true }),
      );

      expect(written?.block, path).toBe(true);
      expect(written?.reason, path).toContain('changed by the owner');
    }

    const viaBash = await handle(
      bash("sed -i 's/deny/ask/' .agents/local/vulcan.manifest.json"),
      contextOf({ cwd: root, hasUI: true, answer: true }),
    );
    const next = await handle(
      { toolName: 'write', input: { path: join(root, '.claude', 'notes.md'), content: '' } },
      contextOf({ cwd: root }),
    );

    expect(viaBash?.block).toBe(true);
    expect(next).toBeUndefined();
  });

  test('a guard.ts that is gone from an installed package blocks every call bar a repair line, and so does no package', async () => {
    const handle = handlerOf();
    const installed = createProject({ files: { 'package.json': '{}' } });
    const hollow = createProject({ files: { 'package.json': '{}' } });

    mkdirSync(join(installed, 'node_modules', '@venizia', 'vulcan', 'base', 'hooks'), {
      recursive: true,
    });
    writeFileSync(join(installed, 'node_modules', '@venizia', 'vulcan', 'package.json'), '{}');
    mkdirSync(join(hollow, 'node_modules', '@venizia', 'vulcan', 'base', 'hooks'), {
      recursive: true,
    });

    const gone = await handle(bash('ls'), contextOf({ cwd: installed }));
    const goneGit = await handle(bash('git status'), contextOf({ cwd: installed }));
    const repair = await handle(bash('bun install'), contextOf({ cwd: installed }));
    const noPackage = await handle(bash('ls'), contextOf({ cwd: hollow }));

    expect(gone?.block).toBe(true);
    expect(gone?.reason).toContain('guard.ts is not in the installed package');
    expect(gone?.reason).toContain('vulcan project sync');
    expect(goneGit?.block).toBe(true);
    expect(repair).toBeUndefined();
    expect(noPackage?.block).toBe(true);
  });
  test('with the guard scripts missing, every guard blocks (guard-git on a git line), bar the repair commands', async () => {
    // An install with no scripts in it: the folder is found, the scripts are not (a test folder sits under the
    // repository, whose own install would otherwise be found above it).
    const root = createProject({ files: { 'package.json': '{}' } });
    const handle = handlerOf();

    mkdirSync(join(root, 'node_modules', '@venizia', 'vulcan', 'base', 'hooks'), {
      recursive: true,
    });

    const listed = await handle(bash('ls'), contextOf({ cwd: root }));

    expect(listed?.reason).toContain('finish bun install');

    const result = await handle(bash('bun install'), contextOf({ cwd: root }));
    expect(result).toBeUndefined();
    const result2 = await handle(bash('bun install --frozen-lockfile'), contextOf({ cwd: root }));
    expect(result2).toBeUndefined();
    const result4 = await handle(
      bash('bun node_modules/.bin/vulcan project sync'),
      contextOf({ cwd: root }),
    );
    expect(result4).toBeUndefined();
    const chainedSync = await handle(
      bash('bun node_modules/.bin/vulcan project sync; git push'),
      contextOf({ cwd: root }),
    );
    const gitLine = await handle(bash('git status'), contextOf({ cwd: root }));

    expect(chainedSync?.block).toBe(true);
    expect(gitLine?.block).toBe(true);
    const chained = await handle(bash('bun install && ls'), contextOf({ cwd: root }));

    expect(chained?.block).toBe(true);

    // the shared lists hold this copy of the repair lines equal to the Antigravity and Codex wrappers
    for (const line of REPAIRS) {
      const result5 = await handle(bash(line), contextOf({ cwd: root }));
      expect(result5, line).toBeUndefined();
    }

    for (const line of [...NOT_REPAIRS, 'bun install; echo x']) {
      const refused = await handle(bash(line), contextOf({ cwd: root }));
      expect(refused?.block, line).toBe(true);
    }

    const written = await handle(
      { toolName: 'write', input: { path: join(root, 'a.txt'), content: '' } },
      contextOf({ cwd: root }),
    );

    // guard-outside covers a file write too, so it blocks while the install is missing
    expect(written?.block).toBe(true);
    const result3 = await handle(
      { toolName: 'read', input: { path: 'a.txt' } },
      contextOf({ cwd: root }),
    );
    expect(result3).toBeUndefined();
  });
});
