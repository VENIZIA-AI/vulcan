import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { EventStore, VulzLogger } from '../../events/index.ts';
import { RulesBeforeEdit } from '../../hooks/rules-before-edit.ts';
import { wire } from '../events/wire.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const MANIFEST = '.agents/local/vulcan.manifest.json';
const STORE = '.agents/local/vulz.db';

/** A project whose manifest says what `vulcan project sync` writes for the events log. */
const project = (opts: { log: boolean }) => {
  return createProject({ files: { [MANIFEST]: JSON.stringify({ events: { log: opts.log } }) } });
};

const decide = (opts: { root: string; input: unknown }) => {
  return RulesBeforeEdit.decide({ root: opts.root, input: wire(opts.input) });
};

const edit = (opts: {
  root: string;
  tool?: string;
  path?: string;
  session?: string;
  agent?: string;
}) => {
  return {
    toolName: opts.tool ?? 'Write',
    toolInput: { filePath: opts.path ?? join(opts.root, 'src/a.ts') },
    sessionId: opts.session ?? 's1',
    ...(opts.agent === undefined ? {} : { agentId: opts.agent }),
  };
};

const serverLine = expect.stringMatching(/rules search "service class code" --get 3/);
const reactLine = expect.stringMatching(/rules search "react component hook" --get 3/);

describe('RulesBeforeEdit.decide: the first edit of a kind in a session gets one line', () => {
  const root = project({ log: true });

  test('the first Write of a server file names the rules lookup, as PreToolUse context', () => {
    expect(decide({ root, input: edit({ root }) })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: serverLine },
    });
  });

  test('the same kind again in the same session passes silent', () => {
    expect(decide({ root, input: edit({ root }) })).toBeUndefined();
  });

  test('another kind in the same session gets its own line', () => {
    expect(decide({ root, input: edit({ root, path: join(root, 'src/App.tsx') }) })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: reactLine },
    });
  });

  test('the same kind in another session gets the line again', () => {
    expect(decide({ root, input: edit({ root, session: 's2' }) })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: serverLine },
    });
  });

  test('a relative file_path is read from the root and gets the line for its kind', () => {
    expect(decide({ root, input: edit({ root, session: 's3', path: 'src/rel.ts' }) })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: serverLine },
    });
  });

  test('a NotebookEdit with a notebook_path gets the line for the kind of that path', () => {
    const notebook = {
      toolName: 'NotebookEdit',
      toolInput: { notebookPath: join(root, 'src/cell.ts') },
      sessionId: 'nb',
    };

    expect(decide({ root, input: notebook })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: serverLine },
    });
    expect(decide({ root, input: notebook })).toBeUndefined();
  });

  test('a path outside the root passes with no line', () => {
    expect(
      decide({ root, input: edit({ root, session: 'out', path: '/home/u/other/src/a.ts' }) }),
    ).toBeUndefined();
  });
});

describe('RulesBeforeEdit.decide: a subagent is told once of its own', () => {
  const root = project({ log: true });

  test('the parent session is told first', () => {
    expect(decide({ root, input: edit({ root, session: 'sub' }) })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: serverLine },
    });
  });

  test('a subagent of that session gets the line again', () => {
    expect(decide({ root, input: edit({ root, session: 'sub', agent: 'a1' }) })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: serverLine },
    });
  });

  test('the same subagent again passes silent', () => {
    expect(decide({ root, input: edit({ root, session: 'sub', agent: 'a1' }) })).toBeUndefined();
  });

  test('another subagent gets the line too', () => {
    expect(decide({ root, input: edit({ root, session: 'sub', agent: 'a2' }) })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: serverLine },
    });
  });
});

describe('RulesBeforeEdit.decide: the answer never decides a permission', () => {
  test('no answer carries a permissionDecision, whatever the tool or kind', () => {
    const root = project({ log: true });
    const inputs = [
      edit({ root }),
      edit({ root, path: join(root, 'src/App.tsx') }),
      edit({ root, path: join(root, 'src/a.test.ts') }),
      edit({ root, path: join(root, 'db/migrations/001.ts') }),
      edit({ root, path: join(root, 'vite.config.ts') }),
      edit({ root, tool: 'Edit', session: 's3' }),
      edit({ root, tool: 'MultiEdit', session: 's3' }),
      edit({ root, session: 's4' }),
    ];

    for (const input of inputs) {
      expect(JSON.stringify(decide({ root, input }) ?? null)).not.toContain('permissionDecision');
    }
  });
});

describe('RulesBeforeEdit.decide: the events log off passes and writes nothing', () => {
  test('with no manifest the answer is undefined and no store is made', () => {
    const root = createProject({ files: {} });

    expect(decide({ root, input: edit({ root }) })).toBeUndefined();
    expect(existsSync(join(root, STORE))).toBe(false);
  });

  test('with the log set off the answer is undefined and no store is made', () => {
    const root = project({ log: false });

    expect(decide({ root, input: edit({ root }) })).toBeUndefined();
    expect(existsSync(join(root, STORE))).toBe(false);
  });
});

describe('RulesBeforeEdit.decide: what passes with no line', () => {
  const root = project({ log: true });

  test.each([
    [
      'a docs file',
      () => {
        return edit({ root, path: join(root, 'README.md') });
      },
    ],
    [
      'a Bash tool',
      () => {
        return edit({ root, tool: 'Bash' });
      },
    ],
    [
      'a read-only tool',
      () => {
        return edit({ root, tool: 'Read' });
      },
    ],
    [
      'a missing session_id',
      () => {
        return { toolName: 'Write', toolInput: { filePath: 'src/a.ts' } };
      },
    ],
    [
      'a string input',
      () => {
        return 'Write';
      },
    ],
    [
      'a null input',
      () => {
        return null;
      },
    ],
  ])('%s passes', (_name, input) => {
    expect(decide({ root, input: input() })).toBeUndefined();
  });
});

describe('RulesBeforeEdit.decide: the line starts the lookup in the project root', () => {
  test('the line changes into the root, single-quoted, before the search', () => {
    const root = project({ log: true });
    const answer = decide({ root, input: edit({ root, session: 'cd' }) });

    expect(answer).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        additionalContext: expect.stringContaining(
          `cd '${root}' && bun node_modules/.bin/vulcan rules search "service class code" --get 3`,
        ),
      },
    });
  });

  test('a root with a single quote in its path has the quote escaped as one shell word', () => {
    const parent = createProject({
      files: { [`it's a project/${MANIFEST}`]: JSON.stringify({ events: { log: true } }) },
    });
    const root = join(parent, "it's a project");
    const answer = decide({ root, input: edit({ root, session: 'quote' }) });
    const escaped = root.replaceAll("'", "'\\''");

    expect(answer).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        additionalContext: expect.stringContaining(
          `cd '${escaped}' && bun node_modules/.bin/vulcan rules search "service class code" --get 3`,
        ),
      },
    });
  });
});

describe('RulesBeforeEdit.decide: the line it shows is logged as rules-shown', () => {
  const keyedProject = (opts: { log: boolean }) => {
    return createProject({
      files: {
        [MANIFEST]: JSON.stringify({ project: { key: 'ACME' }, events: { log: opts.log } }),
      },
    });
  };

  const env = { VULCAN_ACTOR: 'pnt-vulcan-1' };

  const decideWith = (opts: { root: string; session: string; path?: string }) => {
    return RulesBeforeEdit.decide({
      root: opts.root,
      input: wire(edit({ root: opts.root, session: opts.session, path: opts.path })),
      env,
    });
  };

  const shownOf = (root: string) => {
    return EventStore.readAll({ root }).events.filter((event) => {
      return event.type === 'rules-shown';
    });
  };

  test('the first edit of a kind logs one line: the kind as summary, the actor from the env', () => {
    const root = keyedProject({ log: true });

    expect(decideWith({ root, session: 'shown-1' })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: serverLine },
    });
    expect(shownOf(root)).toHaveLength(1);
    expect(shownOf(root)[0]).toMatchObject({
      type: 'rules-shown',
      summary: 'server',
      actor: 'pnt-vulcan-1',
      source: 'claude-hook',
    });
  });

  test('the same kind again in that session logs no second line', () => {
    const root = keyedProject({ log: true });

    decideWith({ root, session: 'shown-2' });

    expect(decideWith({ root, session: 'shown-2' })).toBeUndefined();
    expect(shownOf(root)).toHaveLength(1);
  });

  test('a failing log never loses the answer', () => {
    const root = keyedProject({ log: true });
    const commit = spyOn(VulzLogger, 'commit').mockImplementation(() => {
      throw new Error('disk full');
    });

    try {
      expect(decideWith({ root, session: 'shown-3' })).toEqual({
        hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: serverLine },
      });
    } finally {
      commit.mockRestore();
    }
  });

  test('with the log off no line is logged and no store is made', () => {
    const root = keyedProject({ log: false });

    expect(decideWith({ root, session: 'shown-4' })).toBeUndefined();
    expect(existsSync(join(root, STORE))).toBe(false);
  });
});
