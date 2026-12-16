import { Corpora } from '@/common';
import { Chunker, CorpusLoader } from '@/corpus';
import type { ICorpusRoot, IDocument } from '@/corpus';
import { ChunkStore } from '@/search/store';
import { join } from 'node:path';

const SHIPPED_DIRECTORY = join('node_modules', '@venizia', 'vulcan', 'base', 'rules');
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

  /** At most eight rules for a query of a few words, best first, each as its brief. */
  static search(opts: {
    root: string;
    packs: string[];
    shipped?: string;
    query: string;
  }): IRuleBrief[] {
    const documents = RulesCorpus.load(opts);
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

    return hits.flatMap((hit) => {
      const document = documents.find((entry) => {
        return `rules:${stringOf({ value: entry.frontmatter.id })}` === hit.id;
      });

      return document === undefined ? [] : [briefOf({ document })];
    });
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

  /** The named rules in full; an ID no followed rule has is left out. */
  static get(opts: {
    root: string;
    packs: string[];
    shipped?: string;
    ids: string[];
  }): IRuleText[] {
    const documents = RulesCorpus.load(opts);

    return opts.ids.flatMap((id) => {
      const document = documents.find((entry) => {
        return stringOf({ value: entry.frontmatter.id }) === id;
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
