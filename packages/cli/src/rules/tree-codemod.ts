import { OkfFrontmatter } from '@venizia/vulcan-okf';
import type { IFileChange, TCodemodResult } from '../config/common/index.ts';
import { RuleConstants } from './common/constants.ts';
import { ProjectRules } from './project.ts';

const AGENTS_FILE = 'AGENTS.md';

const TITLE_MAX = 60;

const DESCRIPTION_MAX = 160;

const DEFAULT_TOPIC = 'general';

const README_FILE = `${ProjectRules.FOLDER}/README.md`;

const STALE_BASE_FILE = 'base/rules.md';

/** The three lines `project init` wrote under the title of `.agents/rules.md` before the tree: VULCAN's own text, not the owner's. */
const TEMPLATE_INTRO = new Set([
  "The base rules ship with VULCAN (`node_modules/@venizia/vulcan/base/rules.md`). Add this project's",
  'own rules below with bare IDs (`W-01`, `C-19`, ...). Base IDs carry the `V-` namespace (`V-W-01`),',
  'so the two never collide; never give a project rule a `V-` ID.',
]);

const ABBREVIATIONS = ['e.g.', 'i.e.', 'etc.', 'vs.'];

const CONTENTS_START = '<!-- okf:generated:contents start -->';

const CONTENTS_END = '<!-- okf:generated:contents end -->';

const FENCE = /^\s{0,3}(`{3,}|~{3,})(.*)$/;

const HEADING = /^\s*#{1,6}\s/;

/** A link target that is not a path of the project: a URL or any scheme, an absolute path, a pure anchor, an angle-bracket target. A false hit in the list of links costs nothing. */
const NOT_RELATIVE = /^(?:[a-z][a-z0-9+.-]*:|\/|#|<)/i;

const LINK_TARGET = /\]\(([^)\s]+)|^\s{0,3}\[[^\]]+\]:\s*(\S+)/g;

const CODE_SPAN = /`+[^`]*`+/g;

/** The fence a line opens or closes: the open fence is its marker, empty when none. A closing line has the same character, at least as many, and nothing after. */
const fenceAfter = (opts: { line: string; open: string }): string => {
  const [, marker = '', rest = ''] = FENCE.exec(opts.line) ?? [];

  if (opts.open === '') {
    return marker.startsWith('`') && rest.includes('`') ? '' : marker;
  }

  return marker.startsWith(opts.open.slice(0, 1)) &&
    marker.length >= opts.open.length &&
    rest.trim() === ''
    ? ''
    : opts.open;
};

const ROW = new RegExp(`^\\|\\s*(?:\\*\\*)?(${RuleConstants.PROJECT_ID_SOURCE})(?:\\*\\*)?\\s*\\|`);

const ANY_ROW = new RegExp(`^\\|\\s*(?:\\*\\*)?${RuleConstants.ID_SOURCE}(?:\\*\\*)?\\s*\\|`);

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

const cellsOf = (opts: { line: string }): string[] => {
  return opts.line
    .trim()
    .split(/(?<!\\)\|/)
    .slice(1, -1)
    .map((cell) => {
      return cell.trim();
    });
};

const clip = (opts: { text: string; max: number }): string => {
  if (opts.text.length <= opts.max) {
    return opts.text;
  }

  const cut = opts.text.slice(0, opts.max);

  return (cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut).replace(/[\s,;:-]+$/, '');
};

/** The words a rule is named by: its first sentence without the bold marks, past a leading "Extends V-X-NN." and an abbreviation. */
const firstSentenceOf = (opts: { text: string }): string => {
  let plain = opts.text.replaceAll('**', '').replace(/\s+/g, ' ').trim();

  const indexedAbbreviations = ABBREVIATIONS.entries();

  for (const [index, abbreviation] of indexedAbbreviations) {
    plain = plain.replaceAll(abbreviation, `__abbr${index}__`);
  }

  const sentences = plain.match(/.*?[.!?](?=\s|$)|.+$/g) ?? [plain];
  const [first = plain, second] = sentences.map((sentence) => {
    return sentence.trim();
  });
  const chosen = /^Extends\b/.test(first) && second !== undefined ? second : first;

  return chosen
    .replace(/__abbr(\d+)__/g, (_match, index: string) => {
      return ABBREVIATIONS[Number(index)] ?? '';
    })
    .replace(/\.$/, '');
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

/**
 * What each line is of: a row of a rule table (the first header cell is `ID`), of the group index (`Group`, generated), of another table
 * (`Rule | Enforced by | ...` and the like: prose, kept), or no table.
 */
const tableKindsOf = (opts: { lines: string[] }): ('rules' | 'group' | 'other' | 'none')[] => {
  const kinds: ('rules' | 'group' | 'other' | 'none')[] = [];
  let kind: 'rules' | 'group' | 'other' | 'none' = 'none';

  const indexedLines = opts.lines.entries();

  let fence = '';

  for (const [index, line] of indexedLines) {
    const trimmed = line.trim();
    const wasOpen = fence !== '';

    fence = fenceAfter({ line, open: fence });

    if (wasOpen || fence !== '') {
      kind = 'none';
    } else if (!trimmed.startsWith('|')) {
      kind = 'none';
    } else if (kind === 'none') {
      const first = (cellsOf({ line })[0] ?? '').replaceAll('**', '').toLowerCase();
      const isHeader = /^\|[\s:|-]+\|?$/.test((opts.lines[index + 1] ?? '').trim());

      kind = !isHeader ? 'rules' : first === 'id' ? 'rules' : first === 'group' ? 'group' : 'other';
    }

    kinds.push(kind);
  }

  return kinds;
};

/** The relative targets of the inline and reference links of a line, as written: a false hit is a harmless line in a list. */
const linksOf = (opts: { text: string }): string[] => {
  return Array.from(opts.text.replaceAll(CODE_SPAN, '').matchAll(LINK_TARGET), (match) => {
    return match[1] ?? match[2] ?? '';
  }).filter((target) => {
    return target !== '' && !NOT_RELATIVE.test(target);
  });
};

/**
 * The lines of the old file that are no rule row and not what the codemod drops: the prose it moves into README.md. Dropped are the
 * title, the headings above a rule table or the group index (they are generated: a heading is dropped when only headings, the
 * template intro and blank lines lie between it and such a table), the template intro and the contents block; every other heading
 * stays, one level deeper (a heading of level 6 stays), and so do the blank lines between blocks. A fenced block stays as written.
 * The relative links of the prose come back as `links`, as written.
 */
const proseOf = (opts: {
  lines: string[];
}): { lines: string[]; count: number; links: string[] } => {
  const kinds = tableKindsOf({ lines: opts.lines });
  const first = opts.lines.findIndex((line) => {
    return line.trim() !== '' && !/^<!--.*-->$/.test(line.trim());
  });
  const out: string[] = [];
  const links: string[] = [];
  let count = 0;
  let inContents = false;
  let fence = '';
  let isBlankPending = false;

  const isGeneratedAfter = (opts2: { index: number }): boolean => {
    const next = opts.lines.findIndex((line, position) => {
      const trimmed = line.trim();

      return (
        position > opts2.index &&
        trimmed !== '' &&
        !HEADING.test(line) &&
        !TEMPLATE_INTRO.has(trimmed)
      );
    });

    return (
      next !== -1 &&
      (opts.lines[next]?.trim() === CONTENTS_START ||
        kinds[next] === 'rules' ||
        kinds[next] === 'group')
    );
  };

  const keep = (text: string): void => {
    if (isBlankPending && out.length > 0) {
      out.push('');
    }

    isBlankPending = false;
    out.push(text);
    count += 1;
  };

  const indexedLines = opts.lines.entries();

  for (const [index, text] of indexedLines) {
    const trimmed = text.trim();
    const kind = kinds[index];
    const wasOpen = fence !== '';

    fence = fenceAfter({ line: text, open: fence });

    if (wasOpen) {
      out.push(text);
      count += trimmed === '' ? 0 : 1;

      continue;
    }

    if (fence !== '') {
      keep(text);

      continue;
    }

    if (inContents || trimmed === CONTENTS_START) {
      inContents = trimmed !== CONTENTS_END;

      continue;
    }

    if (trimmed === '') {
      isBlankPending = true;

      continue;
    }

    const isHeading = HEADING.test(text);
    const isDropped =
      kind === 'group' ||
      TEMPLATE_INTRO.has(trimmed) ||
      (isHeading && (index === first || isGeneratedAfter({ index }))) ||
      (kind === 'rules' &&
        (/^\|[\s:|-]+\|?$/.test(trimmed) ||
          /^\|\s*(?:ID|Rule)\s*\|/i.test(trimmed) ||
          ANY_ROW.test(trimmed)));

    if (isDropped) {
      continue;
    }

    links.push(...linksOf({ text }));
    keep(isHeading ? text.replace(/^(\s*)(#{1,5})(?=\s)/, '$1$2#') : text);
  }

  return { lines: out, count, links };
};

/** The "Must read first" row of AGENTS.md that names the rules file, pointed at the other layout. */
const agentsRowsMoved = (opts: { text: string; isReverse: boolean }): string => {
  const [from, to] = opts.isReverse
    ? [`${ProjectRules.FOLDER}/`, ProjectRules.FILE]
    : [ProjectRules.FILE, `${ProjectRules.FOLDER}/`];

  return opts.text
    .split('\n')
    .map((line) => {
      if (!line.startsWith('|')) {
        return line;
      }

      const moved = line.includes(from) ? line.replaceAll(from, to) : line;

      return opts.isReverse
        ? moved
        : moved.replaceAll(STALE_BASE_FILE, `${STALE_BASE_FILE.slice(0, -3)}/`);
    })
    .join('\n');
};

/**
 * The project's own rules, from the one file of tables (`.agents/rules.md`) into the tree (`.agents/rules/<group>/<topic>/<ID>.md`),
 * and back with `isReverse`. The rule text and the enforcement cell are kept as written; the title and the description are the
 * first sentence of the rule, cut. Prose outside the tables moves, as written, into `.agents/rules/README.md`; the template intro and the
 * group index table are dropped, as they are generated. A file with no rule row is deleted and the README written from the template.
 * An ID the codemod cannot place, a base ID or a rule file that is already there is refused with the reason and nothing is written.
 */
export class RulesTreeCodemod {
  static readonly NAME = 'rules-tree';

  static run(opts: {
    root: string;
    /** The text of a file by path relative to `root`, or `undefined` when it is not there. */
    read: (path: string) => string | undefined;
    /** The rule files of the tree, from `root`. */
    list: () => string[];
    /** The README of the tree as `project init` writes it: the whole text when the old file holds no rule. */
    readme?: string;
    isReverse?: boolean;
  }): TCodemodResult {
    return opts.isReverse === true ? RulesTreeCodemod.back(opts) : RulesTreeCodemod.forward(opts);
  }

  private static forward(opts: {
    read: (path: string) => string | undefined;
    list: () => string[];
    readme?: string;
  }): TCodemodResult {
    const text = opts.read(ProjectRules.FILE);

    if (text === undefined) {
      return { ok: true, changes: [], notes: [`no ${ProjectRules.FILE}: nothing to do`] };
    }

    const lines = text.split('\n');
    const prose = proseOf({ lines });

    const rules: IProjectRule[] = [];
    const kinds = tableKindsOf({ lines });
    const deeper = prose.links.map((target) => {
      return `${README_FILE}: ${target}`;
    });

    const indexedLines = lines.entries();

    for (const [index, line] of indexedLines) {
      if (kinds[index] !== 'rules') {
        continue;
      }

      const match = ROW.exec(line.trim());

      if (match === null) {
        if (ANY_ROW.test(line.trim())) {
          return {
            ok: false,
            reason: `line ${index + 1} of ${ProjectRules.FILE}: ${line.trim().slice(0, 40)} is not an ID of the project: a base rule has no place here, delete the row`,
          };
        }

        continue;
      }

      const id = match[1] ?? '';
      const cells = cellsOf({ line });

      if (RuleConstants.GROUP_BY_LETTER[id.slice(0, 1)] === undefined) {
        return {
          ok: false,
          reason: `line ${index + 1} of ${ProjectRules.FILE}: ${id} has no group: map it to ${Object.keys(RuleConstants.GROUP_BY_LETTER).join(', ')} (renumber it, and the places that cite it) or delete it`,
        };
      }

      if (
        rules.some((rule) => {
          return rule.id === id;
        })
      ) {
        return {
          ok: false,
          reason: `line ${index + 1} of ${ProjectRules.FILE}: ${id} is in the file twice`,
        };
      }

      if ((cells[1] ?? '') === '') {
        return {
          ok: false,
          reason: `line ${index + 1} of ${ProjectRules.FILE}: ${id} has no rule text: write it or delete the row`,
        };
      }

      const enforcement = cells.slice(2).join(' | ');
      const targets = [cells[1] ?? '', enforcement].flatMap((cell) => {
        return linksOf({ text: cell });
      });

      deeper.push(
        ...targets.map((target) => {
          return `${treePathOf({ id })}: ${target}`;
        }),
      );
      rules.push({ id, text: cells[1] ?? '', enforcement });
    }

    const taken = rules.find((rule) => {
      return opts.read(treePathOf({ id: rule.id })) !== undefined;
    });

    if (taken !== undefined) {
      return {
        ok: false,
        reason: `${treePathOf({ id: taken.id })} is there already: remove it or the rule from ${ProjectRules.FILE}`,
      };
    }

    const agents = opts.read(AGENTS_FILE);
    const moved =
      agents === undefined ? undefined : agentsRowsMoved({ text: agents, isReverse: false });
    const readme = RulesTreeCodemod.readmeOf({
      existing: opts.read(README_FILE),
      template: opts.readme,
      prose: prose.lines,
    });
    const changes: IFileChange[] = [
      ...rules.map((rule) => {
        return { path: treePathOf({ id: rule.id }), text: fileOf({ rule }) };
      }),
      ...(readme === undefined ? [] : [{ path: README_FILE, text: readme }]),
      { path: ProjectRules.FILE },
      ...(agents !== undefined && moved !== agents ? [{ path: AGENTS_FILE, text: moved }] : []),
    ];

    return {
      ok: true,
      changes,
      notes: [
        rules.length === 0
          ? `no rule in ${ProjectRules.FILE}: it is deleted`
          : `${rules.length} rule(s) from ${ProjectRules.FILE} into ${ProjectRules.FOLDER}/`,
        ...(prose.count === 0
          ? []
          : [`${prose.count} line(s) of prose from ${ProjectRules.FILE} into ${README_FILE}`]),
        ...(deeper.length === 0
          ? []
          : [
              `${deeper.length} relative link(s) now sit deeper, check by hand (${README_FILE} is one folder deeper than ${ProjectRules.FILE}, a rule file three):`,
              ...deeper.map((line) => {
                return `  ${line}`;
              }),
            ]),
      ],
    };
  }

  /** The README of the tree: the template when there is none, and the prose of the old file after what is there. */
  private static readmeOf(opts: {
    existing: string | undefined;
    template: string | undefined;
    prose: string[];
  }): string | undefined {
    const base = opts.existing ?? opts.template;

    if (opts.prose.length === 0) {
      return opts.existing === undefined ? opts.template : undefined;
    }

    return [
      (base ?? '# Project rules\n').trimEnd(),
      '',
      `## Carried over from ${ProjectRules.FILE}`,
      '',
      ...opts.prose,
      '',
    ].join('\n');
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

      if (id === '' || !file.endsWith(`/${id}.md`)) {
        return {
          ok: false,
          reason: `${file}: its id (${id === '' ? 'none' : id}) is not the name of the file: fix it first, a rule that is not placed would be deleted`,
        };
      }

      if (GROUP_TITLES[id.slice(0, 1)] === undefined) {
        return {
          ok: false,
          reason: `${file}: ${id} has no group, so the table has no section for it: rename it or delete it`,
        };
      }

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

    const hasEnforcement = rules.some((rule) => {
      return rule.enforcement !== '';
    });
    const sections = Object.keys(GROUP_TITLES).flatMap((letter) => {
      const group = rules.filter((rule) => {
        return rule.id.slice(0, 1) === letter;
      });

      return group.length === 0
        ? []
        : [
            `## ${letter} - ${GROUP_TITLES[letter]}`,
            '',
            hasEnforcement ? '| ID | Rule | Enforced by |' : '| ID | Rule |',
            hasEnforcement ? '|---|---|---|' : '|---|---|',
            ...group.map((rule) => {
              return hasEnforcement
                ? `| **${rule.id}** | ${rule.text} | ${rule.enforcement} |`
                : `| **${rule.id}** | ${rule.text} |`;
            }),
            '',
          ];
    });
    const agents = opts.read(AGENTS_FILE);
    const moved =
      agents === undefined ? undefined : agentsRowsMoved({ text: agents, isReverse: true });
    const changes: IFileChange[] = [
      { path: ProjectRules.FILE, text: ['# Agent rules', '', ...sections].join('\n') },
      ...files.map((file) => {
        return { path: file };
      }),
      ...(agents !== undefined && moved !== agents ? [{ path: AGENTS_FILE, text: moved }] : []),
    ];

    return {
      ok: true,
      changes,
      notes: [`${rules.length} rule(s) from ${ProjectRules.FOLDER}/ into ${ProjectRules.FILE}`],
    };
  }
}
