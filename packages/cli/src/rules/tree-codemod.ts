import { OkfFrontmatter } from '@venizia/vulcan-okf';
import type { IFileChange, TCodemodResult } from '../config/common/index.ts';
import { RuleConstants } from './common/constants.ts';
import { ProjectRules } from './project.ts';

const AGENTS_FILE = 'AGENTS.md';
const TITLE_MAX = 60;
const DESCRIPTION_MAX = 160;
const DEFAULT_TOPIC = 'general';
const CONTENTS_START = '<!-- okf:generated:contents start -->';
const CONTENTS_END = '<!-- okf:generated:contents end -->';
const ROW = new RegExp(`^\\|\\s*(?:\\*\\*)?(${RuleConstants.PROJECT_ID_SOURCE})(?:\\*\\*)?\\s*\\|`);
const ANY_ROW = new RegExp(`^\\|\\s*(?:\\*\\*)?(?:[A-Z]+-)?[A-Z]-\\d{2}(?:\\*\\*)?\\s*\\|`);
const GROUP_TITLES: Record<string, string> = {
  W: 'Write boundaries',
  S: 'Security',
  P: 'Process',
  B: 'Build and quality',
  C: 'Code and writing',
};

interface IProjectRule {
  id: string;
  text: string;
  enforcement: string;
}

const cellsOf = (opts: { line: string }): string[] =>
  opts.line
    .trim()
    .split(/(?<!\\)\|/)
    .slice(1, -1)
    .map((cell) => cell.trim());

const clip = (opts: { text: string; max: number }): string => {
  if (opts.text.length <= opts.max) {
    return opts.text;
  }

  const cut = opts.text.slice(0, opts.max);

  return (cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut).replace(/[\s,;:-]+$/, '');
};

/** The words a rule is named by: its first sentence without the bold marks. */
const firstSentenceOf = (opts: { text: string }): string => {
  const plain = opts.text.replaceAll('**', '').replace(/\s+/g, ' ').trim();

  return (/^.*?[.!?](?=\s|$)/.exec(plain)?.[0] ?? plain).replace(/\.$/, '');
};

const treePathOf = (opts: { id: string }): string => {
  const group = RuleConstants.GROUP_BY_LETTER[opts.id.slice(0, 1)] ?? '';

  return `${ProjectRules.FOLDER}/${group}/${DEFAULT_TOPIC}/${opts.id}.md`;
};

const fileOf = (opts: { rule: IProjectRule }): string => {
  const sentence = firstSentenceOf({ text: opts.rule.text });
  const lines = [
    '---',
    `id: ${opts.rule.id}`,
    `title: ${JSON.stringify(clip({ text: sentence, max: TITLE_MAX }))}`,
    `description: ${JSON.stringify(clip({ text: sentence, max: DESCRIPTION_MAX }))}`,
    `group: ${RuleConstants.GROUP_BY_LETTER[opts.rule.id.slice(0, 1)]}`,
    `topic: ${DEFAULT_TOPIC}`,
    ...(opts.rule.enforcement === ''
      ? []
      : [`enforcement: ${JSON.stringify(opts.rule.enforcement)}`]),
    '---',
    '',
    `# ${clip({ text: sentence, max: TITLE_MAX })}`,
    '',
    opts.rule.text.replaceAll('\\|', '|'),
    '',
  ];

  return lines.join('\n');
};

/** The lines of the old file that are no rule row and not what the codemod drops: the prose it refuses to lose. */
const proseOf = (opts: { lines: string[] }): { line: number; text: string }[] => {
  let inContents = false;

  return opts.lines.flatMap((text, index) => {
    const trimmed = text.trim();

    if (trimmed === CONTENTS_START) {
      inContents = true;

      return [];
    }

    if (trimmed === CONTENTS_END) {
      inContents = false;

      return [];
    }

    const isDropped =
      inContents ||
      trimmed === '' ||
      trimmed.startsWith('#') ||
      /^\|[\s:|-]+\|?$/.test(trimmed) ||
      /^\|\s*(?:ID|Rule)\s*\|/i.test(trimmed) ||
      ANY_ROW.test(trimmed);

    return isDropped ? [] : [{ line: index + 1, text: trimmed }];
  });
};

/** The "Must read first" row of AGENTS.md that names the rules file, pointed at the other layout. */
const agentsRowsMoved = (opts: { text: string; isReverse: boolean }): string => {
  const [from, to] = opts.isReverse
    ? [`${ProjectRules.FOLDER}/`, ProjectRules.FILE]
    : [ProjectRules.FILE, `${ProjectRules.FOLDER}/`];

  return opts.text
    .split('\n')
    .map((line) => (line.startsWith('|') && line.includes(from) ? line.replaceAll(from, to) : line))
    .join('\n');
};

/**
 * The project's own rules, from the one file of tables (`.agents/rules.md`) into the tree (`.agents/rules/<group>/<topic>/<ID>.md`),
 * and back with `isReverse`. The rule text and the enforcement cell are kept as written; the title and the description are the
 * first sentence of the rule, cut. A file with prose outside its tables, an ID the codemod cannot place or a rule file that is
 * already there is refused with the reason and nothing is written.
 */
export class RulesTreeCodemod {
  static readonly NAME = 'rules-tree';

  static run(opts: {
    root: string;
    /** The text of a file by path relative to `root`, or `undefined` when it is not there. */
    read: (path: string) => string | undefined;
    /** The rule files of the tree, from `root`. */
    list: () => string[];
    isReverse?: boolean;
  }): TCodemodResult {
    return opts.isReverse === true ? RulesTreeCodemod.back(opts) : RulesTreeCodemod.forward(opts);
  }

  private static forward(opts: {
    read: (path: string) => string | undefined;
    list: () => string[];
  }): TCodemodResult {
    const text = opts.read(ProjectRules.FILE);

    if (text === undefined) {
      return { ok: true, changes: [], notes: [`no ${ProjectRules.FILE}: nothing to do`] };
    }

    const lines = text.split('\n');
    const prose = proseOf({ lines });

    if (prose.length > 0) {
      const shown = prose
        .slice(0, 5)
        .map((entry) => `line ${entry.line}: ${clip({ text: entry.text, max: 80 })}`);

      return {
        ok: false,
        reason: `${ProjectRules.FILE} has ${prose.length} line(s) of prose outside its rule tables, which would be lost: move them to the knowledge bundle or a rule first (${shown.join('; ')})`,
      };
    }

    const rules: IProjectRule[] = [];

    for (const [index, line] of lines.entries()) {
      const match = ROW.exec(line.trim());

      if (match === null) {
        if (ANY_ROW.test(line.trim())) {
          return {
            ok: false,
            reason: `line ${index + 1} of ${ProjectRules.FILE}: ${line.trim().slice(0, 40)} is not an ID of the project: a base rule has no place here`,
          };
        }

        continue;
      }

      const id = match[1] ?? '';
      const cells = cellsOf({ line });

      if (RuleConstants.GROUP_BY_LETTER[id.slice(0, 1)] === undefined) {
        return {
          ok: false,
          reason: `line ${index + 1} of ${ProjectRules.FILE}: ${id} has no group: the letters are ${Object.keys(RuleConstants.GROUP_BY_LETTER).join(', ')}`,
        };
      }

      if (rules.some((rule) => rule.id === id)) {
        return {
          ok: false,
          reason: `line ${index + 1} of ${ProjectRules.FILE}: ${id} is in the file twice`,
        };
      }

      rules.push({ id, text: cells[1] ?? '', enforcement: cells.slice(2).join(' | ') });
    }

    if (rules.length === 0) {
      return { ok: false, reason: `${ProjectRules.FILE} has no rule row: nothing to move` };
    }

    const taken = rules.find((rule) => opts.read(treePathOf({ id: rule.id })) !== undefined);

    if (taken !== undefined) {
      return {
        ok: false,
        reason: `${treePathOf({ id: taken.id })} is there already: remove it or the rule from ${ProjectRules.FILE}`,
      };
    }

    const agents = opts.read(AGENTS_FILE);
    const moved =
      agents === undefined ? undefined : agentsRowsMoved({ text: agents, isReverse: false });
    const changes: IFileChange[] = [
      ...rules.map((rule) => ({ path: treePathOf({ id: rule.id }), text: fileOf({ rule }) })),
      { path: ProjectRules.FILE },
      ...(agents !== undefined && moved !== agents ? [{ path: AGENTS_FILE, text: moved }] : []),
    ];

    return {
      ok: true,
      changes,
      notes: [`${rules.length} rule(s) from ${ProjectRules.FILE} into ${ProjectRules.FOLDER}/`],
    };
  }

  private static back(opts: {
    read: (path: string) => string | undefined;
    list: () => string[];
  }): TCodemodResult {
    const files = opts.list();

    if (files.length === 0) {
      return {
        ok: true,
        changes: [],
        notes: [`no rule file under ${ProjectRules.FOLDER}/: nothing to do`],
      };
    }

    if (opts.read(ProjectRules.FILE) !== undefined) {
      return { ok: false, reason: `${ProjectRules.FILE} is there already: remove it or the tree` };
    }

    const rules: IProjectRule[] = [];

    for (const file of files) {
      const { yaml, body } = OkfFrontmatter.split({ text: opts.read(file) ?? '' });
      const parsed = OkfFrontmatter.parseMapping({ yaml: yaml ?? '' });

      if (!parsed.ok) {
        return { ok: false, reason: `${file}: ${parsed.reason}` };
      }

      const id = String(parsed.data['id'] ?? '');
      const enforcement = parsed.data['enforcement'];
      const text = body.replace(/^\s*# .*\n/, '').trim();

      if (text.includes('\n\n')) {
        return {
          ok: false,
          reason: `${file} holds more than one paragraph, which a table row cannot: join them or keep the tree`,
        };
      }

      rules.push({
        id,
        text: text.replace(/\s*\n\s*/g, ' ').replaceAll('|', '\\|'),
        enforcement: typeof enforcement === 'string' ? enforcement.replaceAll('|', '\\|') : '',
      });
    }

    const hasEnforcement = rules.some((rule) => rule.enforcement !== '');
    const sections = Object.keys(GROUP_TITLES).flatMap((letter) => {
      const group = rules.filter((rule) => rule.id.startsWith(`${letter}-`));

      return group.length === 0
        ? []
        : [
            `## ${letter} - ${GROUP_TITLES[letter]}`,
            '',
            hasEnforcement ? '| ID | Rule | Enforced by |' : '| ID | Rule |',
            hasEnforcement ? '|---|---|---|' : '|---|---|',
            ...group.map((rule) =>
              hasEnforcement
                ? `| **${rule.id}** | ${rule.text} | ${rule.enforcement} |`
                : `| **${rule.id}** | ${rule.text} |`,
            ),
            '',
          ];
    });
    const agents = opts.read(AGENTS_FILE);
    const moved =
      agents === undefined ? undefined : agentsRowsMoved({ text: agents, isReverse: true });
    const changes: IFileChange[] = [
      { path: ProjectRules.FILE, text: ['# Agent rules', '', ...sections].join('\n') },
      ...files.map((file) => ({ path: file })),
      ...(agents !== undefined && moved !== agents ? [{ path: AGENTS_FILE, text: moved }] : []),
    ];

    return {
      ok: true,
      changes,
      notes: [`${rules.length} rule(s) from ${ProjectRules.FOLDER}/ into ${ProjectRules.FILE}`],
    };
  }
}
