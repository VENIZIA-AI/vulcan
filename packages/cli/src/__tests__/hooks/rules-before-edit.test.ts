import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { RulesBeforeEdit } from '../../hooks/rules-before-edit.ts';
import { wire } from '../events/wire.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const decide = (opts: { root: string; input: unknown }) => {
  return RulesBeforeEdit.decide({
    root: opts.root,
    input: wire(opts.input),
    env: { CLAUDE_CONFIG_DIR: join(opts.root, 'config') },
  });
};

const edit = (opts: { tool?: string; path?: string; session?: string }) => {
  return {
    toolName: opts.tool ?? 'Write',
    toolInput: { filePath: opts.path ?? 'src/a.ts' },
    sessionId: opts.session ?? 's1',
  };
};

const serverLine = expect.stringMatching(/rules search "service class code" --get 3/);
const reactLine = expect.stringMatching(/rules search "react component hook" --get 3/);

describe('RulesBeforeEdit.decide: the first edit of a kind in a session gets one line', () => {
  const root = createProject({ files: {} });

  test('the first Write of a server file names the rules lookup, as PreToolUse context', () => {
    expect(decide({ root, input: edit({}) })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: serverLine },
    });
  });

  test('the same kind again in the same session passes silent', () => {
    expect(decide({ root, input: edit({}) })).toBeUndefined();
  });

  test('another kind in the same session gets its own line', () => {
    expect(decide({ root, input: edit({ path: 'src/App.tsx' }) })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: reactLine },
    });
  });

  test('the same kind in another session gets the line again', () => {
    expect(decide({ root, input: edit({ session: 's2' }) })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: serverLine },
    });
  });

  test('a NotebookEdit with a notebook_path gets the line for the kind of that path', () => {
    const notebook = {
      toolName: 'NotebookEdit',
      toolInput: { notebookPath: 'src/cell.ts' },
      sessionId: 'nb',
    };

    expect(decide({ root, input: notebook })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: serverLine },
    });
    expect(decide({ root, input: notebook })).toBeUndefined();
  });
});

describe('RulesBeforeEdit.decide: the answer never decides a permission', () => {
  test('no answer carries a permissionDecision, whatever the tool or kind', () => {
    const root = createProject({ files: {} });
    const inputs = [
      edit({}),
      edit({ path: 'src/App.tsx' }),
      edit({ path: 'src/a.test.ts' }),
      edit({ path: 'db/migrations/001.ts' }),
      edit({ path: 'vite.config.ts' }),
      edit({ tool: 'Edit', session: 's3' }),
      edit({ tool: 'MultiEdit', session: 's3' }),
      edit({ session: 's4' }),
    ];

    for (const input of inputs) {
      expect(JSON.stringify(decide({ root, input }) ?? null)).not.toContain('permissionDecision');
    }
  });
});

describe('RulesBeforeEdit.decide: what passes with no line', () => {
  const root = createProject({ files: {} });

  test.each([
    ['a docs file', edit({ path: 'README.md' })],
    ['a Bash tool', edit({ tool: 'Bash' })],
    ['a read-only tool', edit({ tool: 'Read' })],
    ['a missing session_id', { toolName: 'Write', toolInput: { filePath: 'src/a.ts' } }],
    ['a string input', 'Write'],
    ['a null input', null],
  ])('%s passes', (_name, input) => {
    expect(decide({ root, input })).toBeUndefined();
  });
});
