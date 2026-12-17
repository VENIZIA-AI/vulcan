import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REGENERATE_HINT } from '../common/config.ts';
import { StderrLogger } from '../common/stderr-logger.ts';
import { OkfProject } from '../project/index.ts';
import { ConceptLoader, MarkdownText } from '../bundle/lib.ts';
import type { TConcept } from '../bundle/lib.ts';
import type { IBundleFile } from '../spec/index.ts';
import { CoverageAxes } from '../coverage-report/axes.ts';
import { ContentsFiles } from '../generate/contents-files.ts';
import { ChangelogCheck } from './changelogs.ts';
import { DocsCodeCheck } from './docs-code.ts';
import { GeneratedPages, ManagedRegion } from '../generate/index.ts';
import type { ILoadedRegion, ILoadedRenderer } from '../generate/index.ts';
import { SourceCollector, SourceScanner } from '../source/index.ts';
import { TextValue } from '../common/text.ts';

// --- docs style ---

/** Compare generated content ignoring trailing whitespace, so an editor's final newline is not "stale". */
const sameContent = (opts: { left: string; right: string }): boolean => {
  const normalize = (value: string) => {
    return value
      .split('\n')
      .map((line) => {
        return line.replace(/\s+$/, '');
      })
      .join('\n')
      .trim();
  };

  return normalize(opts.left) === normalize(opts.right);
};

export class HouseCheck {
  /**
   * Repo docs rules, enforced on prose (see check step 3). To write a forbidden literal - as the
   * concept defining these rules must - put it in a code span; `MarkdownText.stripCode` removes those first.
   */
  static styleRules(opts: { brand: string }): { pattern: RegExp; message: string }[] {
    const spelling = SourceCollector.brandSpelling({ brand: opts.brand });

    return [
      { pattern: /[—–]/, message: 'use a hyphen, not an em-dash or en-dash' },
      ...(spelling === undefined
        ? []
        : [
            {
              pattern: new RegExp(spelling.source),
              message: `the brand is always written ${opts.brand}`,
            },
          ]),
    ];
  }

  static collectProblems(opts: {
    files: IBundleFile[];
    renderers: ILoadedRenderer[];
    regions: ILoadedRegion[];
  }): string[] {
    const problems: string[] = [];

    // A concept that fails to load is already reported by the spec layer; links need the loaded set.
    let concepts: TConcept[] = [];

    try {
      concepts = ConceptLoader.load();
    } catch (error) {
      StderrLogger.note(`check: links skipped - ${TextValue.messageOf({ error })}`);
    }

    const ids = new Set(
      concepts.map((concept) => {
        return concept.id;
      }),
    );

    for (const concept of concepts) {
      for (const target of concept.links) {
        if (!ids.has(target)) {
          problems.push(
            `${SourceScanner.repoRelative({ path: concept.file })}: broken link -> ${target}.md`,
          );
        }
      }
    }

    const styleRules = HouseCheck.styleRules({ brand: OkfProject.read().brand });

    // Prose only: code is stripped, so the concept that defines a style rule can still quote what it forbids.
    for (const file of opts.files) {
      const prose = MarkdownText.stripCode({ text: file.text });

      for (const rule of styleRules) {
        const match = prose.match(rule.pattern);

        if (match) {
          problems.push(
            `${SourceScanner.repoRelative({ path: join(OkfProject.read().bundle, file.path) })}: ${rule.message} (found "${match[0]}")`,
          );
        }
      }
    }

    const filePaths = new Set(
      opts.files.map((file) => {
        return `/${file.path.replace(/\.md$/, '')}`;
      }),
    );
    const resources = CoverageAxes.resourceKeysOf({ concepts });

    const { axes, problems: axisProblems } = CoverageAxes.collect();

    problems.push(...axisProblems);

    for (const axis of axes) {
      const section = axis.name;

      for (const name of axis.items) {
        if (!CoverageAxes.isItemCovered({ axis, item: name, ids: filePaths, resources })) {
          problems.push(`coverage: ${section}/${name} has no concept (${section}/${name}.md)`);
        }
      }
    }

    for (const region of opts.regions) {
      if (!existsSync(region.file)) {
        problems.push(
          `freshness: region '${region.id}' host file missing (${SourceScanner.repoRelative({ path: region.file })})`,
        );
        continue;
      }

      let actual: string;

      // Broken markers are the person's to fix by hand - gen refuses them, so never call them stale.
      try {
        actual = ManagedRegion.extract({
          text: readFileSync(region.file, 'utf8'),
          id: region.id,
          file: SourceScanner.repoRelative({ path: region.file }),
        });
      } catch (error) {
        problems.push(`freshness: ${TextValue.messageOf({ error }).replace(/^okf: /, '')}`);
        continue;
      }

      if (!sameContent({ left: actual, right: region.render() })) {
        problems.push(`freshness: region '${region.id}' is stale - ${REGENERATE_HINT}`);
      }
    }

    const pages = GeneratedPages.render({ renderers: opts.renderers });

    for (const { path, content } of pages) {
      const current = existsSync(path) ? readFileSync(path, 'utf8') : '';

      if (!sameContent({ left: current, right: content })) {
        problems.push(
          `freshness: ${SourceScanner.repoRelative({ path })} is stale - ${REGENERATE_HINT}`,
        );
      }
    }

    // C3: every dated changelog entry declares its packages by npm name.
    problems.push(...ChangelogCheck.collectProblems());

    // The code the wiki shows follows the code rules: no cast, no any, no conditional spread, no literal union.
    problems.push(...DocsCodeCheck.collectProblems());

    // A long agent-read file opens with its contents - an agent may read its first lines only.
    problems.push(
      ...ContentsFiles.collectProblems({
        skip: new Set(
          pages.map((page) => {
            return page.path;
          }),
        ),
      }),
    );

    return problems;
  }
}

// --- freshness ---

/** OKF conformance (errors fail, warnings print); `strict` adds the house rules. */
