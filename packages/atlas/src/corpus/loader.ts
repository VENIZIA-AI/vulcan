import { BaseHelper } from '#src/common/helper';
import { DirectoryPath } from '#src/common/paths';
import { TextValue } from '#src/common/text';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { Corpora } from '#src/common/index';
import { join } from 'node:path';
import { VersionFolders } from '#src/changelogs/version-folder';
import { CorpusFrontmatter } from './frontmatter.ts';
import { CorpusExclusion } from './common/index.ts';
import type { ICorpusRoot, IDocument, ISkippedDocument } from './common/index.ts';

const H1_PATTERN = /^#\s+(.+?)\s*$/m;

/** Frontmatter `title`, else the document's first `# ` line, else the path - never blank. */
const titleOf = (opts: { data: Record<string, unknown>; body: string; path: string }): string => {
  if (typeof opts.data.title === 'string' && opts.data.title.length > 0) {
    return opts.data.title;
  }

  const heading = opts.body.match(H1_PATTERN);

  return heading ? heading[1] : opts.path;
};

/** Reads `.md` files under each root into `IDocument`s. Never chunks - see `Chunker` for that. */
export class CorpusLoader extends BaseHelper {
  private static instance?: CorpusLoader;

  /** Documents whose frontmatter failed to parse on the most recent `load` call. */
  skipped: ISkippedDocument[] = [];

  private constructor() {
    super({ scope: CorpusLoader.name });
  }

  static getInstance(): CorpusLoader {
    return (this.instance ??= new CorpusLoader());
  }

  /** `within`: a fetched checkout - a root or a file whose real path leaves it is never read. */
  load(opts: { roots: ICorpusRoot[]; within?: string }): IDocument[] {
    this.skipped = [];

    return opts.roots.flatMap((root) => {
      return this.loadRoot({ root, within: opts.within });
    });
  }

  private isOutside(opts: { path: string; within?: string }): boolean {
    if (
      opts.within === undefined ||
      DirectoryPath.isWithin({ path: opts.path, directory: opts.within })
    ) {
      return false;
    }

    this.logger.for('load').warn(`skipped a path outside the checkout | path: ${opts.path}`);

    return true;
  }

  private loadRoot(opts: { root: ICorpusRoot; within?: string }): IDocument[] {
    const { root, within } = opts;

    // A manifest declares a directory before anything is written there - a first changelog, say.
    if (
      !existsSync(root.directory) ||
      !statSync(root.directory).isDirectory() ||
      this.isOutside({ path: root.directory, within })
    ) {
      return [];
    }

    const exclude = root.exclude ?? [];
    const { packs } = root;
    const relativePaths = [...new Bun.Glob('**/*.md').scanSync({ cwd: root.directory })]
      .filter((relativePath) => {
        return !CorpusExclusion.isExcluded({ relativePath, exclude });
      })
      .filter((relativePath) => {
        return !this.isOutside({ path: join(root.directory, relativePath), within });
      })
      .sort();

    const documents: IDocument[] = [];

    for (const relativePath of relativePaths) {
      const document = this.loadDocument({ root, relativePath, within });

      if (document && CorpusLoader.isFollowed({ document, packs })) {
        documents.push(document);
      }
    }

    return documents;
  }

  /** A document with no `packs` in its frontmatter is for every project; with some, only for a project that follows one of them. Without `packs` on the root, nothing is filtered. */
  private static isFollowed(opts: { document: IDocument; packs?: string[] }): boolean {
    const tagged = opts.document.frontmatter.packs;

    if (opts.packs === undefined || !Array.isArray(tagged) || tagged.length === 0) {
      return true;
    }

    return tagged.some((pack) => {
      return opts.packs?.includes(String(pack));
    });
  }

  /** A version folder's `log.md` carries the `migration.yaml` beside it: the chunker attaches each item's block. */
  private static migrationOf(opts: { root: ICorpusRoot; relativePath: string; within?: string }): {
    migration?: string;
  } {
    const [folder, file, ...rest] = opts.relativePath.split('/');

    if (
      opts.root.corpus !== Corpora.CHANGELOG ||
      file !== 'log.md' ||
      rest.length > 0 ||
      !VersionFolders.isName({ name: folder })
    ) {
      return {};
    }

    const sibling = join(opts.root.directory, folder, 'migration.yaml');

    return existsSync(sibling) &&
      (opts.within === undefined ||
        DirectoryPath.isWithin({ path: sibling, directory: opts.within }))
      ? { migration: readFileSync(sibling, 'utf8') }
      : {};
  }

  private loadDocument(opts: {
    root: ICorpusRoot;
    relativePath: string;
    within?: string;
  }): IDocument | undefined {
    const { root, relativePath } = opts;
    const text = readFileSync(join(root.directory, relativePath), 'utf8');

    try {
      const { data, body } = CorpusFrontmatter.parse({ text, path: relativePath });

      return {
        corpus: root.corpus,
        path: relativePath,
        title: titleOf({ data, body, path: relativePath }),
        frontmatter: data,
        body,
        // The body is the tail of the text: every line break before it is a frontmatter line.
        bodyLine: text.slice(0, text.length - body.length).split('\n').length,
        ...CorpusLoader.migrationOf({ root, relativePath, within: opts.within }),
      };
    } catch (error) {
      const message = TextValue.messageOf({ error });

      this.skipped.push({ corpus: root.corpus, path: relativePath, error: message });
      this.logger
        .for('load')
        .warn(
          `skipped document | corpus: ${root.corpus} | path: ${relativePath} | error: ${message}`,
        );

      return undefined;
    }
  }
}
