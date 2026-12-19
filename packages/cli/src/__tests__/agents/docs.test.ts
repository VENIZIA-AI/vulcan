import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AgentTable } from '../../agents/index.ts';

const PAGE = join(
  import.meta.dir,
  '..',
  '..',
  '..',
  '..',
  '..',
  'docs/wiki/content/references/agents.md',
);

const page = readFileSync(PAGE, 'utf8');

const rowOf = (opts: { id: string }): string => {
  return (
    page.split('\n').find((line) => {
      return line.startsWith(`| \`${opts.id}\` |`);
    }) ?? ''
  );
};

// The page is written by hand but checked against the table, so it cannot drift from what sync does.
describe('references/agents.md follows base/agents.json', () => {
  const agentEntries = AgentTable.read();

  for (const entry of agentEntries) {
    test(`${entry.id}: its row names the MCP file, the scope and the skills folder`, () => {
      const row = rowOf({ id: entry.id });

      expect(row).not.toBe('');
      expect(row).toContain(entry.name);
      expect(row).toContain(
        entry.mcp.scope === 'shared' ? '`.mcp.json` (shared)' : `\`${entry.mcp.path}\``,
      );
      expect(row).toContain(`\`${entry.skills.dir}\``);
    });
  }

  test('the guards column names the file sync writes for omp and pi and nothing for the rest', () => {
    const guardEntries = AgentTable.read();

    for (const entry of guardEntries) {
      const row = rowOf({ id: entry.id });

      if (entry.guards === null) {
        expect(row).toContain(
          entry.id === 'claude' ? 'hooks in `.claude/settings.json`' : '`sync` writes nothing',
        );
      } else {
        expect(row).toContain(`\`${entry.guards.path}\``);
      }
    }
  });

  test('the instructions column says what was measured', () => {
    expect(rowOf({ id: 'claude' })).toContain('shown');
    expect(rowOf({ id: 'omp' })).toContain('shown');
    expect(rowOf({ id: 'antigravity' })).toContain('not shown');
    expect(rowOf({ id: 'pi' })).toContain('one line');
  });

  test('every note of the table is on the page', () => {
    const agentNotes = AgentTable.read().flatMap((entry) => {
      return entry.notes;
    });

    for (const note of agentNotes) {
      expect(page).toContain(note);
    }
  });

  test('the page lists no agent that is not in the table', () => {
    const listed = page
      .slice(0, page.indexOf('## What you get'))
      .split('\n')
      .filter((line) => {
        return /^\| `[a-z-]+` \|/.test(line);
      })
      .map((line) => {
        return /^\| `([a-z-]+)` \|/.exec(line)?.[1];
      });

    expect(listed).toEqual(
      AgentTable.read().map((entry) => {
        return entry.id;
      }),
    );
  });
});
