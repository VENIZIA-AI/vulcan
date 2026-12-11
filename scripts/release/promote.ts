/**
 * Points the release's dist-tag at the new version, for every package of the train, once an installer can get all of
 * them. The publish goes to the `staging` tag: npm offers a package minutes before its tarball and its siblings are
 * served, and an install in that time ends half done, with guards that cannot run.
 *
 *   bun scripts/release/promote.ts --version <version> --tag <dist-tag> <package name>...
 */
import { ReleaseWait } from './release-wait.ts';

interface ITarget {
  name: string;
  version: string;
}

const WAIT_MS = 20 * 60_000;
const POLL_MS = 10_000;
const NPM_ATTEMPTS = 3;

export class ReleasePromote {
  /**
   * `true` when every package is on the tag. No tag moves while one package is not served; a tag already at the
   * version or past it is left, so the step is safe to run again.
   */
  static async run(opts: {
    names: string[];
    version: string;
    tag: string;
    wait: (targets: ITarget[]) => Promise<{ ready: ITarget[]; missing: ITarget[] }>;
    read: (opts: { name: string }) => Record<string, string | undefined>;
    move: (opts: { name: string; version: string; tag: string }) => void;
    log: (line: string) => void;
  }): Promise<boolean> {
    const { version, tag } = opts;
    const { missing } = await opts.wait(opts.names.map((name) => ({ name, version })));

    if (missing.length > 0) {
      opts.log(
        `promote: not served: ${missing.map((target) => `${target.name}@${target.version}`).join(', ')} - '${tag}' is not moved for any package`,
      );

      return false;
    }

    let isDone = true;

    for (const name of opts.names) {
      try {
        const current = opts.read({ name })[tag];

        if (current !== undefined && Bun.semver.order(current, version) >= 0) {
          opts.log(`promote: ${name} '${tag}' is ${current} - unchanged`);
          continue;
        }

        opts.move({ name, version, tag });
        opts.log(`promote: ${name} '${tag}' -> ${version}`);
      } catch (error) {
        isDone = false;
        opts.log(
          `::error::promote: ${name} '${tag}' was not moved (${error instanceof Error ? error.message : String(error)}) - by hand: npm dist-tag add ${name}@${version} ${tag}`,
        );
      }
    }

    return isDone;
  }
}

const runNpm = (opts: { args: string[] }): string => {
  const child = Bun.spawnSync(['npm', ...opts.args], { stdout: 'pipe', stderr: 'pipe' });

  if (child.exitCode !== 0) {
    throw new Error(`npm ${opts.args.join(' ')}: ${child.stderr.toString().trim()}`);
  }

  return child.stdout.toString();
};

const main = async (): Promise<void> => {
  const args = process.argv.slice(2);
  const [versionFlag, version, tagFlag, tag, ...names] = args;

  if (versionFlag !== '--version' || tagFlag !== '--tag' || !version || !tag || !names.length) {
    console.error('promote: --version <version> --tag <dist-tag> <package name>...');
    process.exit(2);
  }

  const isDone = await ReleasePromote.run({
    names,
    version,
    tag,
    wait: (targets) =>
      ReleaseWait.waitForTarballs({
        targets,
        urlOf: (target) => ReleaseWait.tarballUrlOf(target),
        statusOf: (url) => ReleaseWait.headStatusOf({ url }),
        now: Date.now,
        sleep: Bun.sleep,
        timeoutMs: WAIT_MS,
        intervalMs: POLL_MS,
      }),
    read: ({ name }) =>
      JSON.parse(runNpm({ args: ['view', name, 'dist-tags', '--json', '--prefer-online'] })),
    move: ({ name, version: target, tag: distTag }) => {
      for (let attempt = 1; ; attempt++) {
        try {
          runNpm({ args: ['dist-tag', 'add', `${name}@${target}`, distTag] });

          return;
        } catch (error) {
          if (attempt === NPM_ATTEMPTS) {
            throw error;
          }
        }
      }
    },
    log: (line) => console.log(line),
  });

  process.exit(isDone ? 0 : 1);
};

if (import.meta.main) {
  await main();
}
