import { RuleStore } from '../../rules/index.ts';

/** The whole text of a shipped rule, whitespace collapsed: what a test looks a fact up in. */
export const bodyOf = (opts: { id: string }): string => {
  return (
    RuleStore.files().find((rule) => {
      return rule.id === opts.id;
    })?.body ?? ''
  );
};
