import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { GenerationRegistry } from '../generate/index.ts';
import { OkfProject } from '../project/index.ts';
import { SourceScanner } from '../source/index.ts';
import { BundleConformance, IssueSeverities, OkfVersions, ReservedFiles } from '../spec/index.ts';
import type { IBundleFile, IConformanceIssue } from '../spec/index.ts';
import { DocsCodeCheck } from './docs-code.ts';
import { HouseCheck } from './house.ts';

const readBundleFiles = (): IBundleFile[] => {
  return SourceScanner.walkFiles({ dir: OkfProject.read().bundle })
    .filter((file) => {
      return file.endsWith('.md');
    })
    .map((file) => {
      return {
        path: relative(OkfProject.read().bundle, file),
        text: readFileSync(file, 'utf8'),
      };
    });
};

const formatIssue = (opts: { issue: IConformanceIssue }): string => {
  return `${SourceScanner.repoRelative({ path: join(OkfProject.read().bundle, opts.issue.file) })}: ${opts.issue.rule} ${opts.issue.message}`;
};

/** The house rules on top of OKF conformance: links resolve, docs style, structural coverage, freshness. */

export const check = async (opts: { strict: boolean }): Promise<void> => {
  const files = readBundleFiles();
  const issues = BundleConformance.check({ files });
  const warnings = issues.filter((issue) => {
    return issue.severity === IssueSeverities.WARNING;
  });
  const problems = issues
    .filter((issue) => {
      return issue.severity === IssueSeverities.ERROR;
    })
    .map((issue) => {
      return formatIssue({ issue });
    });

  if (opts.strict) {
    const generation = await GenerationRegistry.load();

    problems.push(...HouseCheck.collectProblems({ files, ...generation }));
  }

  const notes = warnings.map((issue) => {
    return formatIssue({ issue });
  });

  if (opts.strict) {
    notes.push(...DocsCodeCheck.collectWarnings());
  }

  if (notes.length) {
    console.error(
      `check: ${notes.length} warning(s):\n` +
        notes
          .map((note) => {
            return '  - ' + note;
          })
          .join('\n'),
    );
  }

  if (problems.length) {
    console.error(
      `check: ${problems.length} problem(s):\n` +
        problems
          .map((problem) => {
            return '  - ' + problem;
          })
          .join('\n'),
    );
    process.exit(1);
  }

  const conceptCount = files.filter((file) => {
    return !ReservedFiles.isValid(file.path.split('/').pop() ?? '');
  }).length;
  const scope = opts.strict
    ? `OKF v${OkfVersions.LATEST} + house rules`
    : `OKF v${OkfVersions.LATEST}`;

  const off = opts.strict ? DocsCodeCheck.offRegions() : [];

  if (off.length > 0) {
    const total = off.reduce((sum, page) => {
      return sum + page.lines.length;
    }, 0);

    console.log(
      `check: docs-code off - ${total} region(s) in ${off.length} page(s): ${off
        .map((page) => {
          return `${page.file} (${page.lines.length})`;
        })
        .join(', ')}`,
    );
  }

  console.log(`check: OK - ${scope} - ${files.length} files, ${conceptCount} concepts`);
};
