interface IPresetIssue {
  path: (string | number)[];
  message: string;
}

/** What the app preset schema and the lib preset schema both refuse; each reports them in its own order. */
export class PresetSchemaChecks {
  /** A check is run as `bun run <check>`; an entry that is not a script could be a bun flag. */
  static checkIssues(opts: { checks: string[]; scripts: Record<string, string> }): IPresetIssue[] {
    return opts.checks.flatMap((check, index) => {
      return Object.hasOwn(opts.scripts, check)
        ? []
        : [{ path: ['checks', index], message: `"${check}" is not a key of scripts` }];
    });
  }

  static importIssues(opts: { imports: Record<string, string> }): IPresetIssue[] {
    return Object.keys(opts.imports)
      .filter((key) => {
        return !key.startsWith('#');
      })
      .map((key) => {
        return {
          path: ['imports', key],
          message: `"${key}" is not a subpath import: a key starts with #`,
        };
      });
  }
}
