import { Corpora } from '#src/common/index';
import { Chunker, CorpusLoader } from '#src/corpus/index';
import type { ICorpusRoot, IDocument } from '#src/corpus/index';
import { ChunkStore } from '#src/search/store';
import { basename, dirname, join } from 'node:path';
import { RuleAliases } from './aliases.ts';

const SHIPPED_DIRECTORY = join('node_modules', '@venizia', 'vulcan', 'base', 'rules');

const GUIDES_DIRECTORY = join('node_modules', '@venizia', 'vulcan', 'base', 'references');

const GUIDE_GROUP = 'guide';

const PROJECT_DIRECTORY = join('.agents', 'rules');

const MAX_HITS = 8;

/** What a search or a list shows of a rule: its ID, where it sits and the one line it is found by. */
export interface IRuleBrief {
  id: string;
  group: string;
  topic: string;
  description: string;
}

/** A rule in full: the brief, how it is enforced and its text. */
export interface IRuleText extends IRuleBrief {
  title: string;
  enforcement: string;
  text: string;
}

const stringOf = (opts: { value: unknown }): string => {
  return typeof opts.value === 'string' ? opts.value : '';
};

/** The IDs a rule had before it moved: a lookup by one of them finds the rule. */
const aliasesOf = (opts: { document: IDocument }): string[] => {
  const { aliases } = opts.document.frontmatter;

  return Array.isArray(aliases)
    ? aliases.filter((alias): alias is string => {
        return typeof alias === 'string';
      })
    : [];
};

const isNamed = (opts: { document: IDocument; id: string }): boolean => {
  return RuleAliases.isNamed({
    rule: {
      id: stringOf({ value: opts.document.frontmatter.id }),
      aliases: aliasesOf({ document: opts.document }),
    },
    id: opts.id,
  });
};

const briefOf = (opts: { document: IDocument }): IRuleBrief => {
  return {
    id: stringOf({ value: opts.document.frontmatter.id }),
    group: stringOf({ value: opts.document.frontmatter.group }),
    topic: stringOf({ value: opts.document.frontmatter.topic }),
    description: stringOf({ value: opts.document.frontmatter.description }),
  };
};

/**
 * The rules a project follows, looked up live: the shipped rules of its packs and its own, one chunk per rule file.
 * The shipped files differ by release and by the packs a project turns on, so no prebuilt index can serve them.
 */
export class RulesCorpus {
  /** The roots to read: the shipped rules (`node_modules/@venizia/vulcan/base/rules` of the project unless `shipped` says otherwise) and `.agents/rules`. */
  static roots(opts: { root: string; packs: string[]; shipped?: string }): ICorpusRoot[] {
    return [
      {
        corpus: Corpora.RULES,
        directory: opts.shipped ?? join(opts.root, SHIPPED_DIRECTORY),
        exclude: ['README.md'],
        packs: opts.packs,
      },
      { corpus: Corpora.RULES, directory: join(opts.root, PROJECT_DIRECTORY), packs: opts.packs },
    ];
  }

  /** The rule documents the project follows, in path order. */
  static load(opts: { root: string; packs: string[]; shipped?: string }): IDocument[] {
    return CorpusLoader.getInstance()
      .load({ roots: RulesCorpus.roots(opts) })
      .filter((document) => {
        return stringOf({ value: document.frontmatter.id }) !== '';
      });
  }

  /**
   * The guides the project follows, one document each with the ID `guide:<file name>`: a file of the shipped
   * `base/references` with a `description` in its frontmatter, and with `packs` only for a project that follows one.
   */
  private static guides(opts: { root: string; packs: string[]; shipped?: string }): IDocument[] {
    const directory =
      opts.shipped === undefined
        ? join(opts.root, GUIDES_DIRECTORY)
        : join(dirname(opts.shipped), 'references');

    return CorpusLoader.getInstance()
      .load({ roots: [{ corpus: Corpora.RULES, directory, packs: opts.packs }] })
      .filter((document) => {
        return stringOf({ value: document.frontmatter.description }) !== '';
      })
      .map((document) => {
        return {
          ...document,
          frontmatter: {
            ...document.frontmatter,
            id: `guide:${basename(document.path, '.md')}`,
            group: GUIDE_GROUP,
            topic: GUIDE_GROUP,
          },
        };
      });
  }

  /** At most eight rules or guides for a query of a few words, best first, each as its brief. */
  static search(opts: {
    root: string;
    packs: string[];
    shipped?: string;
    query: string;
  }): IRuleBrief[] {
    const documents = [...RulesCorpus.load(opts), ...RulesCorpus.guides(opts)];
    const store = new ChunkStore();
    const chunker = Chunker.getInstance();

    store.add({
      chunks: documents.flatMap((document) => {
        return chunker.chunk({ document });
      }),
    });

    const { hits } = store.search({
      query: opts.query,
      corpus: Corpora.RULES,
      limit: MAX_HITS,
      offset: 0,
    });

    store.close();

    const found = hits.flatMap((hit) => {
      const document = documents.find((entry) => {
        return `rules:${stringOf({ value: entry.frontmatter.id })}` === hit.id;
      });

      return document === undefined ? [] : [briefOf({ document })];
    });
    const named = documents.find((document) => {
      return isNamed({ document, id: opts.query.trim() });
    });

    return named === undefined
      ? found
      : [
          briefOf({ document: named }),
          ...found.filter((brief) => {
            return brief.id !== stringOf({ value: named.frontmatter.id });
          }),
        ];
  }

  /** The rules in one group and topic (either left out matches all), in the order of their IDs. */
  static list(opts: {
    root: string;
    packs: string[];
    shipped?: string;
    groups?: string[];
    topic?: string;
  }): IRuleBrief[] {
    return RulesCorpus.load(opts)
      .map((document) => {
        return briefOf({ document });
      })
      .filter((brief) => {
        return (
          (opts.groups === undefined || opts.groups.includes(brief.group)) &&
          (opts.topic === undefined || brief.topic === opts.topic)
        );
      })
      .sort((left, right) => {
        return left.id.localeCompare(right.id);
      });
  }

  /** The named rules or guides (`guide:<name>`) in full; an ID no followed one has is left out. */
  static get(opts: {
    root: string;
    packs: string[];
    shipped?: string;
    ids: string[];
  }): IRuleText[] {
    const documents = [...RulesCorpus.load(opts), ...RulesCorpus.guides(opts)];

    return opts.ids.flatMap((id) => {
      const document = documents.find((entry) => {
        return isNamed({ document: entry, id });
      });

      return document === undefined
        ? []
        : [
            {
              ...briefOf({ document }),
              title: document.title,
              enforcement: stringOf({ value: document.frontmatter.enforcement }),
              text: document.body.trim(),
            },
          ];
    });
  }
}
