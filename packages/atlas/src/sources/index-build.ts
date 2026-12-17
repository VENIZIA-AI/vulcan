import { Chunker, CorpusLoader, RepositoryRoots } from '@/corpus';
import type { IAtlasProject } from '@/common/project-config';
import { ChunkStore } from '@/search/store';

export class IndexBuild {
  /**
   * The search index of a project's declared roots, as bytes: what a pull stores for a commit and what
   * `atlas index` packs. One function builds both, so the two can never differ.
   */
  static indexBytesOf(opts: { project: IAtlasProject }): Uint8Array {
    const { project } = opts;
    const store = new ChunkStore();
    const documents = CorpusLoader.getInstance().load({
      roots: RepositoryRoots.resolve({ project }),
      within: project.root,
    });
    const chunker = Chunker.getInstance();

    store.add({
      chunks: documents.flatMap((document) => {
        return chunker.chunk({ document });
      }),
    });

    const bytes = store.serialize();

    store.close();

    return bytes;
  }
}
