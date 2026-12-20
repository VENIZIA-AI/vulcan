import type { TCorpus } from '#src/common/index';

/** One markdown file after its frontmatter has been split from the body. */
export interface IDocument {
  corpus: TCorpus;
  path: string;
  title: string;
  frontmatter: Record<string, unknown>;
  body: string;
  /** The file line the body starts on, 1-based - after the frontmatter; absent reads as 1. */
  bodyLine?: number;
  /** A version folder's `log.md`: the text of the `migration.yaml` beside it, when there is one. */
  migration?: string;
}

/** One indexable section of a document - an H2/H3 chunk, or the intro text before the first one. */
export interface IChunk {
  id: string;
  corpus: TCorpus;
  document: string;
  anchor: string;
  headingPath: string;
  title: string;
  body: string;
  symbols: string;
  /** Frontmatter `description`, `type` and `tags`, space-joined; the same on every chunk of the document. `title` is excluded - `headingPath` already carries it. */
  metadata: string;
  /** Multiplies into the `bm25` score - lower for a document kind that is trusted less as a primary source. */
  authority: number;
}

/** One directory to load into a corpus. `exclude` entries are relative-path prefixes to skip. */
export interface ICorpusRoot {
  corpus: TCorpus;
  directory: string;
  exclude?: string[];
  /** The packs the project follows: a document whose frontmatter `packs` is not empty is read only when one of them is listed. */
  packs?: string[];
}

/** A document `CorpusLoader` could not parse - its frontmatter was invalid YAML. */
export interface ISkippedDocument {
  corpus: TCorpus;
  path: string;
  error: string;
}
