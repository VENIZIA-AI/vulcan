/** A rule as far as an ID lookup reads it: its ID and the IDs it had before. */
export interface IRuleNames {
  id: string;
  aliases: string[];
}

/** The one place that says which rule an ID names: a rule is named by its own ID and by each alias it lists. */
export class RuleAliases {
  /** True when `id` is the rule's own ID or one of its aliases. */
  static isNamed(opts: { rule: IRuleNames; id: string }): boolean {
    return opts.rule.id === opts.id || opts.rule.aliases.includes(opts.id);
  }

  /** The ID the rule that lists `id` as an alias goes by now; an ID no rule lists, or a current one, comes back as it is. */
  static canonicalOf(opts: { id: string; rules: IRuleNames[] }): string {
    return (
      opts.rules.find((rule) => {
        return rule.aliases.includes(opts.id);
      })?.id ?? opts.id
    );
  }
}
