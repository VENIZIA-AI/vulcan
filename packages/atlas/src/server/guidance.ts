import { SourcePins } from '#src/common/constants';
import { SkillCatalog } from '#src/skills/catalog';
import type { IAtlasSource, IResolvedSource, IUnavailableSource } from '#src/sources/common/index';

const TRIGGER_MAX = 110;

interface ISkillLine {
  name: string;
  trigger: string;
}

/** One line per skill, after the how-to-build paragraph and before the status lines, which a client may cut first. */
const skillsParagraph = (opts: { skills: ISkillLine[] }): string[] => {
  return opts.skills.length === 0
    ? []
    : [
        [
          'Skills: a request matches one, load it before you answer. A workflow question counts.',
          ...opts.skills.map((skill) => {
            return `- \`${skill.name}\`: ${SkillCatalog.shortened({ text: skill.trigger, max: TRIGGER_MAX })}`;
          }),
        ].join('\n'),
        '',
      ];
};

/** "acme", "acme and forge", "acme, forge and anvil". */
const joinNames = (opts: { names: string[] }): string => {
  return opts.names.length <= 1
    ? opts.names.join('')
    : `${opts.names.slice(0, -1).join(', ')} and ${opts.names[opts.names.length - 1]}`;
};

/** `@venizia/*`, `@acme/*`: the npm scopes of the packages these projects publish; a bare name stands for itself. */
const packageScopesOf = (opts: { sources: IResolvedSource[] }): string => {
  const scopes = new Set<string>();

  for (const source of opts.sources) {
    for (const entry of source.project.packages) {
      const scope = entry.name.startsWith('@') ? entry.name.split('/')[0] : undefined;

      scopes.add(scope === undefined ? `\`${entry.name}\`` : `\`${scope}/*\``);
    }
  }

  return [...scopes].sort().join(', ');
};

/** How each source was reached and which could not be served: a client sees it on initialize. */
const statusOf = (opts: {
  sources: IResolvedSource[];
  unavailable: IUnavailableSource[];
  indexing?: IAtlasSource[];
}) => {
  const lines = opts.sources.map((source) => {
    if (source.mode === 'repository') {
      return `- ${source.name}: this repository, live`;
    }

    const at = `${source.origin ?? source.name} at ${(source.sha ?? '').slice(0, 8)}`;
    const pin =
      source.pin === undefined
        ? ''
        : source.pin.pinned
          ? ` - docs pinned to ${source.pin.ref}, the ${source.pin.reason}; release table from the configured ref`
          : ` - docs follow ${source.pin.ref}, not the installed version (${source.pin.reason})`;

    const note = [
      source.history === false
        ? ' - no git on this machine: version and changes have no release history'
        : '',
      source.prebuiltBy === undefined
        ? ''
        : ` - index: prebuilt, built by atlas ${source.prebuiltBy}`,
    ].join('');

    return source.mode === 'offline-cache'
      ? `- ${source.name}: ${at} - OFFLINE: the remote was unreachable, this is the newest cache, not the ref's current commit${note}`
      : `- ${source.name}: ${at}${pin}${note}`;
  });

  const missing = opts.unavailable.map(({ source, reason }) => {
    return `- ${source.name}: UNAVAILABLE (${source.repo}@${source.ref}) - ${reason}; nothing from it is served`;
  });

  // These lines are written before the pin is decided, and a client keeps them for its whole session.
  const waiting = (opts.indexing ?? []).map((source) => {
    const atRef = source.pin === SourcePins.REF;
    const where = atRef ? `${source.repo}@${source.ref}` : source.repo;
    const docs = atRef ? '' : ` Docs are read at your installed release, else ${source.ref}.`;

    return `- ${source.name}: INDEXING (${where}) - still building at start: ask anyway, a call waits for it.${docs}`;
  });

  return [...lines, ...waiting, ...missing];
};

const CORPORA_MAX = 4;

const SCOPES_MAX = 3;

/** The corpora as the lead names them: at most four, the rest counted, so the lead keeps to 512 characters. */
const corporaPhrase = (opts: { sources: IResolvedSource[] }): string => {
  const names = opts.sources.map((source) => {
    return source.mode === 'repository' ? `${source.name} (this repository)` : source.name;
  });

  if (names.length <= CORPORA_MAX) {
    return joinNames({ names });
  }

  return `${names.slice(0, CORPORA_MAX).join(', ')} and ${names.length - CORPORA_MAX} more`;
};

const scopesPhrase = (opts: { sources: IResolvedSource[] }): string => {
  const scopes = packageScopesOf(opts)
    .split(', ')
    .filter((scope) => {
      return scope !== '';
    });

  if (scopes.length === 0) {
    return 'their packages';
  }

  return `their packages (${scopes.slice(0, SCOPES_MAX).join(', ')}${scopes.length > SCOPES_MAX ? ', ...' : ''})`;
};

export class ServerGuidance {
  /** The projects atlas holds, in the order the config lists them. */
  static projectsOf(opts: { sources: IResolvedSource[]; indexing?: IAtlasSource[] }): string {
    return joinNames({
      names: [...opts.sources, ...(opts.indexing ?? [])].map((source) => {
        return source.name;
      }),
    });
  }

  /**
   * What the agent reads when atlas connects. The lead paragraph alone carries the corpora, the rule
   * and the triggers in at most 512 characters, because a client may keep only that much; the second
   * paragraph says when a how-to-build question must search first; the status lines after it say how
   * each source was reached.
   */
  static instructionsOf(opts: {
    sources: IResolvedSource[];
    unavailable: IUnavailableSource[];
    /** Sources declared but still being indexed: named as such, so a client that reads this once knows to look at the answers. */
    indexing?: IAtlasSource[];
    skills?: ISkillLine[];
  }): string {
    const projects = ServerGuidance.projectsOf(opts);

    return [
      `Atlas holds the real code and docs of ${corporaPhrase(opts)}. Do not answer facts about ${projects} from memory when atlas can answer them: call \`symbol\` for each export before you write code that imports ${scopesPhrase(opts)}, \`search\` then \`get\` when the user asks how something works or which convention applies, \`version\` or \`changes\` for a release or an upgrade, \`presets\` before you create an app or package.`,
      '',
      `Before you answer how to build something in ${projects} (a feature, a controller, a service, a repository, a datasource) or how a convention is organised, call \`search\` and read the hits with \`get\`; do not answer from the files you happen to open. A plan never says "check atlas" for a step you have not done: call it first.`,
      '',
      ...skillsParagraph({ skills: opts.skills ?? [] }),
      `Atlas serves ${opts.sources.length + (opts.indexing?.length ?? 0)} source(s); every hit names its source.`,
      ...statusOf(opts),
    ].join('\n');
  }
}
