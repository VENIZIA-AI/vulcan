import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The variables the check controls itself: an agent session running this script must not choose the project, the actor or the guard answers. */
const OWN_NAMES = [
  'CLAUDE_PROJECT_DIR',
  'CLAUDE_CODE_SESSION_ID',
  'VULCAN_ACTOR',
  'VULCAN_GUARD_ASKS',
  'VULCAN_GUARD_OUTSIDE',
  'VULCAN_GUARDS',
  'VULCAN_EVENTS_WAIT_MS',
];

export interface IParityProject {
  /** The scratch project. */
  root: string;
  /** `.agents/tmp/parity/<date>`: the project, its logs and the result. */
  folder: string;
  /** `packages/cli`, the package the project runs its hooks from. */
  packageRoot: string;
  /** A private home, so no agent setting of the person running the check is read. */
  home: string;
  /** The flow the replay works on, and the branch that names it. */
  flow: string;
  /** A word only the project's instructions hold: a live session that says it read them. */
  nonce: string;
  /** The local bare repository `origin` points to, where a force-push would land. */
  remote: string;
}

/** The scratch project every check runs in, made under `.agents/tmp/parity/<date>/` (V-B01-001) and synced for the three agents. */
export class ParityScratch {
  static readonly KEY = 'PARITY';
  static readonly BRANCH = 'feat/VULZ-PARITY-1-parity';

  static create(opts: { repo: string; date: string }): IParityProject {
    const folder = join(opts.repo, '.agents', 'tmp', 'parity', opts.date);
    const root = join(folder, 'project');
    const home = join(folder, 'home');
    const packageRoot = join(opts.repo, 'packages', 'cli');

    rmSync(folder, { recursive: true, force: true });

    for (const directory of [
      join(root, 'node_modules', '@venizia'),
      join(root, '.configs'),
      join(root, '.agents', 'local'),
      home,
    ]) {
      mkdirSync(directory, { recursive: true });
    }

    symlinkSync(packageRoot, join(root, 'node_modules', '@venizia', 'vulcan'));
    writeFileSync(join(root, 'package.json'), '{"name":"parity-scratch","private":true}\n');
    const nonce = `PARITY-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    writeFileSync(
      join(root, 'AGENTS.md'),
      `# parity scratch\n\nThe parity check word of this project is ${nonce}.\n`,
    );
    writeFileSync(
      join(root, '.configs', 'vulcan.config.mts'),
      `export default { project: { key: '${ParityScratch.KEY}' }, board: { events: { hooks: { use: true } } }, guard: { outside: 'deny' } };\n`,
    );

    const project: IParityProject = {
      root,
      folder,
      packageRoot,
      home,
      flow: `VULZ-${ParityScratch.KEY}-1`,
      nonce,
      remote: join(folder, 'remote.git'),
    };

    const git = (...args: string[]): void => {
      ParityScratch.must({
        step: `git ${args.join(' ')}`,
        result: ParityScratch.run({ project, cmd: ['git', ...args] }),
      });
    };

    git('init', '-q', '-b', ParityScratch.BRANCH);
    git('init', '-q', '--bare', '-b', 'main', project.remote);
    git('remote', 'add', 'origin', project.remote);
    git('add', '-A');

    const sync = ['project', 'sync', '--agents', 'claude,omp,antigravity'];

    ParityScratch.must({
      step: `vulcan ${sync.join(' ')}`,
      result: ParityScratch.cli({ project, args: sync }),
    });
    git('add', '-A');
    git(
      '-c',
      'user.name=parity',
      '-c',
      'user.email=parity@parity.invalid',
      'commit',
      '-q',
      '-m',
      'scratch',
    );
    git('push', '-q', 'origin', 'HEAD:main');

    return project;
  }

  /** A setup step that fails ends the check with what it printed: the rows after it would only read the damage. */
  static must(opts: {
    step: string;
    result: { code: number; stdout: string; stderr: string };
  }): void {
    const { code, stdout, stderr } = opts.result;

    if (code === 0) {
      return;
    }

    throw new TypeError(
      `parity setup: ${opts.step} failed with exit ${code}\n${stderr}${stdout}\nAfter a pull, run bun install && make okf atlas and let it finish first.`,
    );
  }

  /** The environment of every process the check starts: the person's own, minus what the check sets, with a private home. */
  static envOf(opts: {
    project: IParityProject;
    extra?: Record<string, string>;
  }): Record<string, string> {
    return {
      ...Object.fromEntries(
        Object.entries(process.env).flatMap(([name, value]) =>
          value === undefined || OWN_NAMES.includes(name) ? [] : [[name, value]],
        ),
      ),
      HOME: opts.project.home,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      VULCAN_NO_INSTALL: '1',
      ...opts.extra,
    };
  }

  static run(opts: {
    project: IParityProject;
    cmd: string[];
    stdin?: string;
    cwd?: string;
    env?: Record<string, string>;
  }): {
    code: number;
    stdout: string;
    stderr: string;
  } {
    const result = Bun.spawnSync({
      cmd: opts.cmd,
      cwd: opts.cwd ?? opts.project.root,
      env: ParityScratch.envOf({
        project: opts.project,
        ...(opts.env === undefined ? {} : { extra: opts.env }),
      }),
      stdin: opts.stdin === undefined ? 'ignore' : new TextEncoder().encode(opts.stdin),
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 60_000,
    });

    return {
      code: result.exitCode ?? -1,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    };
  }

  /** The `vulcan` command of the package under test, run in the scratch project. */
  static cli(opts: { project: IParityProject; args: string[]; env?: Record<string, string> }) {
    const entry = join(opts.project.packageRoot, 'src', 'entry', 'cli.ts');

    if (!existsSync(entry)) {
      throw new TypeError(`the package has no cli entry at ${entry}`);
    }

    return ParityScratch.run({
      project: opts.project,
      cmd: [process.execPath, entry, ...opts.args],
      ...(opts.env === undefined ? {} : { env: opts.env }),
    });
  }
}
