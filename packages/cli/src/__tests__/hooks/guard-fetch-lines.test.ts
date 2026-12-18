import { afterAll, describe, expect, test } from 'bun:test';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import { WriteGuard } from '../../hooks/index.ts';
import { CLAUDE_GUARD_COMMAND, quiet } from '../helpers/claude-guard.helper.ts';
import { toolEvent } from '../helpers/hook-event.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const MANIFEST = '.agents/local/vulcan.manifest.json';
/** The lines the writes guard asks about, whichever program fetches or runs them. */
const ASKED = [
  'bunx prisma migrate deploy',
  'npx prisma migrate deploy',
  'npx sequelize-cli db:seed:all',
  'npx knex migrate:rollback',
  'npx typeorm migration:run',
  'npx cdk destroy',
  'bunx prisma migrate resolve --applied 20240101_init',
];
/** The lines the writes guard lets pass. */
const SILENT = ['bunx prisma migrate status', 'npx prisma migrate dev --create-only'];

const answer = (opts: { root: string; command: string }): { decision: string; text: string } => {
  const result = SpawnUtility.spawnSyncBounded({
    cmd: CLAUDE_GUARD_COMMAND,
    cwd: opts.root,
    env: { ...process.env, CLAUDE_PROJECT_DIR: opts.root, VULCAN_GUARD_ASKS: undefined },
    stdin: new Blob([
      toolEvent({ tool: 'Bash', input: { command: opts.command }, cwd: opts.root }),
    ]),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const text = quiet({ stdout: result.stdout.toString() });
  const parsed = text === '' ? undefined : JSON.parse(text);

  return { decision: parsed?.hookSpecificOutput?.permissionDecision ?? '', text };
};

describe('the one process on lines that more than one guard reads', () => {
  const plain = createProject({ files: { [MANIFEST]: JSON.stringify({ schemaVersion: 1 }) } });

  test.each([...ASKED, ...SILENT])(
    'in a project that allows no runner, %p is stopped by the runner guard (V-S01-002)',
    (command) => {
      const result = answer({ root: plain, command });

      expect(result.decision).toBe('deny');
      expect(result.text).toContain('V-S01-002');
    },
  );
});

describe('a project that allows the program as a runner: the writes guard still stands', () => {
  const allowing = createProject({
    files: {
      [MANIFEST]: JSON.stringify({
        schemaVersion: 1,
        guard: { runners: { allow: ['prisma', 'cdk', 'knex', 'typeorm', 'sequelize-cli'] } },
      }),
    },
  });

  test.each(ASKED)('%p asks', (command) => {
    const result = answer({ root: allowing, command });

    expect(result.decision).toBe('ask');
    expect(result.text).toMatch(/V-W01-00[12]/);
  });

  test.each(SILENT)('%p passes', (command) => {
    expect(answer({ root: allowing, command })).toEqual({ decision: '', text: '' });
  });
});

describe('find over the policy files', () => {
  test('a find that removes what it finds is read by the outside guard (V-B01-001) in this project', () => {
    const root = createProject({ files: { [MANIFEST]: JSON.stringify({ schemaVersion: 1 }) } });
    const result = answer({ root, command: 'find . -type f -exec rm {} +' });

    expect(result.decision).toBe('deny');
    expect(result.text).toContain('V-B01-001');
  });
});

// These lines also meet another guard in the one process (V-S01-002 refuses a package fetched by name, V-B01-001 a `find` over the policy files), whose deny wins; the writes guard's own verdict is held here.
describe('the writes guard alone, on lines another guard also answers', () => {
  test.each([
    'bunx prisma migrate deploy',
    'npx prisma migrate deploy',
    'npx sequelize-cli db:seed:all',
    'npx knex migrate:rollback',
    'npx typeorm migration:run',
    'npx cdk destroy',
    'bunx prisma migrate resolve --applied 20240101_init',
  ])('asks for %p', (command) => {
    expect(WriteGuard.inspectCommand({ command }).length).toBeGreaterThan(0);
  });

  test.each([
    'bunx prisma migrate status',
    'npx prisma migrate dev --create-only',
    'find . -type f -exec rm {} +',
  ])('stays silent for %p', (command) => {
    expect(WriteGuard.inspectCommand({ command })).toEqual([]);
  });
});
