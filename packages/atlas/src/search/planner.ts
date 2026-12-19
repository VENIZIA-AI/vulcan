import { Corpora } from '#src/common/index';
import type { TCorpus } from '#src/common/index';
import { Stopwords } from './common/index.ts';
import type { IQueryPlan } from './common/index.ts';

const TOKEN_PATTERN = /"([^"]*)"|(\S+)/g;

const CORPUS_PREFIX_PATTERN = /^corpus:(.+)$/;

const isCorpus = (value: string): value is TCorpus => {
  return Corpora.isValid(value);
};

const escapeQuotes = (value: string): string => {
  return value.replace(/"/g, '""');
};

/** Wraps one term for FTS5 `MATCH`: quoting neutralises every special character in it. */
const quoteTerm = (value: string): string => {
  return `"${escapeQuotes(value)}"`;
};

/** A bare (non-phrase) query word, its trailing `*` already split off. */
interface IBareWord {
  raw: string;
  isPrefix: boolean;
}

const quoteWord = (word: IBareWord): string => {
  return word.isPrefix ? `${quoteTerm(word.raw)}*` : quoteTerm(word.raw);
};

/**
 * Splits a free-text query into already-quoted FTS5 terms, plus an optional `corpus:` filter. A
 * stopword bare word is dropped unless every bare word is one; a quoted phrase is never filtered.
 */
const termsOf = (opts: { query: string }): { terms: string[]; corpus?: TCorpus } => {
  const phraseTerms: string[] = [];
  const bareWords: IBareWord[] = [];
  let corpus: TCorpus | undefined;

  const matches = opts.query.matchAll(TOKEN_PATTERN);

  for (const match of matches) {
    const [, phrase, word] = match;

    if (phrase !== undefined) {
      phraseTerms.push(quoteTerm(phrase));
      continue;
    }

    if (word === undefined) {
      continue;
    }

    const corpusMatch = word.match(CORPUS_PREFIX_PATTERN);

    if (corpusMatch && isCorpus(corpusMatch[1])) {
      corpus = corpusMatch[1];
      continue;
    }

    const isPrefix = word.length > 1 && word.endsWith('*');

    bareWords.push({ raw: isPrefix ? word.slice(0, -1) : word, isPrefix });
  }

  const contentWords = bareWords.filter((word) => {
    return !Stopwords.isStopword({ word: word.raw });
  });
  const selectedWords = contentWords.length > 0 ? contentWords : bareWords;

  return { terms: [...phraseTerms, ...selectedWords.map(quoteWord)], corpus };
};

/**
 * Builds an AND-first and an OR-fallback FTS5 `MATCH` string from one free-text query. A quoted
 * phrase stays one term, `corpus:<value>` sets the corpus filter, and a trailing `*` makes a prefix
 * query. Every term is quoted, neutralising FTS5 syntax characters (`:`, `(`, `)`, `-`, ...).
 */
export class QueryPlanner {
  plan(opts: { query: string }): IQueryPlan {
    const { terms, corpus } = termsOf({ query: opts.query });

    return { and: terms.join(' AND '), or: terms.join(' OR '), corpus };
  }
}
