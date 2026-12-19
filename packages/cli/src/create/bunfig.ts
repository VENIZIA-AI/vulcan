export class Bunfig {
  /**
   * The root `bunfig.toml` `init` writes: Bun's telemetry off, and nothing else. The format and lint
   * settings are `.configs/formatters/fmt.toml` and `.configs/linters/lint.toml`, which the project's
   * scripts hand to Bun with `--config`; a `[fmt]` here would be a second copy that `bun fmt` reads when the
   * flag is missing. No `minimumReleaseAge`: a gate of a few days fails a fresh install whose version floors
   * are the latest releases (measured on a real project: ten packages), so it stays out; Phat's rule is floors
   * at the latest.
   */
  static render(): string {
    return [
      '# What only the root bunfig.toml can hold: bun test and the runtime read no other file.',
      '# The format and lint settings sit in .configs/formatters/fmt.toml and .configs/linters/lint.toml.',
      'telemetry = false',
      '',
    ].join('\n');
  }
}
