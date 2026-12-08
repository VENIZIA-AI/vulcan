import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SPAWN_TIMEOUT_MS, SpawnUtility } from '@venizia/dev-configs/testing';
import vulcanGuards from '../../../base/extensions/vulcan-guards.ts';
import { GUARD_MANIFEST_FILE, guardManifest } from '../helpers/guard-manifest.helper.ts';
import { CLAUDE_GUARD_COMMAND, quiet } from '../helpers/claude-guard.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const PACKAGE_ROOT = join(import.meta.dir, '..', '..', '..');
const AGY_SCRIPT = join(PACKAGE_ROOT, 'base', 'hooks', 'antigravity-guards.ts');

/** The forms the owner runs by hand: each rewinds or drops what the event log delivered. */
const OWNER_ONLY = [
  'vulcan event ship up --forget',
  'bun node_modules/.bin/vulcan event ship up --backfill 2026-01-01T00:00:00Z',
  'bunx @venizia/vulcan@0.5.0-9 event ship central --resume',
  'ls && bun node_modules/.bin/vulcan event ship up --forget; ls',
  'bun node_modules/@venizia/vulcan/src/entry/cli.ts event ship up --forget',
  'node_modules/@venizia/vulcan/src/entry/cli.ts event ship up --forget',
  'mkdir -p sub && cd sub && vulcan event ship up --forget',
  'cd sub && bun ../node_modules/.bin/vulcan event ship up --resume',
  '(cd sub; vulcan event ship up --forget)',
  'vulcan event ship up --forget --cwd .',
  'vulcan event ship up $(echo --forget)',
  'F=--forget; vulcan event ship up $F',
  'echo --forget | xargs vulcan event ship up',
];

/** The other owner forms, by the same rule: wherever the shell is, however vulcan is named, whatever supplies the words. */
const OWNER_WRITES = [
  'mkdir -p sub && cd sub && vulcan config format',
  'mkdir -p sub && cd sub && vulcan migrate apply',
  'bun node_modules/@venizia/vulcan/src/entry/cli.ts migrate apply',
  'F=--forget; vulcan config codemod x $F',
  'F=--write; vulcan config codemod x $F',
  'vulcan migrate $(echo apply)',
  'echo --write | xargs vulcan config codemod x',
];

/** What an agent may run: a plain shipper, the wake, and text that only mentions the flags. */
const ALLOWED = [
  'vulcan event ship up',
  'bun node_modules/.bin/vulcan event ship --wake',
  'vulcan event add --type note --summary "ask the owner to run event ship up --forget"',
  'echo event ship up --forget',
  'vulcan config format --check',
  'cd sub && vulcan config codemod x',
  'vulcan migrate plan',
];

/** The token commands of an ingest server, in every way the command is reached. */
const INGEST_TOKEN = [
  'vulcan board ingest token add --projects ACME --config ingest.json',
  'vulcan board ingest token list --config ingest.json',
  'vulcan board ingest token revoke abc --config ingest.json',
  'vulcan board ingest --config ingest.json token list',
  'bun node_modules/.bin/vulcan board ingest token add --projects ACME --config ingest.json',
  'bun --bun node_modules/.bin/vulcan board ingest token list',
  'bun run vulcan board ingest token list',
  'bunx @venizia/vulcan@0.5.0-18 board ingest token list',
  'bun node_modules/@venizia/vulcan/src/entry/cli.ts board ingest token revoke abc',
  'vulcan-board ingest token list',
  'bun node_modules/.bin/vulcan-board ingest token list',
  'bunx @venizia/vulcan-board@0.5.0-18 ingest token list',
  'bun packages/board/dist/cli.js ingest token add --projects ACME --config ingest.json',
  'bun node_modules/@venizia/vulcan-board/dist/cli.js ingest token revoke abc',
  'node_modules/@venizia/vulcan-board/dist/cli.js ingest token list',
  'mkdir -p sub && cd sub && bun dist/cli.js ingest token list',
  'bun packages/board/src/entry/cli.ts ingest token list',
  'A=add; vulcan board ingest token $A',
  'G=ingest; vulcan board ${G} token list',
  'echo list | xargs vulcan board ingest token',
  'echo token list | xargs vulcan board ingest',
  'echo ingest token list | xargs bunx @venizia/vulcan@0.5.0-18 board',
  // A flag with a value anywhere between the words, and any number of flags of the runner before the program.
  'vulcan --cwd sub board ingest token list',
  'bunx @venizia/vulcan@0.5.0-18 board --since 2026-01-01 ingest token list',
  'vulcan board ingest --log debug token list',
  'vulcan board ingest token --log debug revoke abc',
  'bun --cwd a --smol node_modules/.bin/vulcan board ingest token list',
  'bun --config bunfig.toml --cwd a --silent run node_modules/.bin/vulcan-board ingest token list',
];

const INGEST_ALLOWED = [
  'bun --cwd a --smol node_modules/.bin/vulcan board ingest serve --config ingest.json',
  'vulcan --cwd sub board serve',
  'vulcan board show',
  'vulcan board serve --port 4317',
  'vulcan board ingest serve --config ingest.json',
  'vulcan board ingest serve --config "$CONFIG"',
  'vulcan-board ingest serve --config ingest.json',
  'bun packages/board/dist/cli.js show',
  'echo board ingest token add',
  'vulcan event add --type note --summary "ask the owner to run board ingest token add"',
  'git commit -m "[#1] feat(events): vulcan board ingest token list is for the owner"',
];

const project = (): string => {
  const root = createProject({
    files: { 'package.json': '{}', [GUARD_MANIFEST_FILE]: guardManifest({ guard: {} }) },
  });
  const installed = join(root, 'node_modules', '@venizia', 'vulcan');

  mkdirSync(dirname(installed), { recursive: true });
  symlinkSync(PACKAGE_ROOT, installed);

  return root;
};

const claude = async (opts: { root: string; command: string }) => {
  const child = Bun.spawn(CLAUDE_GUARD_COMMAND, {
    cwd: opts.root,
    stdin: new TextEncoder().encode(
      `{"tool_name":"Bash","tool_input":{"command":${JSON.stringify(opts.command)}},"cwd":${JSON.stringify(opts.root)}}`,
    ),
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, CLAUDE_PROJECT_DIR: opts.root },
    timeout: SPAWN_TIMEOUT_MS,
    killSignal: 'SIGKILL',
  });
  const response = new Response(child.stdout);
  const result = await response.text();
  const stdout = quiet({ stdout: result });

  await child.exited;

  if (stdout === '') {
    return { decision: '', reason: '' };
  }

  const answer = JSON.parse(stdout).hookSpecificOutput;

  return { decision: answer.permissionDecision, reason: answer.permissionDecisionReason ?? '' };
};

const agy = (opts: { root: string; command: string }) => {
  const result = SpawnUtility.spawnSyncBounded({
    cmd: [process.execPath, AGY_SCRIPT],
    cwd: opts.root,
    env: { ...process.env },
    stdin: new Blob([
      JSON.stringify({
        conversationId: 'c',
        stepIdx: 2,
        toolCall: { name: 'run_command', args: { CommandLine: opts.command } },
        workspacePaths: [opts.root],
      }),
    ]),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const answer: { decision?: string; reason?: string } = JSON.parse(
    result.stdout.toString().trim() || '{}',
  );

  return { decision: answer.decision ?? '', reason: answer.reason ?? '' };
};

const omp = async (opts: { root: string; command: string }) => {
  let captured:
    | ((
        event: { toolName: string; input: Record<string, unknown> },
        context: { cwd: string; hasUI: boolean; ui: { confirm: () => Promise<boolean> } },
      ) => Promise<{ block: boolean; reason: string } | undefined>)
    | undefined;

  vulcanGuards({
    on: (_event, handler) => {
      captured = handler;
    },
  });

  const result = await captured?.(
    { toolName: 'bash', input: { command: opts.command } },
    { cwd: opts.root, hasUI: false, ui: { confirm: async () => false } },
  );

  return { decision: result?.block === true ? 'deny' : '', reason: result?.reason ?? '' };
};

describe('the owner-only forms of vulcan event ship are refused to an agent on every host', () => {
  const hosts = { claude, agy, omp };

  for (const [host, run] of Object.entries(hosts)) {
    test.each(OWNER_ONLY)(`${host}: %s is refused with the owner's line`, async (command) => {
      const answer = await run({ root: project(), command });

      expect(answer.decision).toBe('deny');
      expect(answer.reason).toContain('! vulcan event ship <name>');
    });

    test.each(OWNER_WRITES)(`${host}: %s is refused`, async (command) => {
      const answer = await run({ root: project(), command });

      expect(answer.decision).toBe('deny');
    });

    test(`${host}: a plain shipper, the wake and text that mentions the flags stay allowed`, async () => {
      const root = project();

      for (const command of ALLOWED) {
        const result = await run({ root, command });
        expect(result.decision, command).not.toBe('deny');
      }
    });
  }
});

describe('the token commands of an ingest server are refused to an agent on every host', () => {
  const hosts = { claude, agy, omp };

  for (const [host, run] of Object.entries(hosts)) {
    test.each(INGEST_TOKEN)(`${host}: %s is refused`, async (command) => {
      const answer = await run({ root: project(), command });

      expect(answer.decision).toBe('deny');
    });

    test(`${host}: the other board commands stay allowed`, async () => {
      const root = project();

      for (const command of INGEST_ALLOWED) {
        const result = await run({ root, command });

        expect(result.reason, command).not.toContain('ingest server');
      }
    });
  }

  test('the refusal says the owner runs it', async () => {
    const answer = await claude({
      root: project(),
      command: 'vulcan board ingest token list --config ingest.json',
    });

    expect(answer.reason).toContain('! vulcan board ingest token');
  });
});
