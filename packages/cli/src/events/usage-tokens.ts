import { JsonValue } from '../common/json.ts';
import { RecordValue } from '../common/record.ts';
import { EventConstants } from './common/index.ts';
import type { TTranscriptSide } from './common/index.ts';
import { EventFlow } from './flow.ts';

/** The four counts of one iteration or one message, and the thinking part of the output when the message says it. */
export interface ITokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  thinking?: number;
}

/** One transcript message as counted: its flow, when it was written, and its tokens by model. */
export interface IMessage {
  flowId?: string;
  time?: number;
  byModel: Map<string, ITokens>;
}

const ASSISTANT = '"type":"assistant"';

const countOf = (opts: { value: unknown }): number => {
  return typeof opts.value === 'number' && Number.isFinite(opts.value) && opts.value > 0
    ? Math.floor(opts.value)
    : 0;
};

/** The tokens of one transcript line, and their sums by model. */
export class UsageTokens {
  static addTo(opts: { totals: Map<string, ITokens>; model: string; tokens: ITokens }): void {
    const total = opts.totals.get(opts.model) ?? {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    };

    total.input += opts.tokens.input;
    total.output += opts.tokens.output;
    total.cacheRead += opts.tokens.cacheRead;
    total.cacheWrite += opts.tokens.cacheWrite;

    if (opts.tokens.thinking !== undefined) {
      total.thinking = (total.thinking ?? 0) + opts.tokens.thinking;
    }

    opts.totals.set(opts.model, total);
  }

  /** The larger of each count, per model: a message repeated over several lines is counted at its largest line, not its first. */
  static largest(opts: {
    left: Map<string, ITokens>;
    right: Map<string, ITokens>;
  }): Map<string, ITokens> {
    const merged = new Map<string, ITokens>();

    const models = new Set([...opts.left.keys(), ...opts.right.keys()]);

    for (const model of models) {
      const a = opts.left.get(model);
      const b = opts.right.get(model);

      const thinking = [a?.thinking, b?.thinking].filter((count) => {
        return count !== undefined;
      });

      merged.set(model, {
        ...(thinking.length === 0 ? {} : { thinking: Math.max(...thinking) }),
        input: Math.max(a?.input ?? 0, b?.input ?? 0),
        output: Math.max(a?.output ?? 0, b?.output ?? 0),
        cacheRead: Math.max(a?.cacheRead ?? 0, b?.cacheRead ?? 0),
        cacheWrite: Math.max(a?.cacheWrite ?? 0, b?.cacheWrite ?? 0),
      });
    }

    return merged;
  }

  /** The id, the branch's flow, the time and the tokens of one transcript line, by model; `undefined` when it is not an assistant message with usage, or is of the other side. */
  static messageOf(opts: {
    line: string;
    side: TTranscriptSide;
  }): (IMessage & { id: string }) | undefined {
    // A cheap test first: most lines of a transcript are tool results and user text, and are never parsed.
    if (!opts.line.includes(ASSISTANT)) {
      return undefined;
    }

    const value = JsonValue.parse({ text: opts.line });

    if (value === undefined) {
      return undefined;
    }

    const message = RecordValue.isRecord(value) ? value.message : undefined;
    const usage = RecordValue.isRecord(message) ? message.usage : undefined;

    if (
      !RecordValue.isRecord(value) ||
      value.type !== 'assistant' ||
      (value.isSidechain === true) !== (opts.side === 'sub') ||
      !RecordValue.isRecord(message) ||
      !RecordValue.isRecord(usage) ||
      typeof message.id !== 'string'
    ) {
      return undefined;
    }

    const model = typeof message.model === 'string' ? message.model : EventConstants.USAGE_NO_MODEL;
    const iterations = Array.isArray(usage.iterations) ? usage.iterations : [];
    const parts: { model: string; source: unknown }[] =
      iterations.length === 0
        ? [{ model, source: usage }]
        : iterations.map((iteration: unknown) => {
            return {
              model:
                RecordValue.isRecord(iteration) && typeof iteration.model === 'string'
                  ? iteration.model
                  : model,
              source: iteration,
            };
          });
    const byModel = new Map<string, ITokens>();

    for (const part of parts) {
      if (!RecordValue.isRecord(part.source)) {
        continue;
      }

      UsageTokens.addTo({
        totals: byModel,
        model: part.model,
        tokens: {
          input: countOf({ value: part.source.input_tokens }),
          output: countOf({ value: part.source.output_tokens }),
          cacheRead: countOf({ value: part.source.cache_read_input_tokens }),
          cacheWrite: countOf({ value: part.source.cache_creation_input_tokens }),
        },
      });
    }

    // The thinking count is the message's own, beside the counts of its model; an advisor's iteration reports none.
    const details = usage.output_tokens_details;
    const own = byModel.get(model);

    if (
      own !== undefined &&
      RecordValue.isRecord(details) &&
      typeof details.thinking_tokens === 'number'
    ) {
      own.thinking = countOf({ value: details.thinking_tokens });
    }

    const branch = typeof value.gitBranch === 'string' ? value.gitBranch : '';
    const flowId = branch === '' ? undefined : EventFlow.fromBranchName({ branch });
    const time = typeof value.timestamp === 'string' ? Date.parse(value.timestamp) : Number.NaN;

    return {
      id: message.id,
      byModel,
      ...(flowId === undefined ? {} : { flowId }),
      ...(Number.isFinite(time) ? { time } : {}),
    };
  }
}
