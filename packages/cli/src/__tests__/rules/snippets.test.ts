import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { BASE_DIRECTORY, PACKAGE_ROOT } from '../../common/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const FILES = [
  'rules/code/async/V-C00-001.md',
  'rules/code/async/V-C00-002.md',
  'rules/code/async/V-C00-003.md',
  'rules/code/async/V-C00-004.md',
  'references/promise-code.md',
];

/** The house rules a snippet can break; an undefined name or an unused one is noise of a snippet. */
const HOUSE = new Set(['arrow-body-style', 'max-depth']);

/** The async rules arrive with @venizia/dev-configs 0.5.1-1: before it, a wrong snippet may report nothing. */
const installed: { version: string } = JSON.parse(
  readFileSync(join(PACKAGE_ROOT, 'node_modules/@venizia/dev-configs/package.json'), 'utf8'),
);

const DEV_CONFIGS = realpathSync(join(PACKAGE_ROOT, 'node_modules/@venizia/dev-configs'));

const TS_CONFIG = JSON.stringify({
  compilerOptions: {
    strict: true,
    target: 'es2022',
    module: 'esnext',
    moduleResolution: 'bundler',
    noEmit: true,
    jsx: 'react-jsx',
    types: [],
  },
});

const HAS_ASYNC_RULES = Bun.semver.order(installed.version, '0.5.1-1') >= 0;

/** The race rule fires only in a package that depends on @venizia/ignis. */
const PACKAGE_JSON = JSON.stringify({ name: 'snippets', dependencies: { '@venizia/ignis': '*' } });

interface ISegment {
  file: string;
  name: string;
  text: string;
  isWrong: boolean;
  isReviewOnly: boolean;
  isReact: boolean;
}

/**
 * The snippets of a rule or guide file. A fenced block splits at its marker comments (`// right`,
 * `// wrong`, `// before`, `// after`); the lines before the first marker (an import) head each part.
 * `// wrong` and `// before` parts must report a house rule; one marked `(review)` is caught by review only.
 */
const blocksOf = (opts: { file: string }): string[] => {
  const text = readFileSync(join(BASE_DIRECTORY, opts.file), 'utf8');

  return [...text.matchAll(/```(?:ts|tsx)\n([\s\S]*?)```/g)].map((block) => {
    return block[1] ?? '';
  });
};

const MARKER = /^(?=\/\/ (?:right|wrong|before|after)\b)/m;

const segmentsOf = (opts: { file: string }): ISegment[] => {
  return blocksOf(opts).flatMap((block, blockIndex) => {
    const parts = block.split(MARKER);
    const head = parts[0]?.startsWith('//') ? '' : (parts.shift() ?? '');

    return parts.map((part, partIndex) => {
      const marker = part.split('\n')[0] ?? '';
      const text = head + part;

      return {
        file: opts.file,
        name: `${opts.file.split('/').pop()}-${blockIndex}-${partIndex}`,
        text,
        isWrong: /^\/\/ (wrong|before)\b/.test(marker),
        isReviewOnly: marker.includes('(review)'),
        isReact: text.includes('useEffect'),
      };
    });
  });
};

const SEGMENTS = FILES.flatMap((file) => {
  return segmentsOf({ file });
});

/** One `bun lint` run over a project that holds the snippets, the way a project runs the preset of dev-configs. */
const lintOf = (opts: {
  segments: ISegment[];
  preset: 'base' | 'react';
  extension: 'ts' | 'tsx';
}): Map<string, string[]> => {
  // With no file names `bun lint` reads the whole folder: nothing to lint is no run.
  if (opts.segments.length === 0) {
    return new Map();
  }

  const files: Record<string, string> = {
    'package.json': PACKAGE_JSON,
    'tsconfig.json': TS_CONFIG,
    '.configs/linters/lint.toml': `[lint]\nconfig = "node_modules/@venizia/dev-configs/linters/${opts.preset}/oxlint.config.ts"\n`,
  };

  for (const segment of opts.segments) {
    files[`${segment.name}.${opts.extension}`] = segment.text;
  }

  const root = createProject({ files });
  const names = opts.segments.map((segment) => {
    return `${segment.name}.${opts.extension}`;
  });

  // The project is its own git root, so no .gitignore above it hides the files from bun lint.
  Bun.spawnSync({ cmd: ['git', 'init', '-q', root] });
  mkdirSync(join(root, 'node_modules', '@venizia'), { recursive: true });
  symlinkSync(DEV_CONFIGS, join(root, 'node_modules', '@venizia', 'dev-configs'));

  const run = Bun.spawnSync({
    cmd: [
      process.execPath,
      '--config=.configs/linters/lint.toml',
      'lint',
      '--no-script',
      '--format',
      'json',
      ...names,
    ],
    cwd: root,
  });
  const output = run.stdout.toString();

  if (!output.includes('{')) {
    throw new Error(`bun lint printed no report (exit ${run.exitCode}): ${run.stderr.toString()}`);
  }

  const result: { diagnostics: { code?: string; filename: string }[]; [key: string]: unknown } =
    JSON.parse(output.slice(output.indexOf('{')));
  const read = result['number_of_files'];

  if (read !== names.length) {
    throw new Error(`bun lint read ${String(read)} of ${names.length} snippet files`);
  }

  const report = new Map<string, string[]>(
    opts.segments.map((segment) => {
      return [segment.name, []];
    }),
  );

  for (const diagnostic of result.diagnostics) {
    const name =
      diagnostic.filename
        .split('/')
        .pop()
        ?.replace(/\.tsx?$/, '') ?? '';
    // A parse error has no code: it is reported as `parse`, so a broken snippet never reads as clean.
    const code = diagnostic.code ?? 'parse';
    const [, scope = '', name2 = code] = code.match(/^(.+?)\((.+)\)$/) ?? [];
    const rule = scope.startsWith('@') ? `${scope}/${name2}` : name2;

    if (rule === 'parse' || HOUSE.has(rule) || rule.startsWith('@venizia/')) {
      report.get(name)?.push(rule);
    }
  }

  return report;
};

/** A React snippet runs under the react preset, so the rules of V-C00-002 run; the rest under the base preset. */
const reportOf = (opts: { segments: ISegment[] }): Map<string, string[]> => {
  const react = opts.segments.filter((segment) => {
    return segment.isReact;
  });
  const plain = opts.segments.filter((segment) => {
    return !segment.isReact;
  });

  return new Map([
    ...lintOf({ segments: plain, preset: 'base', extension: 'ts' }),
    ...lintOf({ segments: react, preset: 'react', extension: 'tsx' }),
  ]);
};

describe('the code of the async rules and guide follows the house rules', () => {
  const report = reportOf({ segments: SEGMENTS });

  test('a snippet that does not parse is reported as parse, never as clean', () => {
    const broken: ISegment = {
      file: 'broken.md',
      name: 'broken-0-0',
      text: 'export const f = (;\n',
      isWrong: false,
      isReviewOnly: false,
      isReact: false,
    };

    expect(reportOf({ segments: [broken] }).get(broken.name)).toContain('parse');
  });

  test('there are snippets to check', () => {
    expect(SEGMENTS.length).toBeGreaterThan(20);
  });

  test('every code block carries a right, wrong, before or after marker', () => {
    const unmarked = FILES.flatMap((file) => {
      return blocksOf({ file })
        .filter((block) => {
          return (
            !MARKER.test(block) ||
            !block.split(MARKER).some((part) => {
              return part.startsWith('//');
            })
          );
        })
        .map((block) => {
          return `${file}: ${block.split('\n')[0]}`;
        });
    });

    expect(unmarked).toEqual([]);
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
