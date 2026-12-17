import { relative, resolve, sep } from 'node:path';
import { VulcanError } from '../common/error.ts';
import type { IRenderedFile } from './define.ts';
import type { ILoadedRenderer } from './registry.ts';
import { TextValue } from '../common/text.ts';

/** One page a renderer owns, rendered in memory: `path` is absolute, inside the bundle. */
interface IRenderedPage {
  id: string;
  path: string;
  content: string;
}

export class GeneratedPages {
  /**
   * Every page of every renderer, rendered before anything is written: a renderer that throws, a path
   * outside the bundle, or two pages (of two renderers, or of one) on one path stop the run with an
   * `okf:` error naming the renderer - never a partial write. `gen` writes these pages; `check`
   * compares them.
   */
  static render(opts: { renderers: ILoadedRenderer[] }): IRenderedPage[] {
    const pages: IRenderedPage[] = [];

    for (const { renderer, context } of opts.renderers) {
      if (renderer.render === undefined) {
        continue;
      }

      let rendered: IRenderedFile | IRenderedFile[];

      try {
        rendered = renderer.render({ context, facts: renderer.collect({ context }) });
      } catch (error) {
        throw VulcanError.of({
          message: `okf: renderer '${renderer.id}' failed: ${TextValue.messageOf({ error })}`,
          cause: error,
        });
      }

      const renderedFiles = Array.isArray(rendered) ? rendered : [rendered];

      for (const file of renderedFiles) {
        const path = resolve(context.bundle, file.path);

        if (!path.startsWith(`${resolve(context.bundle)}${sep}`)) {
          throw VulcanError.of({
            message: `okf: renderer '${renderer.id}' writes ${file.path}, outside the bundle`,
          });
        }

        const owner = pages.find((page) => {
          return page.path === path;
        });

        if (owner !== undefined) {
          throw VulcanError.of({
            message: `okf: renderers '${owner.id}' and '${renderer.id}' both write ${relative(resolve(context.bundle), path)}`,
          });
        }

        pages.push({ id: renderer.id, path, content: file.content });
      }
    }

    return pages;
  }
}
