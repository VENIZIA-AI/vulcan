import { ConstClass } from '../../common/types.ts';

/** How a shell command read the rules, as the event `rules-read` says it. */
export class RulesLookups extends ConstClass {
  static readonly GET = 'get';
  static readonly SEARCH_GET = 'search-get';
}

export class RuleConstants {
  /** VULCAN's base rules carry it; a project's own rules never do, so the two can never collide. */
  static readonly BASE_NAMESPACE = 'V-';

  /** The digits after a group letter in a base ID: `01-001` is the topic and the order within it. */
  private static readonly TOPIC_DIGITS = '\\d{2}-\\d{3}';

  /** The digits after a group letter in the earlier form of an ID: `-01`. A project's own rule keeps it. */
  private static readonly SEQUENCE_DIGITS = '-\\d{2}';

  /** `V-W01-001`: the form of a base ID, `V-<group><2-digit topic>-<3-digit order>`. */
  static readonly TOPIC_ID_SOURCE = `${this.BASE_NAMESPACE}[A-Z]${this.TOPIC_DIGITS}`;

  /** `V-W-01` or `W-01`: the earlier form of a base ID, read while aliases live, and one form of a project's own rule. */
  static readonly SEQUENCE_ID_SOURCE = `(?:[A-Z]+-)?[A-Z]${this.SEQUENCE_DIGITS}`;

  /** Any rule ID: a project's own `W-01` or `C10-001`, an earlier `V-W-01` or a new `V-W01-001`. */
  static readonly ID_SOURCE = `(?:${this.TOPIC_ID_SOURCE}|${this.SEQUENCE_ID_SOURCE}|[A-Z]${this.TOPIC_DIGITS})`;

  /** An ID in the base namespace, earlier or new, defined in the base or pointing at it. */
  static readonly BASE_ID_SOURCE = `${this.BASE_NAMESPACE}[A-Z](?:${this.TOPIC_DIGITS}|${this.SEQUENCE_DIGITS})`;

  /** Captures the group letter at the end of an ID of any form. */
  static readonly ID_LETTER_SOURCE = `([A-Z])(?:${this.TOPIC_DIGITS}|${this.SEQUENCE_DIGITS})$`;

  /** `W-01` or `C10-001`: the ID of a project's own rule, which never has the base namespace and picks its own topic numbers. */
  static readonly PROJECT_ID_SOURCE = `[A-Z](?:${this.SEQUENCE_DIGITS}|${this.TOPIC_DIGITS})`;

  /** The group folder of each rule letter, in the order the rules are listed: the folder follows from the ID. */
  static readonly GROUP_BY_LETTER: Record<string, string> = {
    W: 'write',
    S: 'security',
    P: 'process',
    B: 'build',
    C: 'code',
  };

  /** The topic folder of each topic number in a group: `V-C02-001` is in the third (index 2) of `code`. One table, read by the tests and the docs. */
  static readonly TOPICS_BY_LETTER: Record<string, string[]> = {
    B: ['evidence', 'scratch', 'scripts', 'tests'],
    C: [
      'async',
      'classes',
      'comments',
      'errors',
      'framework',
      'functions',
      'language',
      'layout',
      'naming',
      'types',
    ],
    P: ['facts', 'planning', 'reporting', 'ship'],
    S: ['access', 'dependencies', 'input', 'secrets'],
    W: ['approval', 'boundaries', 'git'],
  };

  /** The shipped rules folder, under the CLI's `base/`. */
  static readonly RULES_FOLDER = 'rules';
}
