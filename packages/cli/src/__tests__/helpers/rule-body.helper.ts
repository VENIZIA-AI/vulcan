import { RuleStore } from '../../rules/index.ts';

/** The whole text of a shipped rule, whitespace collapsed: what a test looks a fact up in. */
export const bodyOf = (opts: { id: string }): string =>
  RuleStore.files().find((rule) => rule.id === opts.id)?.body ?? '';
