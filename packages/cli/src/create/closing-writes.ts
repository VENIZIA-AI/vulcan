import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProjectFile } from './files.ts';
import { ManifestJson } from './manifest-json.ts';
import { AppsBlock, WorkspaceDocs } from './workspace-docs.ts';

const KNOWLEDGE_DIRECTORY = '.agents/knowledge';

export class ClosingWrites {
  /** Writes, in this order, the root manifest, the config module, the new package's concept and its line in the knowledge index. */
  static write(opts: {
    root: string;
    manifest: unknown;
    config: { path: string; content: string };
    added: { name: string; summary: string; concept: string };
    project: string;
  }): void {
    const { root, added } = opts;
    const entry = { name: added.name, summary: added.summary };

    ProjectFile.write({
      root,
      path: 'package.json',
      content: ManifestJson.render({ value: opts.manifest }),
    });
    ProjectFile.write({ root, ...opts.config });
    ProjectFile.write({
      root,
      path: `${KNOWLEDGE_DIRECTORY}/packages/${added.name}.md`,
      content: added.concept,
    });

    const indexPath = join(root, KNOWLEDGE_DIRECTORY, 'index.md');

    ProjectFile.write({
      root,
      path: `${KNOWLEDGE_DIRECTORY}/index.md`,
      content: existsSync(indexPath)
        ? AppsBlock.addBullet({ source: readFileSync(indexPath, 'utf8'), app: entry })
        : WorkspaceDocs.renderKnowledgeIndex({ project: opts.project, apps: [entry] }),
    });
  }
}
