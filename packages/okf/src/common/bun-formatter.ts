import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { StderrLogger } from './stderr-logger.ts';

/** Formats text the way `bun fmt` does, with the project's own format settings when it has them. */
export class BunFormatter {
  /** The format settings of a project, which its `fmt` script hands to Bun with `--config`. */
  static readonly FORMAT_CONFIG = '.configs/formatters/fmt.toml';

  /**
   * `text` as `bun fmt` formats the file named `opts.file` (only the extension and name matter: the
   * text goes in on stdin). A file VULCAN writes this way is what `bun fmt --check` accepts, so a
   * regenerate never turns lint red, and no copy of Bun's rules (key order, array layout) lives here.
   * With `root`, the project's `.configs/formatters/fmt.toml` is the format when it is there: without
   * `--config`, `bun fmt` reads the `bunfig.toml` of the folder it runs in or above it, which is not the
   * project's format. `--no-script` keeps a `fmt` script from taking over. Bun is the runtime
   * (`engines`), so `process.execPath` is it. When bun fmt fails the text comes back unchanged and the
   * reason is printed: `make lint` flags the file.
   */
  static format(opts: { text: string; file: string; root?: string }): string {
    const config =
      opts.root === undefined ? undefined : join(opts.root, BunFormatter.FORMAT_CONFIG);
    const flags = config !== undefined && existsSync(config) ? [`--config=${config}`] : [];
    const result = Bun.spawnSync(
      [process.execPath, ...flags, 'fmt', '--no-script', '--stdin-filepath', opts.file],
      { stdin: Buffer.from(opts.text), stdout: 'pipe', stderr: 'pipe' },
    );

    if (result.exitCode !== 0) {
      StderrLogger.note(
        `[BunFormatter.format] bun fmt exited ${result.exitCode}, ${opts.file} is left as rendered | ${result.stderr.toString().trim()}`,
      );

      return opts.text;
    }

    return result.stdout.toString();
  }
}
