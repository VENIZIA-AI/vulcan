import { ConstClass } from '../../common/index.ts';

/** How a shell command read the rules, as the event `rules-read` says it. */
export class RulesLookups extends ConstClass {
  static readonly GET = 'get';
  static readonly SEARCH_GET = 'search-get';
}

export class RuleConstants {
  /** VULCAN's base rules carry it; a project's own rules never do, so the two can never collide. */
  static readonly BASE_NAMESPACE = 'V-';

  /** `W-01` (a project's own) or `V-W-01` (namespaced). */
  static readonly ID_SOURCE = '(?:[A-Z]+-)?[A-Z]-\\d{2}';

  /** `V-W-01`: an ID in the base namespace, defined in the base or pointing at it. */
  static readonly BASE_ID_SOURCE = `${this.BASE_NAMESPACE}[A-Z]-\\d{2}`;

  /** `W-01`: the ID of a project's own rule, which never has the base namespace. */
  static readonly PROJECT_ID_SOURCE = '[A-Z]-\\d{2}';

  /** The group folder of each rule letter, in the order the rules are listed: the folder follows from the ID. */
  static readonly GROUP_BY_LETTER: Record<string, string> = {
    W: 'write',
    S: 'security',
    P: 'process',
    B: 'build',
    C: 'code',
  };

  /** The shipped rules folder, under the CLI's `base/`. */
  static readonly RULES_FOLDER = 'rules';
}
