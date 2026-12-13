/**
 * After a publish the registry and the tarball URLs lag by minutes: IGNIS's tarball answered 404 for about eight
 * minutes after `npm view` showed the version, and a consumer that installs it at once gets that 404. The release is
 * reported done only when every tarball of the train answers 200.
 *
 * A CDN may keep the 404 of a URL for minutes, so each poll asks a URL of its own (`?t=`); the URL an installer asks
 * is checked once that one answers.
 */

import { ReleaseConstants } from './release-args.ts';

interface ITarballTarget {
  name: string;
  version: string;
}

interface ITarballWait {
  ready: ITarballTarget[];
  missing: ITarballTarget[];
}

/** The packument an installer resolves from: shorter than the full one `npm view` reads, and cached apart from it. */
const INSTALL_PACKUMENT = 'application/vnd.npm.install-v1+json';

export class ReleaseWait {
  /** The tarball of a version as an installer finds it; `undefined` while the registry does not offer the version to one. */
  static async tarballUrlOf(opts: {
    name: string;
    version: string;
    request?: (url: string, init: { headers: Record<string, string> }) => Promise<Response>;
  }): Promise<string | undefined> {
    const request = opts.request ?? fetch;

    try {
      const response = await request(`https://registry.npmjs.org/${opts.name}`, {
        headers: { accept: INSTALL_PACKUMENT },
      });

      if (response.status !== 200) {
        return undefined;
      }

      const packument: { versions?: Record<string, { dist?: { tarball?: string } }> } =
        await response.json();

      return packument.versions?.[opts.version]?.dist?.tarball;
    } catch {
      return undefined;
    }
  }

  /** The status a HEAD request gets; 0 when nothing answers. Only a 200 counts as served. */
  static async headStatusOf(opts: { url: string }): Promise<number> {
    try {
      const response = await fetch(opts.url, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      });

      return response.status;
    } catch {
      return 0;
    }
  }

  /**
   * Polls every target not yet served until all answer 200 or `timeoutMs` has passed. A version whose tarball URL the
   * registry cannot show yet (`urlOf` returns `undefined`) waits like a 404; any status but 200 is not served.
   */
  static async waitForTarballs(opts: {
    targets: ITarballTarget[];
    urlOf: (target: ITarballTarget) => string | undefined | Promise<string | undefined>;
    statusOf: (url: string) => Promise<number>;
    now: () => number;
    sleep: (ms: number) => Promise<void>;
    timeoutMs: number;
    intervalMs: number;
    onWait?: (missing: ITarballTarget[]) => void;
  }): Promise<ITarballWait> {
    const deadline = opts.now() + opts.timeoutMs;
    const ready: ITarballTarget[] = [];
    let pending = [...opts.targets];

    while (pending.length > 0) {
      const stillPending: ITarballTarget[] = [];

      for (const target of pending) {
        const url = await opts.urlOf(target);

        const isServed =
          url !== undefined &&
          (await opts.statusOf(`${url}?t=${opts.now()}`)) === 200 &&
          (await opts.statusOf(url)) === 200;

        if (isServed) {
          ready.push(target);
        } else {
          stillPending.push(target);
        }
      }

      pending = stillPending;

      if (pending.length === 0 || opts.now() >= deadline) {
        break;
      }

      opts.onWait?.(pending);
      await opts.sleep(opts.intervalMs);
    }

    const order = (target: ITarballTarget): number => opts.targets.indexOf(target);

    return { ready: ready.sort((a, b) => order(a) - order(b)), missing: pending };
  }
}

/** `--version <version> <package name>...`: waits until an installer can get each one; exit 1 when one never is. */
const main = async (): Promise<void> => {
  const [flag, version, ...names] = process.argv.slice(2);

  if (flag !== '--version' || version === undefined || names.length === 0) {
    console.error('release-wait: --version <version> <package name>...');
    process.exit(2);
  }

  const { missing } = await ReleaseWait.waitForTarballs({
    targets: names.map((name) => ({ name, version })),
    urlOf: (target) => ReleaseWait.tarballUrlOf(target),
    statusOf: (url) => ReleaseWait.headStatusOf({ url }),
    now: Date.now,
    sleep: Bun.sleep,
    timeoutMs: ReleaseConstants.TARBALL_WAIT_MS,
    intervalMs: ReleaseConstants.TARBALL_POLL_MS,
  });

  if (missing.length > 0) {
    console.error(
      `release-wait: still not installable after ${ReleaseConstants.TARBALL_WAIT_MS / 60_000} minutes: ${missing.map((target) => `${target.name}@${version}`).join(', ')}`,
    );
    process.exit(1);
  }

  console.log(`release-wait: installable at ${version}: ${names.join(', ')}`);
};

if (import.meta.main) {
  await main();
}
