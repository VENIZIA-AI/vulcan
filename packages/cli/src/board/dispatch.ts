import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ExitCodes } from '../common/constants.ts';
import type { ICommandContext } from '../common/index.ts';
import { VULCAN_VERSION } from '../common/paths.ts';
import { Fallback } from '../common/fallback.ts';
import { RecordValue } from '../common/record.ts';

/** The package that holds the board; the cli never imports it, so it runs it as a child process. */
const PACKAGE = '@venizia/vulcan-board';
const BIN = 'vulcan-board';

/**
 * `vulcan board show` and `vulcan board serve`: run the `@venizia/vulcan-board` of the project, at this cli's version,
 * with the same arguments, and answer its exit code. A SIGINT or SIGTERM sent to this process is passed on, so stopping
 * the `vulcan` process stops the board; the board takes a second signal during its stop as the same request.
 */
export class BoardDispatch {
  static async run(opts: ICommandContext): Promise<number> {
    const bin = BoardDispatch.binOf({ from: [opts.cwd, import.meta.dir] });

    if (typeof bin === 'string') {
      process.stderr.write(`board: ${bin}\n`);

      return ExitCodes.USAGE;
    }

    const child = Bun.spawn([process.execPath, bin.path, ...opts.args], {
      cwd: opts.cwd,
      stdio: ['inherit', 'inherit', 'inherit'],
    });

    const forward = (signal: NodeJS.Signals): void => {
      child.kill(signal);
    };

    process.on('SIGINT', forward);
    process.on('SIGTERM', forward);

    try {
      const result = await child.exited;

      return result;
    } finally {
      process.off('SIGINT', forward);
      process.off('SIGTERM', forward);
    }
  }

  /**
   * The board's entry, or why it cannot run: not installed, another version, or not built. It is looked up from each
   * folder of `from` in turn: the project, where the install put it, then beside this cli.
   */
  static binOf(opts: { from: string[] }): { path: string } | string {
    const install = `run bun add -d --exact ${PACKAGE}@${VULCAN_VERSION}`;
    const resolveFrom = (directory: string): string | undefined =>
      Fallback.of({
        read: () => Bun.resolveSync(`${PACKAGE}/package.json`, directory),
        orElse: undefined,
      });
    const manifestPath = opts.from.map(resolveFrom).find((path) => path !== undefined);

    if (manifestPath === undefined) {
      return `${PACKAGE} is not installed: ${install}`;
    }

    const manifest: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const version = RecordValue.isRecord(manifest) ? manifest.version : undefined;
    const bins = RecordValue.isRecord(manifest) ? manifest.bin : undefined;
    const entry = RecordValue.isRecord(bins) ? bins[BIN] : undefined;

    if (version !== VULCAN_VERSION) {
      return `${PACKAGE} is ${String(version)}, this vulcan is ${VULCAN_VERSION}: ${install}`;
    }

    const path = typeof entry === 'string' ? join(dirname(manifestPath), entry) : undefined;

    if (path === undefined || !existsSync(path)) {
      return `${PACKAGE} has no ${String(entry)}: reinstall it, or run make build in its repository`;
    }

    return { path };
  }
}
