import { RulesCorpus } from '@venizia/vulcan-atlas';
import { join } from 'node:path';
import { BASE_DIRECTORY, ExitCodes } from '../common/index.ts';
import type { ICommandContext } from '../common/index.ts';
import { ConfigLoader } from '../config/index.ts';
import { ProjectRules, RuleConstants, RuleLayout, RuleSlots, RuleStore } from '../rules/index.ts';

const USAGE = [
  'usage: vulcan rules search "<2-5 words>" [--get <n>]',
  '       vulcan rules get <id>[,<id>...]',
  '       vulcan rules list [--group <group>[,<group>...]] [--topic <topic>]',
].join('\n');

/** The count `--get` takes: digits only, no sign, exponent, prefix or space. */
const POSITIVE_INTEGER = /^[1-9]\d*$/;

/** The named rules in full, each with the options and the chosen mode when it has slots. */
const readRules = (opts: {
  lookup: { root: string; packs: string[]; shipped: string };
  slots: ReturnType<typeof RuleSlots.read>;
  chosen: Record<string, string | undefined>;
  ids: string[];
}) => {
  return RulesCorpus.get({ ...opts.lookup, ids: opts.ids }).map((rule) => {
    const slot = opts.slots[rule.id];

    return slot === undefined
      ? rule
      : {
          ...rule,
          options: Object.fromEntries(
            Object.entries(slot.options).map(([name, option]) => {
              return [name, option.text];
            }),
          ),
          chosen: opts.chosen[rule.id],
        };
  });
};

/** The value after `flag`, or `undefined` when the flag is absent. */
const valueOf = (opts: { args: string[]; flag: string }): string | undefined => {
  const at = opts.args.indexOf(opts.flag);

  return at === -1 ? undefined : opts.args[at + 1];
};

/**
 * `vulcan rules search | get | list`: one lookup of the rules the project follows, as JSON. The rules are the shipped ones of
 * the packs in the config and the project's own in `.agents/rules`, read live by the atlas corpus `rules`.
 */
export const runRulesCommand = async (opts: ICommandContext): Promise<number> => {
  const [subcommand, ...rest] = opts.args;
  const words = rest.filter((word, index) => {
    return !word.startsWith('-') && !rest[index - 1]?.startsWith('--');
  });

  const hasGet = rest.includes('--get');
  const getCount = valueOf({ args: rest, flag: '--get' }) ?? '';
  const isBad =
    (subcommand === 'search' &&
      (words.length !== 1 ||
        rest.length !== (hasGet ? 3 : 1) ||
        (hasGet && !POSITIVE_INTEGER.test(getCount)))) ||
    (subcommand === 'get' && (words.length !== 1 || rest.length !== 1)) ||
    (subcommand === 'list' && (words.length !== 0 || hasGet)) ||
    !['search', 'get', 'list'].includes(subcommand ?? '');

  if (isBad) {
    process.stderr.write(`${USAGE}\n`);

    return ExitCodes.USAGE;
  }

  const loaded = await ConfigLoader.load({ root: opts.cwd });

  if (!loaded.ok) {
    process.stderr.write(`vulcan rules: ${loaded.error}\n`);

    return ExitCodes.FAILURE;
  }

  if (RuleLayout.hasOldFile({ root: opts.cwd })) {
    process.stderr.write(
      `vulcan rules: ${ProjectRules.FILE} is the old layout and its rules are not read; run \`vulcan config codemod rules-tree --write\`\n`,
    );
  }

  const lookup = {
    root: opts.cwd,
    packs: loaded.config.packs,
    shipped: join(BASE_DIRECTORY, RuleConstants.RULES_FOLDER),
  };
  const [first = ''] = words;
  const slots = RuleSlots.read();
  const result =
    subcommand === 'search'
      ? hasGet
        ? {
            hits: readRules({
              lookup,
              slots,
              chosen: RuleStore.canonicalChoices({ chosen: loaded.config.rules }),
              ids: RulesCorpus.search({ ...lookup, query: first })
                .slice(0, Number(getCount))
                .map((hit) => {
                  return hit.id;
                }),
            }),
          }
        : RulesCorpus.search({ ...lookup, query: first })
      : subcommand === 'get'
        ? readRules({
            lookup,
            slots,
            chosen: RuleStore.canonicalChoices({ chosen: loaded.config.rules }),
            ids: first.split(',').filter((id) => {
              return id !== '';
            }),
          })
        : RulesCorpus.list({
            ...lookup,
            groups: valueOf({ args: rest, flag: '--group' })?.split(','),
            topic: valueOf({ args: rest, flag: '--topic' }),
          });

  process.stdout.write(`${JSON.stringify(result)}\n`);

  return ExitCodes.OK;
};
