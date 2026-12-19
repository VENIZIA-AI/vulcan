import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { AgentFiles } from '../../sync/agent-files.ts';
import { AgentRemoval } from '../../sync/agent-removal.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const CURSOR_MCP = '.cursor/mcp.json';

const HOOKS = '.agents/hooks.json';

/** A project where sync has written the files of `agent`. */
const synced = (opts: { agent: string; files?: Record<string, string> }): string => {
  const root = createProject({ files: { 'AGENTS.md': '# x\n', ...opts.files } });

  const actions = AgentFiles.plan({ root, agents: [opts.agent], hasEvents: false });

  for (const action of actions) {
    action.apply();
  }

  return root;
};

/** What taking `agent` out would do, as `status path note` lines; nothing is applied. */
const planned = (opts: { root: string; agent: string }): string[] => {
  return AgentRemoval.plan({ root: opts.root, removed: [opts.agent], remaining: [] })
    .filter((action) => {
      return !action.path.includes('/skills');
    })
    .map((action) => {
      return [action.status, relative(opts.root, action.path), action.note ?? ''].join(' ').trim();
    });
};

describe('taking an agent out removes one entry of a file it shares with the user', () => {
  test('a file sync wrote whole goes', () => {
    const root = synced({ agent: 'cursor' });

    expect(planned({ root, agent: 'cursor' })).toContain(`removed ${CURSOR_MCP}`);
  });

  test('a file that holds a server of the user is written without the atlas entry', () => {
    const root = synced({ agent: 'cursor' });
    const file = join(root, CURSOR_MCP);
    const servers = JSON.parse(readFileSync(file, 'utf8'));

    servers.mcpServers.mine = { command: 'mine' };
    writeFileSync(file, JSON.stringify(servers));

    expect(planned({ root, agent: 'cursor' })).toContain(
      `replaced ${CURSOR_MCP} the atlas entry taken out`,
    );

    const removal = AgentRemoval.plan({ root, removed: ['cursor'], remaining: [] });

    for (const action of removal) {
      action.apply();
    }

    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      mcpServers: { mine: { command: 'mine' } },
    });
  });

  test('an atlas entry the user changed is left, and so is a file that is not JSON', () => {
    const root = synced({ agent: 'cursor' });

    writeFileSync(
      join(root, CURSOR_MCP),
      JSON.stringify({ mcpServers: { atlas: { command: 'mine' } } }),
    );

    expect(planned({ root, agent: 'cursor' }).join('\n')).toMatch(
      /skipped +\S*\.cursor\/mcp\.json/,
    );

    writeFileSync(join(root, CURSOR_MCP), '{ not json');

    expect(planned({ root, agent: 'cursor' }).join('\n')).toMatch(
      /skipped +\S*\.cursor\/mcp\.json/,
    );
  });

  test('a guard hooks file goes, or is left alone once git tracks it', () => {
    const root = synced({ agent: 'antigravity' });

    expect(existsSync(join(root, HOOKS))).toBe(true);
    expect(planned({ root, agent: 'antigravity' })).toContain(`removed ${HOOKS}`);

    Bun.spawnSync(['git', 'init', '-q'], { cwd: root });
    Bun.spawnSync(['git', 'add', HOOKS], { cwd: root });

    expect(planned({ root, agent: 'antigravity' })).toContain(
      `skipped ${HOOKS} tracked by git - left alone`,
    );
  });
});
