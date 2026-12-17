// Written by `vulcan project sync` for omp; sync rewrites it, so change the event hooks, not this file.
//
// VULCAN's agent event log for omp. It sends what omp says about a session (it started, a tool ran) to ONE hook process per event
// (node_modules/@venizia/vulcan/base/hooks/event.ts omp), which logs names and short labels only: never a command, a path or a message body.
// It blocks only the first `write` or `edit` of a kind of file in a session, once, to name the rules lookup (`tool_call` below), and never throws: a missing install, a missing bun or a crash is a line not logged. The spawns run beside omp; when a
// turn ends (`agent_end`) and when the session shuts down, the extension waits for the ones it started, for at most five seconds, because
// omp may end the process group before a spawn that nobody waits for has written its line.
// Only node: modules are imported, so any host that loads TypeScript can load it.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve as resolvePath } from 'node:path';

interface IContext {
  cwd: string;
  sessionManager?: { getSessionId?: () => unknown };
  model?: { id?: unknown };
}

interface IHost {
  on: (event: string, handler: (event: unknown, context: IContext) => unknown) => unknown;
}

// One literal, so `agent.hooksFolder` can switch it when sync copies this file (`HooksFolder.rewrite`).
const PACKAGE_DIRECTORY = 'node_modules/@venizia/vulcan';
const HOOKS_DIRECTORY = join(PACKAGE_DIRECTORY, 'base', 'hooks');
/** The longest the extension waits, at the end of a turn or of the session, for the spawns it started; `VULCAN_EVENTS_WAIT_MS`, a positive integer, may only shorten it. */
const WAIT_CAP_MS = 5000;

const waitMs = (): number => {
  return /^[1-9][0-9]*$/.test(process.env.VULCAN_EVENTS_WAIT_MS ?? '')
    ? Math.min(Number(process.env.VULCAN_EVENTS_WAIT_MS), WAIT_CAP_MS)
    : WAIT_CAP_MS;
};

/** The tools the hook logs something for, and the one field of each input it reads (`src/events/event-input.ts`): nothing else of an input is sent, a write's content least of all. */
const LOGGED_FIELDS = new Map([
  ['bash', 'command'],
  ['write', 'path'],
  ['edit', 'path'],
]);
/** A hook process that has not ended by then is killed: a log line is never worth a hung agent. */
const SPAWN_TIMEOUT_MS = 15_000;
/** The rules hook answers before the call runs, so a call waits for it; it is killed after this and the call goes on without context. */
const ASK_TIMEOUT_MS = 5000;

/** The variables an event hook does not inherit: a copy of `src/hooks/loader-environment.ts` (this file imports only node: modules); a test holds them equal. */
class LoaderNames {
  static readonly WHOLE = ['BUN_OPTIONS', 'NODE_OPTIONS'];
  static readonly PREFIXES = ['BUN_CONFIG_', 'BUN_INSPECT'];
}

const withoutLoaderNames = (opts: {
  env: Record<string, string | undefined>;
}): Record<string, string | undefined> => {
  return Object.fromEntries(
    Object.entries(opts.env).filter(([name]) => {
      return (
        !LoaderNames.WHOLE.includes(name) &&
        !LoaderNames.PREFIXES.some((prefix) => {
          return name.startsWith(prefix);
        })
      );
    }),
  );
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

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
const spawnHook = (opts: { script: string; root: string; record: string }): Promise<void> => {
  return new Promise<void>((resolve) => {
    try {
      // bun reads `.env` and `bunfig.toml` from the working directory: a file an agent writes there must not reach a hook.
      const child = spawn('bun', ['--no-env-file', '--config=/dev/null', opts.script, 'omp'], {
        cwd: opts.root,
        env: withoutLoaderNames({ env: process.env }),
        stdio: ['pipe', 'ignore', 'ignore'],
        timeout: SPAWN_TIMEOUT_MS,
      });

      // `on`, not `once`: a ChildProcess can emit `error` again (a failed kill at the timeout), and an event with no listener throws in omp's process.
      child.on('error', () => {
        return resolve();
      });
      child.on('close', () => {
        return resolve();
      });
      child.stdin.on('error', () => {
        return resolve();
      });
      child.stdin.end(opts.record);
      // eslint-disable-next-line @venizia/no-silent-catch -- a spawn that cannot start is a line not logged; an extension speaks only its protocol
    } catch {
      resolve();
    }
  });
};

/** Runs the hook with `record` on stdin and resolves with what it printed (at most `ASK_TIMEOUT_MS`); never rejects, and an empty text is no answer. */
const askHook = (opts: { script: string; root: string; record: string }): Promise<string> => {
  return new Promise<string>((resolve) => {
    try {
      const child = spawn('bun', ['--no-env-file', '--config=/dev/null', opts.script, 'omp'], {
        cwd: opts.root,
        env: withoutLoaderNames({ env: process.env }),
        stdio: ['pipe', 'pipe', 'ignore'],
        timeout: ASK_TIMEOUT_MS,
      });
      let printed = '';

      child.stdout.on('data', (chunk: Buffer) => {
        printed += chunk.toString();
      });
      child.on('error', () => {
        return resolve('');
      });
      child.on('close', () => {
        return resolve(printed);
      });
      child.stdin.on('error', () => {
        return resolve('');
      });
      child.stdin.end(opts.record);
      // eslint-disable-next-line @venizia/no-silent-catch -- a spawn that cannot start is no answer; an extension speaks only its protocol
    } catch {
      resolve('');
    }
  });
};

/** The `additionalContext` of the answer of `rules-before-edit.ts`, or `undefined` when it printed none or something else. */
const contextOf = (opts: { printed: string }): string | undefined => {
  try {
    const answer: unknown = JSON.parse(opts.printed);
    const output = isRecord(answer) ? answer.hookSpecificOutput : undefined;
    const context = isRecord(output) ? output.additionalContext : undefined;

    return typeof context === 'string' && context !== '' ? context : undefined;
    // eslint-disable-next-line @venizia/no-silent-catch -- nothing printed is no context; an extension speaks only its protocol
  } catch {
    return undefined;
  }
};

/** What omp says, as the record the hook's `omp` adapter reads (`src/events/event-input.ts`). */
const recordOf = (opts: {
  fields: Record<string, unknown>;
  context: IContext;
  root: string;
  cwd?: string;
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
    cwd: opts.cwd ?? opts.context.cwd,
    root: opts.root,
    ...(typeof model === 'string' ? { model } : {}),
  });
};

export default function vulcanEvents(host: IHost): void {
  const pending = new Set<Promise<void>>();

  const send = (opts: {
    fields: Record<string, unknown>;
    context: IContext;
    cwd?: string;
  }): void => {
    const root = rootOf({ cwd: opts.context.cwd });
    const script = join(root, HOOKS_DIRECTORY, 'event.ts');

    if (!existsSync(script)) {
      return;
    }

    const run = spawnHook({
      script,
      root,
      record: recordOf({ fields: opts.fields, context: opts.context, root, cwd: opts.cwd }),
    });

    const tracked: Promise<void> = run.finally(() => {
      return pending.delete(tracked);
    });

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
    handler: (event: unknown, context: IContext) => unknown;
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
  // `tool_result` carries the tool name, the input and `isError` (omp 19.0.1): a call that failed is not sent.
  listen({
    name: 'tool_result',
    handler: (event, context) => {
      if (!isRecord(event) || event.isError === true || typeof event.toolName !== 'string') {
        return;
      }

      const from = LOGGED_FIELDS.get(event.toolName);
      const value = isRecord(event.input) && from !== undefined ? event.input[from] : undefined;

      if (from === undefined || typeof value !== 'string' || !isRecord(event.input)) {
        return;
      }

      // A `bash` call that names a `cwd` runs there, so a commit in another repository is not this project's: the hook bounds it as for Claude Code.
      const argument = event.toolName === 'bash' ? event.input.cwd : undefined;

      send({
        fields: {
          event: 'tool_result',
          toolName: event.toolName,
          input: Object.fromEntries([[from, value]]),
        },
        context,
        ...(typeof argument === 'string' && argument !== ''
          ? { cwd: resolvePath(context.cwd, argument) }
          : {}),
      });
    },
  });
  // Before a `write` or `edit` call: the rules hook may answer with one line naming the lookup. omp adds a handler's `additionalContext` to the call's result, so it would arrive after the write: the first write of a kind is blocked once with that line as the reason (the hook marked the kind, so the retry passes).
  listen({
    name: 'tool_call',
    handler: async (event, context) => {
      if (
        !isRecord(event) ||
        (event.toolName !== 'write' && event.toolName !== 'edit') ||
        !isRecord(event.input) ||
        typeof event.input.path !== 'string'
      ) {
        return undefined;
      }

      const root = rootOf({ cwd: context.cwd });
      const script = join(root, HOOKS_DIRECTORY, 'rules-before-edit.ts');

      if (!existsSync(script)) {
        return undefined;
      }

      const printed = await askHook({
        script,
        root,
        record: recordOf({
          fields: {
            event: 'tool_call',
            toolName: event.toolName,
            input: Object.fromEntries([['path', event.input.path]]),
          },
          context,
          root,
        }),
      });
      const additionalContext = contextOf({ printed });

      return additionalContext === undefined
        ? undefined
        : { block: true, reason: additionalContext };
    },
  });
  listen({
    name: 'agent_end',
    handler: () => {
      return settle();
    },
  });
  listen({
    name: 'session_shutdown',
    handler: () => {
      return settle();
    },
  });
}
