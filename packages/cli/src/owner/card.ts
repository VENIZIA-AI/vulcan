import { OwnerConstants, OwnerEnforcement, OwnerLabelModes, OwnerSections } from './constants.ts';
import type { IOwnerView } from './view.ts';

/** Free text as one quotable line: whitespace collapsed, quotes softened, cut to the card's limit. */
const plain = (opts: { text: string }): string => {
  return opts.text
    .replace(/\s+/g, ' ')
    .replace(/"/g, "'")
    .trim()
    .slice(0, OwnerConstants.CARD_ABOUT_MAX_CHARACTERS);
};

/** A section described without a word of its own: the reader's language has no label set, the agent writes the labels. */
const FREE_SECTION_TEXT = (opts: { section: string; view: IOwnerView }): string => {
  const { headlineMaxSentences, language } = opts.view;

  switch (opts.section) {
    case OwnerSections.HEADLINE: {
      return `a headline: the answer first, at most ${headlineMaxSentences} sentence${headlineMaxSentences === 1 ? '' : 's'}, no preamble`;
    }
    case OwnerSections.MINIMAP: {
      return `a table of three columns (number, task, status) with its header row, one status per row, the header and the status words written in ${language}`;
    }
    case OwnerSections.BLOCKED: {
      return `one line, led by a short label in ${language}, naming the blocker or saying there is none`;
    }
    case OwnerSections.DETAIL: {
      return 'detail: tables over prose, every technical point with its plain meaning';
    }
    case OwnerSections.DECISIONS: {
      return `a decisions heading in ${language}, then a numbered list, each item ending with your recommendation worded so that a yes accepts it, or one line saying nothing is needed`;
    }
    default: {
      return opts.section;
    }
  }
};

const SECTION_TEXT = (opts: { section: string; view: IOwnerView }): string => {
  if (opts.view.labelMode === OwnerLabelModes.FREE) {
    return FREE_SECTION_TEXT(opts);
  }

  const { labels, headlineMaxSentences } = opts.view;
  const [number, task, status] = labels.minimapColumns;
  const statuses = Object.values(labels.status).join(', ');

  switch (opts.section) {
    case OwnerSections.HEADLINE: {
      return `a headline: the answer first, at most ${headlineMaxSentences} sentence${headlineMaxSentences === 1 ? '' : 's'}, no preamble`;
    }
    case OwnerSections.MINIMAP: {
      return `a table \`| ${number} | ${task} | ${status} |\` whose status is one of: ${statuses}`;
    }
    case OwnerSections.BLOCKED: {
      return `one line \`${labels.labels.blocked}\` naming the blocker, or \`${labels.labels.noBlocker}\``;
    }
    case OwnerSections.DETAIL: {
      return 'detail: tables over prose, every technical point with its plain meaning';
    }
    case OwnerSections.DECISIONS: {
      return `\`${labels.labels.decisions}\`: a numbered list, each ending \`${labels.labels.recommend}\`, or exactly \`${labels.labels.noDecision}\``;
    }
    default: {
      return opts.section;
    }
  }
};

export class OwnerCard {
  /** The shape every answer to the owner follows, from the resolved view; empty when enforcement is off. */
  static renderShape(opts: { view: IOwnerView }): string[] {
    if (opts.view.enforce === OwnerEnforcement.OFF) {
      return [];
    }

    const { view } = opts;

    return [
      '## How to answer the owner',
      '',
      `Every reply, in this order: ${view.shape
        .map((section) => {
          return SECTION_TEXT({ section, view });
        })
        .join('; ')}.`,
      ...(view.absolutePaths
        ? ['Name a file the owner should open by its full absolute path.']
        : []),
      ...(view.labelMode === OwnerLabelModes.FREE
        ? [
            `No label has a fixed word here: write the table header, the status words, the blocked label, the decisions heading and the recommendation in ${view.language}, in the form of address the profile gives.`,
          ]
        : []),
      `Language: ${view.language}. Identifiers stay in backticks. Say what is unverified and what you got wrong, plainly.`,
    ];
  }

  /** What the person told VULCAN about working with them; empty when there is no profile. */
  static renderProfile(opts: { view: IOwnerView }): string[] {
    const { view } = opts;

    if (view.address === undefined) {
      return [];
    }

    const about =
      view.about === undefined ? '' : ` In their words: "${plain({ text: view.about })}"`;

    return [
      '## Working with this person',
      '',
      [
        `Reply in ${view.language}.`,
        view.address.you === undefined ? '' : `Address them as "${view.address.you}".`,
        view.address.self === undefined ? '' : `Refer to yourself as "${view.address.self}".`,
        `Formality: ${view.address.formality}. Tone: ${view.tone}. Reports: ${view.reportDetail === 'headline' ? 'headline only' : 'headline plus tables'}.`,
        view.habits?.askBeforeReversible === true
          ? 'Ask before a reversible choice.'
          : 'For a reversible choice state a default and continue.',
        view.habits?.proposeCommits === true ? 'Propose commits.' : '',
        view.codeTaste === undefined
          ? ''
          : `Their code taste, in their words: "${plain({ text: view.codeTaste })}".`,
      ]
        .filter((part) => {
          return part !== '';
        })
        .join(' ') + about,
    ];
  }
}
