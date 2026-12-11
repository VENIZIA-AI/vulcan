import { describe, expect, test } from 'bun:test';
import { ReleasePromote } from '../promote.ts';

const NAMES = ['@v/okf', '@v/cli'];

const run = async (opts: {
  missing?: string[];
  tags?: Record<string, string>;
  failing?: string[];
}) => {
  const moved: string[] = [];
  const lines: string[] = [];
  const isDone = await ReleasePromote.run({
    names: NAMES,
    version: '1.0.0-2',
    tag: 'next',
    wait: async (targets) => ({
      ready: targets.filter((target) => !opts.missing?.includes(target.name)),
      missing: targets.filter((target) => opts.missing?.includes(target.name)),
    }),
    read: ({ name }) => (opts.tags?.[name] === undefined ? {} : { next: opts.tags[name] }),
    move: ({ name, version, tag }) => {
      if (opts.failing?.includes(name)) {
        throw new Error('E403');
      }

      moved.push(`${name}@${version} ${tag}`);
    },
    log: (line) => lines.push(line),
  });

  return { isDone, moved, lines: lines.join('\n') };
};

describe('ReleasePromote moves the dist-tag only when the whole train can be installed', () => {
  test('every package served: the tag moves on all of them', async () => {
    expect(await run({})).toMatchObject({
      isDone: true,
      moved: ['@v/okf@1.0.0-2 next', '@v/cli@1.0.0-2 next'],
    });
  });

  test('one package not served: no tag moves at all', async () => {
    const result = await run({ missing: ['@v/cli'] });

    expect(result).toMatchObject({ isDone: false, moved: [] });
    expect(result.lines).toContain('@v/cli@1.0.0-2');
  });

  test('a tag already at the version or past it is left, so a run with nothing to publish is safe', async () => {
    expect(await run({ tags: { '@v/okf': '1.0.0-2', '@v/cli': '1.0.0-3' } })).toMatchObject({
      isDone: true,
      moved: [],
    });
  });

  test('a tag that cannot be moved fails the run and names the command to move it by hand', async () => {
    const result = await run({ failing: ['@v/okf'] });

    expect(result).toMatchObject({ isDone: false, moved: ['@v/cli@1.0.0-2 next'] });
    expect(result.lines).toContain('npm dist-tag add @v/okf@1.0.0-2 next');
  });
});
