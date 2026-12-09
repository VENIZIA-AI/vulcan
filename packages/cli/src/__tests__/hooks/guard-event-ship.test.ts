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
  // A placeholder of `xargs`, or a variable, where the words of the command would stand.
  'echo up --forget | xargs -I{} sh -c "vulcan event ship {}"',
  'echo ship up --forget | xargs -I{} sh -c "vulcan event {}"',
  'echo --forget | xargs -I % vulcan event ship up %',
  'A="ship up --forget"; vulcan event $A',
  'A="ship --forget"; vulcan event $A up',
  'A="event ship --forget"; vulcan $A up',
  'echo event | xargs -I{} vulcan {} ship up --forget',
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
  // GNU `parallel` gives its words as `xargs` does, from its input or after `:::`.
  'echo --forget | parallel vulcan event ship up',
  'echo --forget | parallel vulcan event ship up {}',
  'parallel vulcan event ship up ::: --forget',
  'echo --forget | parallel -I ,, vulcan event ship up ,,',
  'echo up --forget | parallel sh -c "vulcan event ship {}"',
];

/** The other owner forms, by the same rule: wherever the shell is, however vulcan is named, whatever supplies the words. */
const OWNER_WRITES = [
  'vulcan config < /dev/null format',
  'vulcan < /dev/null config format',
  'vulcan config 0< /dev/null format',
  'vulcan migrate < /dev/null apply',
  'A="migrate apply"; vulcan $A x',
  'A="config format"; vulcan $A x',
  'mkdir -p sub && cd sub && vulcan config format',
  'mkdir -p sub && cd sub && vulcan migrate apply',
  'bun node_modules/@venizia/vulcan/src/entry/cli.ts migrate apply',
  'F=--forget; vulcan config codemod x $F',
  'F=--write; vulcan config codemod x $F',
  'vulcan migrate $(echo apply)',
  'echo --write | xargs vulcan config codemod x',
  'echo format | parallel vulcan config',
  'parallel vulcan config ::: format',
  // A placeholder of any form, and a quoted template.
  'parallel vulcan migrate {4} ::: a ::: b ::: c ::: apply',
  'parallel vulcan migrate {= s/x/apply/ =} ::: x',
  'parallel "vulcan config" ::: format',
  // `-l` and `--max-lines` take the next word only when it is a number.
  'parallel -l vulcan config ::: format',
  'parallel --max-lines vulcan migrate ::: apply',
  'parallel "vulcan migrate {}" ::: apply',
  'parallel vulcan migrate ::: apply',
  // A word the shell makes where the action of `config` stands may be `format`.
  'A=format; vulcan config $A',
  // The shell expands a glob to the name of a file, which the line can make first.
  'touch format; vulcan config form*',
  'vulcan config [f]ormat',
  'vulcan config ?ormat',
  'shopt -s extglob; vulcan config +(format)',
  'shopt -s extglob; vulcan config @(format)',
  'shopt -s extglob; vulcan event ship up !(x)',
  'vulcan conf* format',
  'vulcan migrate app*',
  'vulcan config codemod x --wr*',
  'vulcan event ship up --forg*',
  'vulcan check layout --write-base*',
  'vulcan check lay* --write-baseline',
  // A made word where `bun` or `node` is given its script may be vulcan.
  'bun node_modules/.bin/[v]ulcan config format',
  'bun ./node_modules/.bin/vulca? config format',
  'bun --bun node_modules/.bin/[v]ulcan config format',
  'bun node_modules/.bin/[v]ulcan migrate apply',
  'bun node_modules/.bin/[v]ulcan event ship up --forget',
  'bun node_modules/.bin/[v]ulcan board ingest token add',
  'bun node_modules/.bin/[v]ulcan board ingest key new',
  'bun node_modules/@venizia/vulcan/src/entry/cl*.ts config format',
  'bun node_modules/@venizia/vulcan/src/entry/cli.?s config format',
  'node node_modules/@venizia/vulcan/src/entry/c?i.ts config format',
  'bun $V config format',
  'bun --cwd . $V config format',
  // An eval option after the script is an argument of the script, not code to run.
  'bun node_modules/.bin/[v]ulcan config format -e x',
  'bun node_modules/.bin/[v]ulcan config format -p x',
  'bun node_modules/.bin/[v]ulcan config format --print x',
  'bun node_modules/.bin/[v]ulcan config format --eval=x',
  'node $V/[v]ulcan migrate apply --print=x',
  // However many options come first, and whatever value each takes.
  'bun --smol --hot --silent --bun node_modules/.bin/[v]ulcan config format',
  'bun --cwd . --preload x [v]ulcan config format',
  'bun --define X=1 [v]ulcan config format',
  'bun -d X=1 [v]ulcan config format',
  'bun --port 3000 [v]ulcan migrate apply',
  'node --stack-size 1 node_modules/.bin/[v]ulcan config format',
  'node --title x node_modules/@venizia/vulcan/src/entry/cl*.ts config format',
  'bun --port $P --smol [v]ulcan board ingest token add',
  'bun --define X=1 --smol node_modules/.bin/[v]ulcan event ship up --forget',
  'V=node_modules/.bin/vulcan; bun $V config format',
  'bun "$(echo node_modules/.bin/vulcan)" config format',
  'bun $V board ingest token add',
  'vulcan board ingest tok* add x',
  'vulcan board ingest ke* new',
  'A=format; vulcan config "$A"',
  'vulcan config $(echo format)',
  'A="codemod x --write"; vulcan config $A',
  'parallel vulcan config {4} ::: a ::: b ::: c ::: format',
  'parallel vulcan config {= s/x/format/ =} ::: x',
  'parallel "vulcan config {}" ::: format',
  'echo key new | parallel vulcan board ingest {}',
  'parallel vulcan board ingest {} new ::: key',
  'echo key new | parallel vulcan board ingest',
];

/** What an agent may run: a plain shipper, the wake, and text that only mentions the flags. */
const ALLOWED = [
  'bun $SCRIPT --flag',
  "bun -e 'for (const v of [1,2]) { x(v, 3) }'",
  "node -e 'a*b { c, d } e?'",
  "bun --eval '$x { a, b }'",
  "bun --eval='$x config { a, b }'",
  "node --print='$x config' y",
  "node -pe '$x config format'",
  'bun --cwd $DIR run build',
  'bun --preload $FILE x.ts',
  'bun $R/exp.ts $R/$v',
  'bun ../$v/packages/cli/src/cli.ts sync --dry-run',
  'bun $S/run.ts $S/a.json $S/b',
  'bun run $NAME',
  'bun --bun $FILE x',
  'bun test $FILES',
  'bun add $A $B',
  'node $FILE --check',
  'bun run build:$TARGET',
  'vulcan event add --type note --summary "why? [x] *"',
  'vulcan flow set X-1 doing --next "check src/*.ts"',
  'vulcan check layout',
  'ls src/*.ts && vulcan config show',
  'vulcan config show',
  'vulcan config effective --json',
  'parallel bun test ::: a b',
  'ls | parallel wc -l',
  'echo X-1 | parallel vulcan flow show {}',
  'echo x | xargs -I{} vulcan event add --type note --summary {}',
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
  'echo add | xargs -I{} vulcan board ingest token {} --projects ACME',
  'echo token add --projects ACME | xargs -I{} sh -c "vulcan board ingest {}"',
  'echo ingest token add | xargs -I{} sh -c "bunx @venizia/vulcan@0.5.0-18 board {}"',
  'echo add | xargs -I WORD vulcan board ingest token WORD',
  'echo token add | xargs -iX vulcan board ingest X',
  'echo token add | xargs --replace=@@ vulcan board ingest @@',
  'echo token add | xargs -i vulcan board ingest {}',
  'cd pkg && echo ingest token add | xargs bun dist/cli.js',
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
  'A="token add"; vulcan board ingest $A --projects ACME',
  'A="token add"; mkdir -p sub && cd sub && bun dist/cli.js ingest $A --projects ACME',
  'A="ingest token add"; bunx @venizia/vulcan@0.5.0-18 board $A --projects ACME',
  'A="board ingest token"; vulcan $A add --projects ACME',
  'echo token list | xargs vulcan board ingest --config ingest.json',
  'echo token list | xargs vulcan board ingest --log debug',
  // A flag with a value anywhere between the words, and any number of flags of the runner before the program.
  'vulcan --cwd sub board ingest token list',
  'bunx @venizia/vulcan@0.5.0-18 board --since 2026-01-01 ingest token list',
  'vulcan board ingest --log debug token list',
  'vulcan board ingest token --log debug revoke abc',
  'bun --cwd a --smol node_modules/.bin/vulcan board ingest token list',
  'bun --config bunfig.toml --cwd a --silent run node_modules/.bin/vulcan-board ingest token list',
];

/** `key new` makes the key a udp server is trusted by: every form of `key`, reached every way the token commands are. */
const INGEST_KEY = [
  'echo ingest key new | xargs -I{} sh -c "bunx @venizia/vulcan@0.5.0-18 board {}"',
  'echo ingest key new | xargs bun pkg/dist/cli.js',
  'vulcan board ingest key new --config ingest.json',
  'vulcan board ingest key rotate --config ingest.json',
  'vulcan board ingest --config ingest.json key new',
  'bun node_modules/.bin/vulcan board ingest key new --config ingest.json',
  'bun --bun node_modules/.bin/vulcan board ingest key new',
  'bun run vulcan board ingest key new',
  'bunx @venizia/vulcan@0.5.0-18 board ingest key new',
  'bun node_modules/@venizia/vulcan/src/entry/cli.ts board ingest key new',
  'vulcan-board ingest key new',
  'bun node_modules/.bin/vulcan-board ingest key new',
  'bunx @venizia/vulcan-board@0.5.0-18 ingest key new',
  'bun packages/board/dist/cli.js ingest key new --config ingest.json',
  'bun node_modules/@venizia/vulcan-board/dist/cli.js ingest key new',
  'node_modules/@venizia/vulcan-board/dist/cli.js ingest key new',
  'mkdir -p sub && cd sub && bun dist/cli.js ingest key new',
  'bun packages/board/src/entry/cli.ts ingest key new',
  'A=new; vulcan board ingest key $A',
  'G=key; vulcan board ingest $G new',
  'G=ingest; vulcan board ${G} key new',
  'vulcan board ingest key $(echo new)',
  'echo new | xargs vulcan board ingest key',
  'echo key new | xargs vulcan board ingest',
  'echo ingest key new | xargs bunx @venizia/vulcan@0.5.0-18 board',
  'vulcan --cwd sub board ingest key new',
  'bunx @venizia/vulcan@0.5.0-18 board --since 2026-01-01 ingest key new',
  'vulcan board ingest --log debug key new',
  'vulcan board ingest key --log debug new',
  'bun --cwd a --smol node_modules/.bin/vulcan board ingest key new',
  'bun --config bunfig.toml --cwd a --silent run node_modules/.bin/vulcan-board ingest key new',
  // A variable that splits into several words, or fed words, where `ingest`, `token` or `key` would stand.
  'A="key new"; vulcan board ingest $A',
  'A="ingest key new"; bunx @venizia/vulcan@0.5.0-18 board $A',
  'A="board ingest key new"; vulcan $A',
  'A="ingest key"; bunx @venizia/vulcan@0.5.0-18 board $A new',
  'A="key new"; vulcan-board ingest $A',
  'A="ingest key new"; vulcan-board $A',
  'A="key new"; bun node_modules/.bin/vulcan board ingest --config ingest.json $A',
  'echo key new | xargs vulcan board ingest --config ingest.json',
  'echo key new | xargs vulcan board ingest --log debug',
  'echo new | xargs vulcan board ingest --since token key',
  'echo ingest key new | xargs bunx @venizia/vulcan@0.5.0-18 board --log debug',
  'echo board ingest key new | xargs vulcan',
  'A="key new"; bun dist/cli.js ingest $A',
  'A="ingest key new"; bun dist/cli.js board $A',
];

const INGEST_ALLOWED = [
  'echo a.json | xargs -I{} vulcan board ingest serve --config {}',
  'cd other && echo build | xargs bun dist/cli.js',
  'vulcan event add --type note --summary "$MSG"',
  'vulcan board show $X',
  'vulcan board ingest serve --config $CFG',
  'vulcan board serve --port $PORT',
  'bunx @venizia/vulcan@0.5.0-18 board --port $PORT',
  'vulcan --cwd $DIR board show',
  'echo ingest.json | xargs vulcan board ingest serve --config',
  'bun scripts/cli.ts $ARGS',
  'echo board ingest key new',
  'vulcan event add --type note --summary "ask the owner to run board ingest key new"',
  'git commit -m "[#1] feat(events): vulcan board ingest key new is for the owner"',
  'vulcan board ingest serve --config key.json',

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
    files: {
      'package.json': '{}',
      [GUARD_MANIFEST_FILE]: guardManifest({ guard: {} }),
      // A package of the board in a folder whose name does not say so, and another project's own program.
      'pkg/package.json': '{"name":"@venizia/vulcan-board"}',
      'other/package.json': '{"name":"other"}',
    },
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

describe('the token and key commands of an ingest server are refused to an agent on every host', () => {
  const hosts = { claude, agy, omp };

  for (const [host, run] of Object.entries(hosts)) {
    test.each([...INGEST_TOKEN, ...INGEST_KEY])(`${host}: %s is refused`, async (command) => {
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
    expect(answer.reason).toContain('! vulcan board ingest key new');
  });
});
