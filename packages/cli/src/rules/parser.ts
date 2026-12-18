import { RuleConstants } from './common/index.ts';

const RULE_ROW = new RegExp(`^\\|\\s*(?:\\*\\*)?(${RuleConstants.ID_SOURCE})(?:\\*\\*)?\\s*\\|`);

const BASE_ID = new RegExp(`(?<![A-Z-])${RuleConstants.BASE_ID_SOURCE}\\b`, 'g');

const EXTENDS_LIST = new RegExp(
  `\\bExtends\\s+${RuleConstants.BASE_ID_SOURCE}(?:(?:\\s*,\\s*|\\s+and\\s+)${RuleConstants.BASE_ID_SOURCE})*`,
  'g',
);

export class RuleParser {
  /** Rule IDs in table order, from rows whose first cell is `W-01`, `V-W02-001` or either in bold. */
  static parseIds(opts: { markdown: string }): string[] {
    return opts.markdown
      .split('\n')
      .map((line) => {
        return RULE_ROW.exec(line)?.[1];
      })
      .filter((id): id is string => {
        return id !== undefined;
      });
  }

  /** The table rows of every rule, verbatim, in order. */
  static extractRows(opts: { markdown: string }): string[] {
    return opts.markdown.split('\n').filter((line) => {
      return RULE_ROW.test(line);
    });
  }

  /**
   * The base IDs a project's rules point at, once each, in order: an `Extends V-X, V-Y and V-Z` list
   * in a table row, and every `V-` ID in a row's first cell. A `V-` ID in prose or a later cell is not one.
   */
  static parseBaseReferences(opts: { markdown: string }): string[] {
    const references = new Set<string>();

    const tableRows = opts.markdown.split('\n').filter((row) => {
      return row.startsWith('|');
    });

    for (const line of tableRows) {
      const firstCell = line.split('|')[1] ?? '';
      const lists = [...line.matchAll(EXTENDS_LIST)].map((match) => {
        return match[0];
      });

      for (const text of [...lists, firstCell]) {
        const textMatches = text.matchAll(BASE_ID);

        for (const match of textMatches) {
          references.add(match[0]);
        }
      }
    }

    return [...references];
  }
}
