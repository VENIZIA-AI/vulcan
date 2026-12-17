import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EventStore } from '../../events/index.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const project = (): string => {
  return createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: 'ACME' },
        events: { log: true },
      }),
    },
  });
};

const cli = (opts: { root: string; args: string[] }) => {
  return runCli({
    args: ['event', ...opts.args],
    cwd: opts.root,
    env: { ...hermeticEnv(), VULCAN_ACTOR: 'pnt-vulcan-1' },
  });
};

const linesOf = (root: string) => {
  return EventStore.readAll({ root }).events;
};

const set = (opts: { root: string; args: string[] }) => {
  return runCli({
    args: ['flow', 'set', ...opts.args],
    cwd: opts.root,
    env: { ...hermeticEnv(), VULCAN_ACTOR: 'pnt-vulcan-1' },
  });
};

const branch = (opts: { root: string; name: string }): void => {
  mkdirSync(join(opts.root, '.git'), { recursive: true });
  writeFileSync(join(opts.root, '.git/HEAD'), `ref: refs/heads/${opts.name}\n`);
};

describe('a flow line with no --flow is always a new flow', () => {
  const open = (root: string): string => {
    const id = cli({
      root,
      args: [
        'add',
        '--type',
        'flow',
        '--title',
        'First flow',
        '--why',
        'the reason',
        '--step',
        'one',
        '--step',
        'two',
      ],
    }).stdout.trim();

    set({ root, args: [id, '--done', '2'] });

    return id;
  };

  test('on a branch named after an open flow it makes a new flow and leaves the open one as it was', () => {
    const root = project();
    const first = open(root);

    branch({ root, name: `feature/${first}-first` });

    const second = cli({
      root,
      args: ['add', '--type', 'flow', '--title', 'Second flow', '--step', 'a'],
    }).stdout.trim();

    expect(first).toBe('VULZ-ACME-1');
    expect(second).toBe('VULZ-ACME-2');

    const flows = linesOf(root).filter((line) => {
      return line.type === 'flow';
    });

    expect(
      flows.map((line) => {
        return [line.flowId, line.summary];
      }),
    ).toEqual([
      [first, 'First flow'],
      [first, 'First flow'],
      [second, 'Second flow'],
    ]);
    expect(flows[1]?.steps).toEqual([
      { text: 'one', done: false, n: 1 },
      { text: 'two', done: true, n: 2 },
    ]);
  });

  test('on a branch named after a flow that is over it is a new flow too', () => {
    const root = project();
    const first = open(root);

    cli({ root, args: ['add', '--type', 'deploy', '--flow', first, '--summary', 'live'] });
    branch({ root, name: `feature/${first}-first` });
    expect(cli({ root, args: ['add', '--type', 'flow', '--title', 'Next'] }).stdout.trim()).toBe(
      'VULZ-ACME-2',
    );
  });

  test('flow set updates the flow it names, and the other lines still follow the branch', () => {
    const root = project();
    const first = open(root);

    branch({ root, name: `feature/${first}-first` });
    const renamed = set({
      root,
      args: [first, '--title', 'First flow, renamed', '--done', '1'],
    });

    expect(renamed.code, renamed.stderr).toBe(0);
    cli({ root, args: ['add', '--type', 'commit', '--summary', 'a commit'] });

    const lines = linesOf(root);

    expect(
      lines
        .filter((line) => {
          return line.type === 'flow';
        })
        .map((line) => {
          return line.summary;
        }),
    ).toEqual(['First flow', 'First flow', 'First flow, renamed']);
    expect(
      lines.find((line) => {
        return line.type === 'commit';
      })?.flowId,
    ).toBe(first);
  });

  test('flow set does not take the flow of the branch: the id is required', () => {
    const root = project();
    const first = open(root);

    branch({ root, name: `feature/${first}-first` });
    const before = linesOf(root).length;

    expect(set({ root, args: ['--done', 'one'] }).code).toBe(2);
    expect(linesOf(root)).toHaveLength(before);
  });
});
