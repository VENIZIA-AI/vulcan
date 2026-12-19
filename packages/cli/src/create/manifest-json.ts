import { BunFormatter } from '@venizia/vulcan-okf';

export class ManifestJSON {
  /**
   * A package.json as `bun fmt` wants it: Bun's own key order (name, version, ... scripts, dependencies A to Z).
   * `root` is the project whose `.configs/formatters/fmt.toml` sets the format.
   */
  static render(opts: { value: unknown; root?: string }): string {
    return BunFormatter.format({
      text: `${JSON.stringify(opts.value, null, 2)}\n`,
      file: 'package.json',
      root: opts.root,
    });
  }
}
