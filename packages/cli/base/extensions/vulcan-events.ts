// Written by `vulcan project sync` for omp; sync rewrites it, so change the event hooks, not this file.
//
// VULCAN's agent event log for omp. It sends what omp says about a session (it started, a tool ran) to ONE hook process per event
// (node_modules/@venizia/vulcan/base/hooks/event.ts omp), which logs names and short labels only: never a command, a path or a message body.
// It never blocks and never throws: a missing install, a missing bun or a crash is a line not logged. The spawns run beside omp; when a
// turn ends (`agent_end`) and when the session shuts down, the extension waits for the ones it started, for at most five seconds, because
// omp may end the process group before a spawn that nobody waits for has written its line.
// Only node: modules are imported, so any host that loads TypeScript can load it.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

interface IToolCall {
  toolName?: unknown;
  toolCallId?: unknown;
  input?: unknown;
}

interface IToolEnd {
  toolName?: unknown;
  toolCallId?: unknown;
  isError?: unknown;
}

interface IContext {
  cwd: string;
  sessionManager?: { getSessionId?: () => unknown };
  model?: { id?: unknown };
}

interface IHost {
  on: (event: string, handler: (event: never, context: IContext) => unknown) => unknown;
}

// One literal, so `agent.hooksFolder` can switch it when sync copies this file (`HooksFolder.rewrite`).
const PACKAGE_DIRECTORY = 'node_modules/@venizia/vulcan';
const HOOKS_DIRECTORY = join(PACKAGE_DIRECTORY, 'base', 'hooks');
/** The longest the extension waits, at the end of a turn or of the session, for the spawns it started; `VULCAN_EVENTS_WAIT_MS`, a positive integer, may only shorten it. */
const WAIT_CAP_MS = 5000;
const waitMs = (): number =>
  /^[1-9][0-9]*$/.test(process.env.VULCAN_EVENTS_WAIT_MS ?? '')
    ? Math.min(Number(process.env.VULCAN_EVENTS_WAIT_MS), WAIT_CAP_MS)
    : WAIT_CAP_MS;
/** The tools the hook logs something for; a call of any other is not sent. */
const LOGGED_TOOLS = ['bash', 'write', 'edit'];
/** A hook process that has not ended by then is killed: a log line is never worth a hung agent. */
const SPAWN_TIMEOUT_MS = 15_000;

/** The variables an event hook does not inherit: a copy of `src/hooks/loader-environment.ts` (this file imports only node: modules); a test holds them equal. */
class LoaderNames {
  static readonly WHOLE = ['BUN_OPTIONS', 'NODE_OPTIONS'];
  static readonly PREFIXES = ['BUN_CONFIG_', 'BUN_INSPECT'];
}

const withoutLoaderNames = (opts: {
  env: Record<string, string | undefined>;
}): Record<string, string | undefined> =>
  Object.fromEntries(
    Object.entries(opts.env).filter(
      ([name]) =>
        !LoaderNames.WHOLE.includes(name) &&
        !LoaderNames.PREFIXES.some((prefix) => name.startsWith(prefix)),
    ),
  );

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The project root: the nearest folder at or above `cwd` that has the package installed, else `cwd`. */
const rootOf = (opts: { cwd: string }): string => {
  let directory = opts.cwd;

  for (;;) {
    if (existsSync(join(directory, HOOKS_DIRECTORY))) {
      return directory;
    }

    const parent = dirname(directory);

    if (parent === directory) {
      return opts.cwd;
    }

    directory = parent;
  }
};

/** Runs the hook with `record` on stdin; resolves when it ends, fails or is killed, and never rejects. */
const spawnHook = (opts: { script: string; root: string; record: string }): Promise<void> =>
  new Promise<void>((resolve) => {
    try {
      // bun reads `.env` and `bunfig.toml` from the working directory: a file an agent writes there must not reach a hook.
      const child = spawn('bun', ['--no-env-file', '--config=/dev/null', opts.script, 'omp'], {
        cwd: opts.root,
        env: withoutLoaderNames({ env: process.env }),
        stdio: ['pipe', 'ignore', 'ignore'],
        timeout: SPAWN_TIMEOUT_MS,
      });

      child.once('error', () => resolve());
      child.once('close', () => resolve());
      child.stdin.once('error', () => resolve());
      child.stdin.end(opts.record);
      // eslint-disable-next-line @venizia/no-silent-catch -- a spawn that cannot start is a line not logged; an extension speaks only its protocol
    } catch {
      resolve();
    }
  });

/** What omp says, as the record the hook's `omp` adapter reads (`src/events/event-input.ts`). */
const recordOf = (opts: {
  fields: Record<string, unknown>;
  context: IContext;
  root: string;
}): string => {
  let session: unknown;

  try {
    session = opts.context.sessionManager?.getSessionId?.();
    // eslint-disable-next-line @venizia/no-silent-catch -- no session id is a record with an empty one; an extension speaks only its protocol
  } catch {
    session = undefined;
  }

  const model = opts.context.model?.id;

  return JSON.stringify({
    ...opts.fields,
    sessionId: typeof session === 'string' ? session : '',
    cwd: opts.context.cwd,
    root: opts.root,
    ...(typeof model === 'string' ? { model } : {}),
  });
};

export default function vulcanEvents(host: IHost): void {
  const pending = new Set<Promise<void>>();
  /** The input of each tool call that is running, by its id: omp's `tool_execution_end` carries the result and not the arguments. */
  const inputs = new Map<string, Record<string, unknown>>();

  const send = (opts: { fields: Record<string, unknown>; context: IContext }): void => {
    const root = rootOf({ cwd: opts.context.cwd });
    const script = join(root, HOOKS_DIRECTORY, 'event.ts');

    if (!existsSync(script)) {
      return;
    }

    const run = spawnHook({
      script,
      root,
      record: recordOf({ fields: opts.fields, context: opts.context, root }),
    });

    const tracked: Promise<void> = run.finally(() => pending.delete(tracked));

    pending.add(tracked);
  };

  /** Waits for the spawns started so far, at most `waitMs()`. */
  const settle = async (): Promise<void> => {
    if (pending.size === 0) {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;

    await Promise.race([
      Promise.allSettled([...pending]),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, waitMs());
      }),
    ]);
    clearTimeout(timer);
  };

  const listen = (opts: {
    name: string;
    handler: (event: never, context: IContext) => unknown;
  }): void => {
    try {
      host.on(opts.name, opts.handler);
      // eslint-disable-next-line @venizia/no-silent-catch -- an omp release without this event: the others still log; an extension speaks only its protocol
    } catch {
      // not an event of this omp
    }
  };

  listen({
    name: 'session_start',
    handler: (_event, context) => {
      send({ fields: { event: 'session_start' }, context });
    },
  });
  listen({
    name: 'tool_call',
    handler: (event: IToolCall) => {
      if (typeof event.toolCallId === 'string' && isRecord(event.input)) {
        inputs.set(event.toolCallId, event.input);
      }
    },
  });
  listen({
    name: 'tool_execution_end',
    handler: (event: IToolEnd, context) => {
      const id = typeof event.toolCallId === 'string' ? event.toolCallId : '';
      const input = inputs.get(id);

      inputs.delete(id);

      if (
        event.isError === true ||
        typeof event.toolName !== 'string' ||
        !LOGGED_TOOLS.includes(event.toolName) ||
        input === undefined
      ) {
        return;
      }

      send({ fields: { event: 'tool_execution_end', toolName: event.toolName, input }, context });
    },
  });
  listen({ name: 'agent_end', handler: () => settle() });
  listen({ name: 'session_shutdown', handler: () => settle() });
}
