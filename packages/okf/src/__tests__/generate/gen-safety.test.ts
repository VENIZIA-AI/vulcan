import { afterAll, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SpawnUtility } from '@venizia/dev-configs/testing';

const CLI = join(import.meta.dir, '..', '..', 'entry', 'cli.ts');
const OKF_INDEX = join(import.meta.dir, '..', '..', 'index.ts');

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

interface IModule {
  id: string;
  path?: string;
  content?: string;
  region?: string;
}

/**
 * A renderer module that writes `content` at `path` (throws when `content` is undefined), and with
 * `region` renders that body into a managed region; without `path`, a region-only renderer.
 */
const moduleText = (opts: IModule): string => {
  return `import { defineRenderer } from '${OKF_INDEX}';

export default defineRenderer({
  id: '${opts.id}',
  collect: () => [],
${
  opts.path === undefined
    ? ''
    : `  render: () => ${
        opts.content === undefined
          ? `{ throw new Error('the facts are not there'); }`
          : `({ path: ${JSON.stringify(opts.path)}, content: ${JSON.stringify(opts.content)} })`
      },\n`
}${opts.region === undefined ? '' : `  region: () => ${JSON.stringify(opts.region)},\n`}});
`;
};

const LONG_PAGE = `---\ntype: Reference\ntitle: Long\ndescription: A long page.\n---\n\n# Long\n\n## Part\n\n${Array.from(
  { length: 110 },
  (_unused, index) => {
    return `Row ${index}.`;
  },
).join('\n')}\n`;

const makeProject = (opts: {
  modules: IModule[];
  regions?: { id: string; file: string; renderer: string }[];
  files?: Record<string, string>;
}) => {
  const root = mkdtempSync(join(tmpdir(), 'okf-gen-safety-'));

  roots.push(root);
  mkdirSync(join(root, '.agents', 'knowledge'), { recursive: true });
  writeFileSync(join(root, '.agents', 'knowledge', 'index.md'), '# Knowledge\n');

  const projectFiles = Object.entries(opts.files ?? {});

  for (const [path, text] of projectFiles) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  for (const module of opts.modules) {
    const file = join(root, '.agents', 'okf', `${module.id}.ts`);

    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, moduleText(module));
  }

  const config = {
    okf: {
      renderers: opts.modules.map((module) => {
        return {
          id: module.id,
          module: `.agents/okf/${module.id}.ts`,
        };
      }),
      regions: opts.regions ?? [],
    },
  };

  const run = (args: string[]) => {
    const child = SpawnUtility.spawnSyncBounded({
      cmd: [process.execPath, CLI, ...args],
      env: { ...process.env, VULCAN_CONFIG: JSON.stringify(config), VULCAN_PROJECT_ROOT: root },
      stdout: 'pipe',
      stderr: 'pipe',
    });

    const stdout = child.stdout.toString();
    const stderr = child.stderr.toString();

    return { code: child.exitCode, stdout, stderr, output: stdout + stderr };
  };

  return { root, run };
};

test("gen is a fixed point: a renderer's long page passes check --strict after one gen", () => {
  const { root, run } = makeProject({
    modules: [{ id: 'long', path: 'reference/long.md', content: LONG_PAGE }],
  });

  expect(run(['gen']).code).toBe(0);

  const first = readFileSync(join(root, '.agents/knowledge/reference/long.md'), 'utf8');
  const checked = run(['check', '--strict']);

  expect(checked.output).not.toContain('reference/long.md');
  expect(run(['gen']).code).toBe(0);
  expect(readFileSync(join(root, '.agents/knowledge/reference/long.md'), 'utf8')).toBe(first);
});

test('a renderer path outside the bundle stops gen before anything is written', () => {
  const { root, run } = makeProject({
    modules: [
      { id: 'fine', path: 'reference/fine.md', content: '# Fine\n' },
      { id: 'escape', path: '../../escaped.md', content: '# Escaped\n' },
    ],
  });
  const result = run(['gen']);

  expect(result.code).not.toBe(0);
  expect(result.output).toContain(
    "okf: renderer 'escape' writes ../../escaped.md, outside the bundle",
  );
  expect(existsSync(join(root, 'escaped.md'))).toBe(false);
  expect(existsSync(join(root, '.agents/knowledge/reference/fine.md'))).toBe(false);
});

test('two renderers writing one path stop gen, naming both', () => {
  const { run } = makeProject({
    modules: [
      { id: 'first', path: 'reference/same.md', content: '# First\n' },
      { id: 'second', path: 'reference/same.md', content: '# Second\n' },
    ],
  });
  const result = run(['gen']);

  expect(result.code).not.toBe(0);
  expect(result.output).toContain(
    "okf: renderers 'first' and 'second' both write reference/same.md",
  );
});

test('a renderer that throws is named, and nothing is written', () => {
  const { root, run } = makeProject({
    modules: [
      { id: 'fine', path: 'reference/fine.md', content: '# Fine\n' },
      { id: 'broken', path: 'reference/broken.md' },
    ],
  });
  const result = run(['gen']);

  expect(result.code).not.toBe(0);
  expect(result.output).toContain("okf: renderer 'broken' failed: the facts are not there");
  expect(existsSync(join(root, '.agents/knowledge/reference/fine.md'))).toBe(false);
});

const HOST = '.agents/knowledge/overview/host.md';
const START = '<!-- okf:generated:table start -->';
const END = '<!-- okf:generated:table end -->';

/** A project whose `table` region lives in `host`, beside a renderer page gen would write. */
const regionProject = (opts: { host: string }) => {
  return makeProject({
    modules: [
      { id: 'fine', path: 'reference/fine.md', content: '# Fine\n' },
      { id: 'table', region: '| a |' },
    ],
    regions: [{ id: 'table', file: 'overview/host.md', renderer: 'table' }],
    files: { [HOST]: opts.host },
  });
};

test('a malformed region stops gen naming the file, without a stack, before anything is written', () => {
  const host = `# Host\n\n${END}\n${START}\n`;
  const { root, run } = regionProject({ host });
  const result = run(['gen']);

  expect(result.code).toBe(1);
  expect(result.stderr).toContain(
    `okf: ${HOST}: managed region 'table' is malformed - the end marker precedes the start marker`,
  );
  expect(result.stderr).not.toContain('    at ');
  expect(existsSync(join(root, '.agents/knowledge/reference/fine.md'))).toBe(false);
  expect(readFileSync(join(root, HOST), 'utf8')).toBe(host);
});

test('check --strict calls a malformed or unmarked region that, never stale', () => {
  const malformed = regionProject({ host: `# Host\n\n${START}\n${START}\n${END}\n` });
  const unmarked = regionProject({ host: '# Host\n' });
  const first = malformed.run(['check', '--strict']).output;
  const second = unmarked.run(['check', '--strict']).output;

  expect(first).toContain(
    `freshness: ${HOST}: managed region 'table' is malformed - a duplicate start marker`,
  );
  expect(second).toContain(
    `freshness: ${HOST}: managed region 'table' is missing its markers - add ${START} and ${END}`,
  );
  expect(first + second).not.toContain("region 'table' is stale");
});

test('gen writes only what changed: a second run names no file and reads as a no-op', () => {
  const { run } = regionProject({ host: `# Host\n\n${START}\n${END}\n` });
  const first = run(['gen']);
  const second = run(['gen']);

  expect(first.stdout).toContain("gen: wrote region 'table'");
  expect(first.stdout).toContain('gen: wrote .agents/knowledge/reference/fine.md');
  expect(second.code).toBe(0);
  expect(second.stdout).toBe('gen: up to date\n');
});

test('a project module that replaces a built-in renderer says so once, and still runs', () => {
  const { root, run } = makeProject({
    modules: [{ id: 'source-map', path: 'reference/map.md', content: '# Map\n' }],
  });
  const notice = "okf: module 'source-map' replaces the built-in renderer";
  const generated = run(['gen']);
  const checked = run(['check', '--strict']);

  expect(generated.code).toBe(0);
  expect(generated.stderr.split(notice).length - 1).toBe(1);
  expect(checked.stderr.split(notice).length - 1).toBe(1);
  expect(readFileSync(join(root, '.agents/knowledge/reference/map.md'), 'utf8')).toBe('# Map\n');
});
