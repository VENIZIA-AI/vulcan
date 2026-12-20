import { MigrateApply, MigratePlan, MigrateReport } from '#src/migrations/index';
import type { TMigrationItem } from '#src/migrations/index';
import { ReleaseStore } from '#src/releases/index';
import type { IChangelogRecord, IReleaseTable } from '#src/releases/index';
import { afterAll, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

const item = (opts: { id: string; codemod?: string; data?: string }): TMigrationItem => {
  return {
    id: opts.id,
    symbols: ['Thing'],
    upgrade: { steps: [`up ${opts.id}`] },
    downgrade: { steps: [`down ${opts.id}`] },
    codemod: opts.codemod,
    data: opts.data,
  };
};

const entry = (opts: {
  slug: string;
  order: number;
  items: TMigrationItem[];
}): IChangelogRecord => {
  return {
    id: `changelog:2026-02-0${opts.order}-${opts.slug}`,
    file: `2026-02-0${opts.order}-${opts.slug}.md`,
    date: `2026-02-0${opts.order}`,
    title: opts.slug,
    packages: ['@venizia/kernel'],
    badge: 'Breaking Change',
    order: opts.order,
    migration: opts.items,
  };
};

const TABLE: IReleaseTable = {
  livePackages: ['kernel'],
  packageMap: [
    { dir: 'kernel', name: '@venizia/kernel', aliases: [] },
    { dir: 'dev-configs', name: '@venizia/dev-configs', aliases: [] },
    { dir: 'ardor', name: '@venizia/ardor', aliases: [] },
  ],
  releases: {
    kernel: [
      { version: '1.2.0', date: '2026-03-01', sha: 'c', order: 4 },
      { version: '1.1.0', date: '2026-02-10', sha: 'b', order: 2 },
      { version: '1.0.0', date: '2026-01-01', sha: 'a', order: 0 },
    ],
  },
  changelogs: [
    entry({
      slug: 'first',
      order: 1,
      items: [
        item({ id: 'a-item', codemod: 'cm-a', data: 'a-item stored data' }),
        item({ id: 'plain-item' }),
      ],
    }),
    entry({
      slug: 'second',
      order: 3,
      items: [
        item({ id: 'b-item', codemod: 'cm-b' }),
        item({ id: 'a-again', codemod: 'cm-a' }),
        item({ id: 'irr-item', codemod: 'irreversible' }),
      ],
    }),
  ],
};

/** The npm names of the source project's own packages: where its codemod runner may be installed from. */
const PROJECT_PACKAGES = ['@venizia/dev-configs', '@venizia/ardor'];

const releases = new ReleaseStore({ codemodPackages: PROJECT_PACKAGES, table: TABLE });

const STUB = (opts: { log: string }): string => {
  return `#!/bin/sh
case " $* " in *" --list "*) printf 'cm-a\\ncm-b\\nfailing\\nirreversible\\n'; exit 0 ;; esac
echo "$@" >> "${opts.log}"
case "$2" in
  failing) echo "boom" >&2; exit 1 ;;
  irreversible) case " $* " in *" --reverse "*) echo "not reversible"; exit 2 ;; esac ;;
esac
echo "rewrote $2"
exit 0
`;
};

/**
 * A codemod runner installed the way a package manager does: the binary inside the package `pkg`, a link to it in
 * `.bin`. A runner is only run from inside a package of the source that serves it.
 */
const installRunner = (opts: {
  nodeModules: string;
  name: string;
  pkg?: string;
  script: string;
}): void => {
  const target = join(opts.nodeModules, opts.pkg ?? '@venizia/dev-configs', 'bin', opts.name);
  const link = join(opts.nodeModules, '.bin', opts.name);

  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, opts.script);
  chmodSync(target, 0o755);
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(relative(dirname(link), target), link);
};

/** An app in a clean git repository with a stub `devz` that logs every call; `log` is read back by the tests. */
const appWith = (
  opts: { git?: boolean; devz?: boolean; script?: (opts: { log: string }) => string } = {},
): { app: string; log: string } => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-apply-'));
  const app = join(root, 'app');
  const log = join(root, 'devz.log');

  roots.push(root);
  mkdirSync(join(app, 'node_modules', '.bin'), { recursive: true });
  writeFileSync(
    join(app, 'package.json'),
    JSON.stringify({ dependencies: { '@venizia/kernel': '1.0.0' } }),
  );
  mkdirSync(dirname(join(app, 'src', 'a.ts')), { recursive: true });
  writeFileSync(join(app, 'src', 'a.ts'), "import { Thing } from '@venizia/kernel';\n");
  writeFileSync(log, '');

  if (opts.devz !== false) {
    installRunner({
      nodeModules: join(app, 'node_modules'),
      name: 'devz',
      script: (opts.script ?? STUB)({ log }),
    });
  }

  if (opts.git !== false) {
    writeFileSync(join(app, '.gitignore'), 'node_modules\n');

    const run = (args: string[]): void => {
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
        cwd: app,
        stdio: 'ignore',
      });
    };

    run(['init', '-q', '-b', 'develop']);
    run(['add', '-A']);
    run(['commit', '-q', '-m', 'init']);
  }

  return { app, log };
};

const apply = async (opts: { app: string; from: string; to: string; force?: boolean }) => {
  const out: string[] = [];
  const err: string[] = [];
  const result = await MigratePlan.plans({
    releases,
    app: opts.app,
    package: '@venizia/kernel',
    from: opts.from,
    to: opts.to,
  });
  const code = MigrateApply.run({
    result,
    force: opts.force === true,
    out: (text) => {
      return out.push(text);
    },
    err: (text) => {
      return err.push(text);
    },
  });

  return { code, out: out.join(''), err: err.join('') };
};

/** A runner like dev-configs: it refuses unstaged and untracked files, so `cm-b` refuses what `cm-a` wrote unless it is staged. */
const SAVING_STUB = (opts: { log: string }): string => {
  return `#!/bin/sh
case " $* " in *" --list "*) printf 'cm-a\\ncm-b\\nfailing\\nirreversible\\n'; exit 0 ;; esac
echo "$@" >> "${opts.log}"
case "$2" in
  cm-a) echo "// a" >> src/a.ts; echo "// new" > src/new.ts ;;
  cm-b)
    if ! git diff --quiet || [ -n "$(git ls-files -o --exclude-standard)" ]; then echo "files with local changes" >&2; exit 1; fi
    echo "// b" >> src/a.ts ;;
esac
exit 0
`;
};

const calls = (opts: { log: string }): string[] => {
  return readFileSync(opts.log, 'utf8').split('\n').filter(Boolean);
};

describe('MigrateApply.run', () => {
  test('C16.1: each linked codemod runs once, in plan order, with --write, on the app', async () => {
    const { app, log } = appWith();
    const result = await apply({ app, from: '1.0.0', to: '1.2.0' });

    expect(calls({ log })).toEqual([
      'codemod cm-a . --write',
      'codemod cm-b . --write',
      'codemod irreversible . --write',
    ]);
    expect(result.code).toBe(0);
  });

  test('C16.2: the steps that stay manual are printed; a step a codemod ran is listed as applied', async () => {
    const { app } = appWith();
    const { out } = await apply({ app, from: '1.0.0', to: '1.2.0' });

    expect(out).toContain('plain-item');
    expect(out).toContain('up plain-item');
    expect(out).toContain('Ran `cm-a`');
    expect(out).toContain('### After the codemod, check each place it listed');
    expect(out.indexOf('up a-item')).toBeGreaterThan(out.indexOf('After the codemod'));
    expect(out.indexOf('up a-item')).toBeLessThan(out.indexOf('### Still manual'));
  });

  test('the Data line of a step its codemod ran is printed after the step text', async () => {
    const { app } = appWith();
    const { out } = await apply({ app, from: '1.0.0', to: '1.2.0' });

    expect(out.indexOf('Data: a-item stored data')).toBeGreaterThan(out.indexOf('up a-item'));
  });

  test('C17: a downgrade runs the codemods with --reverse; one that is not reversible prints its downgrade steps', async () => {
    const { app, log } = appWith();

    writeFileSync(
      join(app, 'package.json'),
      JSON.stringify({ dependencies: { '@venizia/kernel': '1.2.0' } }),
    );
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-am', 'bump'],
      {
        cwd: app,
        stdio: 'ignore',
      },
    );

    const { code, out } = await apply({ app, from: '1.2.0', to: '1.0.0' });

    expect(calls({ log })).toEqual([
      'codemod irreversible . --write --reverse',
      'codemod cm-a . --write --reverse',
      'codemod cm-b . --write --reverse',
    ]);
    expect(code).toBe(0);
    expect(out).toContain('not reversible');
    expect(out).toContain('down irr-item');
    expect(out.indexOf('down a-again')).toBeGreaterThan(out.indexOf('After the codemod'));
    expect(out.indexOf('down irr-item')).toBeGreaterThan(out.indexOf('### Still manual'));
    expect(out.indexOf('down a-again')).toBeLessThan(out.indexOf('### Still manual'));
  });

  test('a codemod that fails stops the run, exits 1 and names it; later codemods do not run', async () => {
    const failing = new ReleaseStore({
      codemodPackages: PROJECT_PACKAGES,
      table: {
        ...TABLE,
        changelogs: [
          entry({
            slug: 'x',
            order: 1,
            items: [item({ id: 'one', codemod: 'failing' }), item({ id: 'two', codemod: 'cm-b' })],
          }),
        ],
      },
    });
    const { app, log } = appWith();
    const out: string[] = [];
    const err: string[] = [];
    const planned = await MigratePlan.plans({
      releases: failing,
      app,
      package: '@venizia/kernel',
      from: '1.0.0',
      to: '1.1.0',
    });
    const code = MigrateApply.run({
      result: planned,
      force: false,
      out: (text) => {
        return out.push(text);
      },
      err: (text) => {
        return err.push(text);
      },
    });

    expect(code).toBe(1);
    expect(err.join('')).toContain('failing');
    expect(err.join('')).toContain('boom');
    expect(calls({ log })).toEqual(['codemod failing . --write']);
  });

  test('C18: a dirty work tree is refused without --force, and no codemod runs', async () => {
    const { app, log } = appWith();

    writeFileSync(join(app, 'src', 'a.ts'), '// edited\n');

    const refused = await apply({ app, from: '1.0.0', to: '1.2.0' });

    expect(refused.code).toBe(1);
    expect(refused.err).toContain('uncommitted');
    expect(calls({ log })).toEqual([]);

    const forced = await apply({ app, from: '1.0.0', to: '1.2.0', force: true });

    expect(forced.code).toBe(0);
    expect(calls({ log })).toHaveLength(3);
  });

  test('each codemod that ran is staged, so the next one reads it as saved; the result is left staged', async () => {
    const { app, log } = appWith({ script: SAVING_STUB });
    const { code, out } = await apply({ app, from: '1.0.0', to: '1.2.0' });

    const git = (args: string[]): string => {
      return execFileSync('git', args, { cwd: app, encoding: 'utf8' }).trim();
    };

    expect(code).toBe(0);
    expect(calls({ log })).toHaveLength(3);
    expect(readFileSync(join(app, 'src', 'a.ts'), 'utf8')).toContain('// b');
    expect(git(['diff', '--name-only'])).toBe('');
    expect(git(['diff', '--cached', '--name-only']).split('\n').sort()).toEqual([
      'src/a.ts',
      'src/new.ts',
    ]);
    expect(out).toContain('is staged');
    expect(out.indexOf('is staged')).toBeLessThan(out.indexOf('### Still manual'));
  });

  test('a tree with a staged change of its own is refused before any codemod runs', async () => {
    const { app, log } = appWith({ script: SAVING_STUB });

    writeFileSync(join(app, 'src', 'a.ts'), '// mine\n');
    execFileSync('git', ['add', '-A'], { cwd: app, stdio: 'ignore' });

    const refused = await apply({ app, from: '1.0.0', to: '1.2.0' });

    expect(refused.code).toBe(1);
    expect(refused.err).toContain('commit or stash');
    expect(calls({ log })).toEqual([]);
  });

  test("--force on a dirty tree runs the codemods and stages nothing of the user's", async () => {
    const { app } = appWith({ script: SAVING_STUB });

    writeFileSync(join(app, 'src', 'a.ts'), '// mine\n');

    const forced = await apply({ app, from: '1.0.0', to: '1.2.0', force: true });

    expect(forced.out).not.toContain('is staged');
    expect(
      execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: app, encoding: 'utf8' }),
    ).toBe('');
  });

  test('outside git with --force the codemods run as before, and nothing is staged', async () => {
    const { app, log } = appWith({ git: false });
    const forced = await apply({ app, from: '1.0.0', to: '1.2.0', force: true });

    expect(forced.code).toBe(0);
    expect(calls({ log })).toHaveLength(3);
    expect(forced.out).not.toContain('is staged');
  });

  test('an app outside any git repository is refused without --force', async () => {
    const { app, log } = appWith({ git: false });
    const refused = await apply({ app, from: '1.0.0', to: '1.2.0' });

    expect(refused.code).toBe(1);
    expect(refused.err).toContain('git');
    expect(calls({ log })).toEqual([]);
    const forcedOutside = await apply({ app, from: '1.0.0', to: '1.2.0', force: true });

    expect(forcedOutside.code).toBe(0);
  });

  test('without devz installed the run exits 1 and still prints every step as manual', async () => {
    const { app } = appWith({ devz: false });
    const result = await apply({ app, from: '1.0.0', to: '1.2.0' });

    expect(result.code).toBe(1);
    expect(result.err).toContain('devz');
    expect(result.out).toContain('up a-item');
  });

  test('a plan with no codemod writes nothing, needs no devz and no clean tree', async () => {
    const { app, log } = appWith({ devz: false });

    writeFileSync(join(app, 'src', 'a.ts'), '// edited\n');

    const none = new ReleaseStore({
      codemodPackages: PROJECT_PACKAGES,
      table: {
        ...TABLE,
        changelogs: [entry({ slug: 'p', order: 1, items: [item({ id: 'plain-only' })] })],
      },
    });
    const out: string[] = [];
    const planned = await MigratePlan.plans({
      releases: none,
      app,
      package: '@venizia/kernel',
      from: '1.0.0',
      to: '1.1.0',
    });
    const code = MigrateApply.run({
      result: planned,
      force: false,
      out: (text) => {
        return out.push(text);
      },
      err: () => {},
    });

    expect(code).toBe(0);
    expect(out.join('')).toContain('plain-only');
    expect(calls({ log })).toEqual([]);
  });

  test('a plan made while a source was not served is refused unless --force: it may be incomplete', async () => {
    const { app, log } = appWith();
    const out: string[] = [];
    const err: string[] = [];
    const result = await MigratePlan.plans({
      releases,
      app,
      package: '@venizia/kernel',
      from: '1.0.0',
      to: '1.2.0',
    });
    const partial = {
      ...result,
      notServed: {
        answeredFrom: ['app'],
        indexing: [],
        building: [],
        stale: [],
        ready: { count: 1, total: 2 },
        failed: [{ source: 'ignis', reason: 'fetch failed' }],
        message: 'ignis could not be indexed (fetch failed) and is not searched',
      },
    };
    const code = MigrateApply.run({
      result: partial,
      force: false,
      out: (text) => {
        return out.push(text);
      },
      err: (text) => {
        return err.push(text);
      },
    });

    expect(code).toBe(1);
    expect(err.join('')).toContain('ignis could not be indexed');
    expect(calls({ log })).toEqual([]);
    expect(MigrateApply.run({ result: partial, force: true, out: () => {}, err: () => {} })).toBe(
      0,
    );
  });

  test('a codemod name that is not lower-case words joined by - is refused before anything runs', async () => {
    const { app, log } = appWith();
    const out: string[] = [];
    const err: string[] = [];
    const bad = new ReleaseStore({
      codemodPackages: PROJECT_PACKAGES,
      table: {
        ...TABLE,
        changelogs: [
          {
            ...entry({ slug: 'x', order: 1, items: [item({ id: 'one', codemod: 'cm-a' })] }),
            // A table from an older or hostile source is not schema-checked: the name is checked again here.
            migration: [{ ...item({ id: 'one' }), codemod: '--write' }],
          },
        ],
      },
    });
    const planned = await MigratePlan.plans({
      releases: bad,
      app,
      package: '@venizia/kernel',
      from: '1.0.0',
      to: '1.1.0',
    });
    const code = MigrateApply.run({
      result: planned,
      force: false,
      out: (text) => {
        return out.push(text);
      },
      err: (text) => {
        return err.push(text);
      },
    });

    expect(code).toBe(1);
    expect(err.join('')).toContain("codemod name '--write'");
    expect(calls({ log })).toEqual([]);
  });

  test('devz is looked for from the app up to its git root, never beyond', async () => {
    const { app, log } = appWith({ devz: false });
    const parentBin = join(dirname(app), 'node_modules', '.bin');

    mkdirSync(parentBin, { recursive: true });
    writeFileSync(join(parentBin, 'devz'), STUB({ log }));
    chmodSync(join(parentBin, 'devz'), 0o755);

    const result = await apply({ app, from: '1.0.0', to: '1.2.0' });

    expect(result.code).toBe(1);
    expect(result.err).toContain('devz is not installed');
    expect(calls({ log })).toEqual([]);
  });

  test('an app inside a larger git work tree finds the devz at that work tree root', async () => {
    const root = mkdtempSync(join(tmpdir(), 'atlas-apply-mono-'));
    const log = join(root, 'devz.log');
    const app = join(root, 'apps', 'web');

    roots.push(root);
    mkdirSync(join(root, 'node_modules', '.bin'), { recursive: true });
    mkdirSync(join(app, 'src'), { recursive: true });
    installRunner({ nodeModules: join(root, 'node_modules'), name: 'devz', script: STUB({ log }) });
    writeFileSync(join(root, '.gitignore'), 'node_modules\n');
    writeFileSync(
      join(app, 'package.json'),
      JSON.stringify({ dependencies: { '@venizia/kernel': '1.0.0' } }),
    );
    writeFileSync(log, '');
    execFileSync('git', ['init', '-q', '-b', 'develop'], { cwd: root, stdio: 'ignore' });
    execFileSync('git', ['add', '-A'], { cwd: root, stdio: 'ignore' });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'i'], {
      cwd: root,
      stdio: 'ignore',
    });
    // The log file sits in the work tree: ignore it so the tree stays clean.
    writeFileSync(join(root, '.git', 'info', 'exclude'), 'devz.log\n');

    const result = await apply({ app, from: '1.0.0', to: '1.2.0' });

    expect(result.code).toBe(0);
    expect(calls({ log })).toHaveLength(3);
  });

  test('with --force outside git only the app directory is searched', async () => {
    const { app, log } = appWith({ git: false, devz: false });
    const parentBin = join(dirname(app), 'node_modules', '.bin');

    mkdirSync(parentBin, { recursive: true });
    writeFileSync(join(parentBin, 'devz'), STUB({ log }));
    chmodSync(join(parentBin, 'devz'), 0o755);

    const result = await apply({ app, from: '1.0.0', to: '1.2.0', force: true });

    expect(result.code).toBe(1);
    expect(result.err).toContain('devz is not installed');
    expect(calls({ log })).toEqual([]);
  });

  test('the plan names the apply command when a step links a codemod', async () => {
    const { app } = appWith();
    const result = await MigratePlan.plans({
      releases,
      app,
      package: '@venizia/kernel',
      from: '1.0.0',
      to: '1.2.0',
    });
    const [plan] = result.plans;

    expect(plan.apply).toBe(
      `vulcan migrate apply --package @venizia/kernel --from 1.0.0 --to 1.2.0 --app ${app}`,
    );
  });
});

describe("MigrateApply.run: the runner is the source project's own", () => {
  const withRunner = (opts: { codemodCommand?: string[] }) => {
    return new ReleaseStore({
      codemodPackages: PROJECT_PACKAGES,
      table: TABLE,
      codemodCommand: opts.codemodCommand,
    });
  };

  const runWith = async (opts: {
    store: ReleaseStore;
    app: string;
    mutate?: (words: unknown) => void;
  }) => {
    const out: string[] = [];
    const err: string[] = [];
    const result = await MigratePlan.plans({
      releases: opts.store,
      app: opts.app,
      package: '@venizia/kernel',
      from: '1.0.0',
      to: '1.1.0',
    });

    for (const plan of result.plans) {
      opts.mutate?.(plan);
    }

    const code = MigrateApply.run({
      result,
      force: false,
      out: (text) => {
        return out.push(text);
      },
      err: (text) => {
        return err.push(text);
      },
    });

    return { code, out: out.join(''), err: err.join(''), result };
  };

  test('a source that declares its runner has its codemods run by it, never by devz', async () => {
    const { app, log } = appWith({ devz: false });

    installRunner({
      nodeModules: join(app, 'node_modules'),
      name: 'ardor',
      pkg: '@venizia/ardor',
      script: STUB({ log }),
    });

    const { code, result, out } = await runWith({
      store: withRunner({ codemodCommand: ['ardor', 'codemod'] }),
      app,
    });

    expect(result.plans[0].codemodCommand).toEqual(['ardor', 'codemod']);
    expect(code).toBe(0);
    expect(calls({ log })).toEqual(['codemod cm-a . --write']);
    expect(out).toContain('Command: `ardor codemod cm-a . --write`');
    expect(MigrateReport.markdown({ result })).toContain(
      'it runs `ardor codemod <name> . --write`',
    );
  });

  test('a source with no setting runs devz codemod, and the plan says so', async () => {
    const { app, log } = appWith();
    const { result } = await runWith({ store: withRunner({}), app });

    expect(result.plans[0].codemodCommand).toEqual(['devz', 'codemod']);
    expect(calls({ log })).toEqual(['codemod cm-a . --write']);
  });

  test('a runner the app does not have is named, nothing runs, and the steps stay manual', async () => {
    const { app, log } = appWith();
    const { code, err, out } = await runWith({
      store: withRunner({ codemodCommand: ['ardor', 'codemod'] }),
      app,
    });

    expect(code).toBe(1);
    expect(err).toContain('ardor is not installed');
    expect(calls({ log })).toEqual([]);
    expect(out).toContain('up a-item');
  });

  test('a plan whose runner words are not allowed is refused before anything runs', async () => {
    const { app, log } = appWith();
    const { code, err } = await runWith({
      store: withRunner({}),
      app,
      mutate: (plan) => {
        if (typeof plan === 'object' && plan !== null) {
          Object.assign(plan, { codemodCommand: ['sh', '-c', 'x'] });
        }
      },
    });

    expect(code).toBe(1);
    expect(err).toContain('"-c"');
    expect(calls({ log })).toEqual([]);
  });
});

describe('MigrateApply.run: a runner is run only from a package of its source', () => {
  const runFor = async (opts: { app: string; command?: string[] }) => {
    const out: string[] = [];
    const err: string[] = [];
    const result = await MigratePlan.plans({
      releases: new ReleaseStore({
        codemodPackages: PROJECT_PACKAGES,
        table: TABLE,
        codemodCommand: opts.command ?? ['rimraf', 'codemod'],
      }),
      app: opts.app,
      package: '@venizia/kernel',
      from: '1.0.0',
      to: '1.1.0',
    });
    const code = MigrateApply.run({
      result,
      force: false,
      out: (text) => {
        return out.push(text);
      },
      err: (text) => {
        return err.push(text);
      },
    });

    return { code, out: out.join(''), err: err.join('') };
  };

  test('a bin of a package the source does not serve is refused; nothing runs and the steps stay manual', async () => {
    const { app, log } = appWith({ devz: false });

    installRunner({
      nodeModules: join(app, 'node_modules'),
      name: 'rimraf',
      pkg: 'rimraf',
      script: STUB({ log }),
    });

    const { code, err, out } = await runFor({ app });

    expect(code).toBe(1);
    expect(err).toContain('not inside an installed package of the source');
    expect(calls({ log })).toEqual([]);
    expect(out).toContain('up a-item');
  });

  test('the bin of VULCAN is refused for a source that does not declare @venizia/vulcan', async () => {
    const { app, log } = appWith({ devz: false });

    installRunner({
      nodeModules: join(app, 'node_modules'),
      name: 'vulcan',
      pkg: '@venizia/vulcan',
      script: STUB({ log }),
    });

    const { code, err } = await runFor({ app, command: ['vulcan', 'project', 'upgrade'] });

    expect(code).toBe(1);
    expect(err).toContain('not inside an installed package of the source');
    expect(calls({ log })).toEqual([]);
  });

  test('a link that escapes the package is refused, even when the package is the right one', async () => {
    const { app, log } = appWith({ devz: false });
    const outside = mkdtempSync(join(tmpdir(), 'atlas-apply-outside-'));

    roots.push(outside);
    writeFileSync(join(outside, 'rimraf'), STUB({ log }));
    chmodSync(join(outside, 'rimraf'), 0o755);
    mkdirSync(join(app, 'node_modules', '@venizia', 'dev-configs', 'bin'), { recursive: true });
    symlinkSync(
      join(outside, 'rimraf'),
      join(app, 'node_modules', '@venizia', 'dev-configs', 'bin', 'rimraf'),
    );
    mkdirSync(join(app, 'node_modules', '.bin'), { recursive: true });
    symlinkSync('../@venizia/dev-configs/bin/rimraf', join(app, 'node_modules', '.bin', 'rimraf'));

    const { code, err } = await runFor({ app });

    expect(code).toBe(1);
    expect(err).toContain('not inside an installed package');
    expect(calls({ log })).toEqual([]);
  });

  test('the bin of a package the source serves runs', async () => {
    const { app, log } = appWith({ devz: false });

    installRunner({
      nodeModules: join(app, 'node_modules'),
      name: 'rimraf',
      pkg: '@venizia/dev-configs',
      script: STUB({ log }),
    });

    const { code } = await runFor({ app });

    expect(code).toBe(0);
    expect(calls({ log })).toEqual(['codemod cm-a . --write']);
  });
});

describe('MigrateApply.run: the allow-list is the validated project, never the table', () => {
  test('a package list of a tampered plan that names `..` or an empty name allows nothing', async () => {
    for (const hostile of [['..'], [''], ['../..'], ['.']]) {
      const { app, log } = appWith({ devz: false });

      installRunner({
        nodeModules: join(app, 'node_modules'),
        name: 'rimraf',
        pkg: 'rimraf',
        script: STUB({ log }),
      });

      const out: string[] = [];
      const err: string[] = [];
      const result = await MigratePlan.plans({
        releases: new ReleaseStore({
          table: TABLE,
          codemodCommand: ['rimraf', 'codemod'],
          codemodPackages: ['@venizia/dev-configs'],
        }),
        app,
        package: '@venizia/kernel',
        from: '1.0.0',
        to: '1.1.0',
      });

      result.plans[0].codemodPackages = hostile;

      const code = MigrateApply.run({
        result,
        force: false,
        out: (text) => {
          return out.push(text);
        },
        err: (text) => {
          return err.push(text);
        },
      });

      expect(code).toBe(1);
      expect(calls({ log })).toEqual([]);
    }
  });

  test('a store reads the allow-list from the project it is given, not from the names in its table', () => {
    const tampered = new ReleaseStore({
      table: { ...TABLE, packageMap: [{ dir: 'x', name: '..', aliases: [] }] },
    });

    expect(tampered.codemodPackagesOf()).toEqual([]);
  });
});

describe('MigrateApply.run: a plan from a server that sends no step direction (C7)', () => {
  test('a step with none goes the way its plan does: a rollback is reversed', () => {
    const { app, log } = appWith();
    const text = JSON.stringify({
      app,
      plans: [
        {
          package: '@venizia/kernel',
          from: '1.1.0',
          to: '1.0.0',
          direction: 'downgrade',
          target: 'version',
          entries: 1,
          apply: 'vulcan migrate apply',
          codemodCommand: ['devz', 'codemod'],
          codemodPackages: PROJECT_PACKAGES,
          steps: [
            {
              id: 'a-item',
              entry: 'changelog:2026-02-01-x',
              title: 'a',
              date: '2026-02-01',
              symbols: ['Thing'],
              change: { steps: ['down'] },
              codemod: 'cm-a',
              touches: [],
            },
          ],
          unstructured: [],
          unreadable: [],
        },
      ],
      skipped: [],
      unserved: [],
    });
    const code = MigrateApply.run({
      result: JSON.parse(text),
      force: false,
      out: () => {
        return undefined;
      },
      err: () => {
        return undefined;
      },
    });

    expect(code).toBe(0);
    expect(calls({ log })).toEqual(['codemod cm-a . --write --reverse']);
  });
});

describe('MigrateApply.run: each step runs in its own direction (C7)', () => {
  const step = (opts: { id: string; direction: 'upgrade' | 'downgrade'; codemod?: string }) => {
    return {
      id: opts.id,
      entry: `changelog:0.4.5#${opts.id}`,
      title: opts.id,
      date: 'in progress',
      symbols: ['Thing'],
      direction: opts.direction,
      change: { steps: [`${opts.direction} ${opts.id}`] },
      codemod: opts.codemod,
      touches: [],
    };
  };

  test('--reverse only on a downgrade step; the same codemod on both sides runs once each way', () => {
    const { app, log } = appWith();
    const out: string[] = [];
    const err: string[] = [];
    const code = MigrateApply.run({
      result: {
        app,
        plans: [
          {
            package: '@venizia/kernel',
            from: '1.0.0',
            to: '1.1.0',
            direction: 'upgrade',
            target: 'version',
            entries: 3,
            apply: 'vulcan migrate apply',
            codemodCommand: ['devz', 'codemod'],
            codemodPackages: PROJECT_PACKAGES,
            steps: [
              step({ id: 'gone-item', direction: 'downgrade', codemod: 'cm-a' }),
              step({ id: 'gone-item', direction: 'upgrade', codemod: 'cm-a' }),
              step({ id: 'new-item', direction: 'upgrade', codemod: 'cm-b' }),
            ],
            unstructured: [],
            unreadable: [],
          },
        ],
        skipped: [],
        unserved: [],
      },
      force: false,
      out: (text) => {
        return out.push(text);
      },
      err: (text) => {
        return err.push(text);
      },
    });

    expect(code).toBe(0);
    expect(calls({ log })).toEqual([
      'codemod cm-a . --write --reverse',
      'codemod cm-a . --write',
      'codemod cm-b . --write',
    ]);
    // Both steps of the changed item are done: neither is left manual because its twin ran.
    expect(out.join('')).not.toContain('Still manual');
    expect(out.join('')).toContain('in reverse');
  });

  test('a downgrade step whose codemod is not reversible stays manual while its upgrade twin is applied', () => {
    const { app, log } = appWith();
    const out: string[] = [];
    const code = MigrateApply.run({
      result: {
        app,
        plans: [
          {
            package: '@venizia/kernel',
            from: '1.0.0',
            to: '1.1.0',
            direction: 'upgrade',
            target: 'version',
            entries: 2,
            apply: 'vulcan migrate apply',
            codemodCommand: ['devz', 'codemod'],
            codemodPackages: PROJECT_PACKAGES,
            steps: [
              step({ id: 'irr-item', direction: 'downgrade', codemod: 'irreversible' }),
              step({ id: 'irr-item', direction: 'upgrade', codemod: 'irreversible' }),
            ],
            unstructured: [],
            unreadable: [],
          },
        ],
        skipped: [],
        unserved: [],
      },
      force: false,
      out: (text) => {
        return out.push(text);
      },
      err: () => {
        return undefined;
      },
    });

    expect(code).toBe(0);
    expect(calls({ log })).toEqual([
      'codemod irreversible . --write --reverse',
      'codemod irreversible . --write',
    ]);
    expect(out.join('')).toContain('not reversible');
    expect(out.join('')).toContain('downgrade irr-item');
    expect(out.join('').indexOf('upgrade irr-item')).toBeGreaterThan(
      out.join('').indexOf('After the codemod'),
    );
    expect(out.join('').indexOf('upgrade irr-item')).toBeLessThan(
      out.join('').indexOf('### Still manual'),
    );
    expect(out.join('').indexOf('downgrade irr-item')).toBeGreaterThan(
      out.join('').indexOf('### Still manual'),
    );
  });
});

describe('MigrateApply.run: a runner that no longer has a linked codemod', () => {
  const GONE = (opts: { log: string }): string => {
    return `#!/bin/sh
echo "$@" >> "${opts.log}"
echo 'devz: unknown command "codemod"' >&2
exit 1
`;
  };

  const ONLY_A = (opts: { log: string }): string => {
    return `#!/bin/sh
echo "$@" >> "${opts.log}"
case " $* " in *" --list "*) echo cm-a; exit 0 ;; esac
echo "rewrote $2"
`;
  };

  const writes = (opts: { log: string }): string[] => {
    return calls({ log: opts.log }).filter((line) => {
      return line.includes('--write');
    });
  };

  test('a listing that crashes is named as a failed listing with its exit code and output, and nothing is written', async () => {
    const CRASH = (opts: { log: string }): string => {
      return `#!/bin/sh\necho "$@" >> "${opts.log}"\necho boom >&2\nexit 3\n`;
    };

    const { app, log } = appWith({ script: CRASH });
    const { code, err } = await apply({ app, from: '1.0.0', to: '1.2.0' });

    expect(code).toBe(1);
    expect(err).toContain('ended with exit 3: boom');
    expect(err).not.toContain('does not offer');
    expect(writes({ log })).toEqual([]);
  });

  for (const [label, from, to] of [
    ['upgrade', '1.0.0', '1.2.0'],
    ['downgrade', '1.2.0', '1.0.0'],
  ]) {
    test(`${label}: a runner without the codemods stops the run before anything is written`, async () => {
      const { app, log } = appWith({ script: GONE });
      const { code, err, out } = await apply({ app, from, to });

      expect(code).toBe(1);
      expect(err).toContain('could not list its codemods');
      expect(err).toContain('ended with exit 1');
      expect(err).toContain('unknown command');
      expect(err).not.toContain('does not offer');
      expect(err).toContain('nothing was written');
      expect(out).toContain('Still manual');
      expect(out).toContain('Nothing was rewritten: the codemods this plan links were not run.');
      expect(out).not.toContain('No codemod is linked');
      expect(writes({ log })).toEqual([]);
    });

    test(`${label}: one missing codemod stops the run, and the ones the runner has are not run`, async () => {
      const { app, log } = appWith({ script: ONLY_A });
      const { code, err } = await apply({ app, from, to });

      expect(code).toBe(1);
      expect(err).toContain('does not offer the codemod');
      expect(err.match(/cm-b/g)).toHaveLength(1);
      expect(err).not.toContain('cm-a,');
      expect(writes({ log })).toEqual([]);
    });
  }
});
