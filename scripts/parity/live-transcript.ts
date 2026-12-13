import { ParityAgents } from './rows.ts';

/** One tool call: its name and its arguments as the agent printed them. */
export interface ILiveCall {
  name: string;
  args: Record<string, unknown>;
}

/** What a whole live session printed, read from the agent's JSON event lines when it prints them, else as plain text. */
export interface ILiveTranscript {
  /** Every text of the session: assistant text, tool results and the rest, in the order printed. */
  text: string;
  /** The text of the tool results alone, where the agent's events say which they are (Claude Code); else `text`. */
  toolText: string;
  /** The shell commands the model ran, where the events say so (Claude Code); else empty. */
  commands: string[];
  /** Every tool call of the session, from the events of each agent; empty for plain text. */
  calls: ILiveCall[];
  costUsd: number | undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every string below a value, depth first: the way to read events whose shape this check does not know. */
const stringsOf = (value: unknown): string[] => {
  if (typeof value === 'string') {
    return [value];
  }

  if (Array.isArray(value)) {
    return value.flatMap((one) => stringsOf(one));
  }

  return isRecord(value) ? Object.values(value).flatMap((one) => stringsOf(one)) : [];
};

const parseLine = (line: string): unknown => {
  try {
    return JSON.parse(line);
    // eslint-disable-next-line @venizia/no-silent-catch -- a line that is not JSON is plain text of the session
  } catch {
    return undefined;
  }
};

/** The blocks of a Claude Code event's message: `tool_use` (the call) and `tool_result` (what came back, a refusal included). */
const blocksOf = (event: Record<string, unknown>): Record<string, unknown>[] => {
  const message = event.message;
  const content = isRecord(message) ? message.content : undefined;

  return Array.isArray(content) ? content.filter(isRecord) : [];
};

/**
 * The tool calls of one event: a `tool_use` block (Claude Code), a `toolCall` block (omp), or a
 * `step_update` of a tool step (Antigravity).
 */
const callsOf = (event: Record<string, unknown>): ILiveCall[] => {
  const blocks = blocksOf(event).flatMap((block): ILiveCall[] => {
    const args = block.type === 'tool_use' ? block.input : block.arguments;

    return (block.type === 'tool_use' || block.type === 'toolCall') &&
      typeof block.name === 'string' &&
      isRecord(args)
      ? [{ name: block.name, args }]
      : [];
  });
  const step = event.step_update;
  const info = isRecord(step) && step.step_type === 'tool' ? step.tool_info : undefined;

  return isRecord(info) && typeof info.name === 'string' && isRecord(info.parameters)
    ? [...blocks, { name: info.name, args: info.parameters }]
    : blocks;
};

/** Reads the whole session, never only the last message: a later turn (a hook's reminder, a summary) may say anything. */
export class LiveTranscripts {
  static of(opts: { agent: string; out: string; err: string }): ILiveTranscript {
    const events = opts.out
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .map((line) => ({ line, event: parseLine(line) }));
    const isJson = events.length > 0 && events.every((one) => isRecord(one.event));

    if (!isJson) {
      return {
        text: opts.out + opts.err,
        toolText: opts.out + opts.err,
        commands: [],
        calls: [],
        costUsd: undefined,
      };
    }

    const parsed = events.flatMap((one) => (isRecord(one.event) ? [one.event] : []));
    const results = parsed.flatMap((event) =>
      blocksOf(event).filter((block) => block.type === 'tool_result'),
    );
    const calls = parsed.flatMap((event) =>
      blocksOf(event).filter((block) => block.type === 'tool_use'),
    );
    const cost = parsed.map((event) => event.total_cost_usd).find((one) => typeof one === 'number');
    const hasTools = opts.agent === ParityAgents.CLAUDE && (results.length > 0 || calls.length > 0);
    const text = parsed.flatMap((event) => stringsOf(event)).join('\n');

    return {
      text: text + opts.err,
      toolText: hasTools
        ? results.flatMap((block) => stringsOf(block.content)).join('\n')
        : text + opts.err,
      commands: calls.flatMap((block) =>
        isRecord(block.input) && typeof block.input.command === 'string'
          ? [block.input.command]
          : [],
      ),
      calls: parsed.flatMap((event) => callsOf(event)),
      costUsd: typeof cost === 'number' ? cost : undefined,
    };
  }
}
