import { afterAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BASE_DIRECTORY, PACKAGE_ROOT } from '../../common/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const FILES = [
  'rules/code/async/V-C-56.md',
  'rules/code/async/V-C-57.md',
  'rules/code/async/V-C-58.md',
  'rules/code/async/V-C-59.md',
  'references/promise-code.md',
];

/** The house rules a snippet can break; an undefined name or an unused one is noise of a snippet. */
const HOUSE = new Set([
  'arrow-body-style',
  'max-depth',
  '@stylistic/padding-line-between-statements',
]);

/** The async rules arrive with @venizia/dev-configs 0.5.1-1: before it, a wrong snippet may report nothing. */
const INSTALLED = (
  JSON.parse(
    readFileSync(join(PACKAGE_ROOT, 'node_modules/@venizia/dev-configs/package.json'), 'utf8'),
  ) as { version: string }
).version;
const HAS_ASYNC_RULES = !['0.5.0', '0.5.1-0'].includes(INSTALLED);

interface ISegment {
  file: string;
  name: string;
  text: string;
  isWrong: boolean;
  isReviewOnly: boolean;
}

/**
 * The snippets of a rule or guide file. A fenced block splits at its marker comments (`// right`,
 * `// wrong`, `// before`, `// after`); the lines before the first marker (an import) head each part.
 * `// wrong` and `// before` parts must report a house rule; one marked `(review)` is caught by review only.
 */
const segmentsOf = (opts: { file: string }): ISegment[] => {
  const text = readFileSync(join(BASE_DIRECTORY, opts.file), 'utf8');
  const blocks = [...text.matchAll(/```(?:ts|tsx)\n([\s\S]*?)```/g)];

  return blocks.flatMap((block, blockIndex) => {
    const parts = (block[1] ?? '').split(/^(?=\/\/ (?:right|wrong|before|after)\b)/m);
    const head = parts[0]?.startsWith('//') ? '' : (parts.shift() ?? '');

    return parts.map((part, partIndex) => {
      const marker = part.split('\n')[0] ?? '';

      return {
        file: opts.file,
        name: `${opts.file.split('/').pop()}-${blockIndex}-${partIndex}`,
        text: head + part,
        isWrong: /^\/\/ (wrong|before)\b/.test(marker),
        isReviewOnly: marker.includes('(review)'),
      };
    });
  });
};

const SEGMENTS = FILES.flatMap((file) => {
  return segmentsOf({ file });
});

const reportOf = (opts: { segments: ISegment[] }): Map<string, string[]> => {
  const dev = import.meta.resolve('@venizia/dev-configs/linters');
  const files: Record<string, string> = {
    'eslint.config.mjs': `import { houseConfigs } from '${dev}';\n\nexport default houseConfigs;\n`,
  };

  for (const segment of opts.segments) {
    files[`${segment.name}.${segment.text.includes('useEffect') ? 'tsx' : 'ts'}`] = segment.text;
  }

  const root = createProject({ files });
  const run = spawnSync(
    process.execPath,
    [join(PACKAGE_ROOT, 'node_modules/.bin/eslint'), '--no-ignore', '-f', 'json', '.'],
    { cwd: root, encoding: 'utf8' },
  );
  const results = JSON.parse(run.stdout) as {
    filePath: string;
    messages: { ruleId: string | null }[];
  }[];
  const report = new Map<string, string[]>();

  for (const result of results) {
    const rules = result.messages.flatMap((message) => {
      const id = message.ruleId;

      return id === null || HOUSE.has(id) || id.startsWith('@venizia/') ? [id ?? 'parse'] : [];
    });

    report.set(
      result.filePath
        .split('/')
        .pop()
        ?.replace(/\.tsx?$/, '') ?? '',
      rules,
    );
  }

  return report;
};

describe('the code of the Promise rules and guide follows the house rules', () => {
  const report = reportOf({ segments: SEGMENTS });

  test('there are snippets to check', () => {
    expect(SEGMENTS.length).toBeGreaterThan(20);
  });

  test.each(
    SEGMENTS.filter((segment) => {
      return !segment.isWrong;
    }).map((segment) => {
      return [segment.name, segment] as const;
    }),
  )('%s breaks no house rule', (_name, segment) => {
    expect(report.get(segment.name)).toEqual([]);
  });

  test.skipIf(!HAS_ASYNC_RULES)(
    'a wrong or before snippet reports a house rule, unless review alone catches it',
    () => {
      const missed = SEGMENTS.filter((segment) => {
        return segment.isWrong && !segment.isReviewOnly && report.get(segment.name)?.length === 0;
      }).map((segment) => {
        return segment.name;
      });

      expect(missed).toEqual([]);
    },
  );
});
