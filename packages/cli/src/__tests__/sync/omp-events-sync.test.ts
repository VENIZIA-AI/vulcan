import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AgentConstants } from '../../agents/index.ts';
import { BASE_DIRECTORY } from '../../common/index.ts';
import { AgentFiles } from '../../sync/agent-files.ts';
import { AgentRemoval } from '../../sync/agent-removal.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const EVENTS = '.omp/hooks/pre/vulcan-events.ts';

const GUARDS = '.omp/hooks/pre/vulcan-guards.ts';

const template = readFileSync(
  join(BASE_DIRECTORY, AgentConstants.EVENTS_EXTENSION_TEMPLATE),
  'utf8',
);

const apply = (opts: { root: string; hasEvents: boolean; hooksFolder?: string }): string[] => {
  const actions = AgentFiles.plan({
    root: opts.root,
    agents: ['omp'],
    hasEvents: opts.hasEvents,
    hooksFolder: opts.hooksFolder,
  }).filter((action) => {
    return action.path.includes('/.omp/');
  });

  for (const action of actions) {
    action.apply();
  }

  return actions.map((action) => {
    return `${action.status} ${action.path.slice(opts.root.length + 1)}`;
  });
};

describe('the omp events extension is written by sync', () => {
  test('with events.hooks.use on it is written beside the guards, then unchanged; off takes it back and keeps the guards', () => {
    const root = createProject({ files: { 'AGENTS.md': '# x\n' } });

    expect(apply({ root, hasEvents: true })).toContain(`created ${EVENTS}`);
    expect(readFileSync(join(root, EVENTS), 'utf8')).toBe(template);
    expect(apply({ root, hasEvents: true })).toContain(`unchanged ${EVENTS}`);
    expect(apply({ root, hasEvents: false })).toContain(`removed ${EVENTS}`);
    expect(existsSync(join(root, EVENTS))).toBe(false);
    expect(existsSync(join(root, GUARDS))).toBe(true);
  });

  test('off from the start writes nothing', () => {
    const root = createProject({ files: { 'AGENTS.md': '# x\n' } });

    apply({ root, hasEvents: false });

    expect(existsSync(join(root, EVENTS))).toBe(false);
  });

  test("a file of the user's is left alone, with and without events", () => {
    const root = createProject({ files: { 'AGENTS.md': '# x\n', [EVENTS]: '// mine\n' } });

    mkdirSync(dirname(join(root, EVENTS)), { recursive: true });
    expect(apply({ root, hasEvents: true }).join('\n')).toContain(`skipped ${EVENTS}`);
    apply({ root, hasEvents: false });
    expect(readFileSync(join(root, EVENTS), 'utf8')).toBe('// mine\n');
  });

  test('a stale copy of ours is rewritten', () => {
    const root = createProject({
      files: { 'AGENTS.md': '# x\n', [EVENTS]: `${AgentConstants.GUARD_EXTENSION_MARKER} old\n` },
    });

    apply({ root, hasEvents: true });

    expect(readFileSync(join(root, EVENTS), 'utf8')).toBe(template);
  });

  test('agent.hooksFolder switches the package folder in the copy', () => {
    const root = createProject({ files: { 'AGENTS.md': '# x\n' } });

    apply({ root, hasEvents: true, hooksFolder: '.agents/guard' });

    const text = readFileSync(join(root, EVENTS), 'utf8');

    expect(text).toContain('.agents/guard/node_modules/@venizia/vulcan');
    expect(text).not.toMatch(/(?<!\.agents\/guard\/)node_modules\/@venizia\/vulcan(?![\w@-])/);
  });

  test('taking omp out of the agents takes both extensions back', () => {
    const root = createProject({ files: { 'AGENTS.md': '# x\n' } });

    apply({ root, hasEvents: true });
    writeFileSync(join(root, 'keep.txt'), '');

    const removalActions = AgentRemoval.plan({ root, removed: ['omp'], remaining: [] });

    for (const action of removalActions) {
      action.apply();
    }

    expect(existsSync(join(root, EVENTS))).toBe(false);
    expect(existsSync(join(root, GUARDS))).toBe(false);
  });
});
