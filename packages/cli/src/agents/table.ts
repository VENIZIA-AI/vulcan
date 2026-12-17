import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { BASE_DIRECTORY } from '../common/index.ts';
import { AgentConstants, AgentEntrySchema, AgentGuardKinds } from './common/index.ts';
import type { TAgentEntry } from './common/index.ts';

const TableSchema = z.array(AgentEntrySchema).superRefine((entries, context) => {
  const seen = new Set<string>();

  const indexedEntries = entries.entries();

  for (const [index, entry] of indexedEntries) {
    if (seen.has(entry.id)) {
      context.addIssue({
        code: 'custom',
        path: [index, 'id'],
        message: `'${entry.id}' is used twice`,
      });
    }

    seen.add(entry.id);
  }
});

let cached: TAgentEntry[] | undefined;

export class AgentTable {
  /** The shipped table, in the order the questions and the list show it; a broken table throws. */
  static read(): TAgentEntry[] {
    cached ??= TableSchema.parse(
      JSON.parse(readFileSync(join(BASE_DIRECTORY, 'agents.json'), 'utf8')),
    );

    return cached;
  }

  /** The events extension of an agent that takes one (omp only): beside its guard extension; `undefined` for any other agent. */
  static eventsExtensionOf(opts: { entry: TAgentEntry }): string | undefined {
    return opts.entry.guards?.kind === AgentGuardKinds.EXTENSION &&
      opts.entry.id === AgentConstants.EVENTS_EXTENSION_AGENT
      ? join(dirname(opts.entry.guards.path), AgentConstants.EVENTS_EXTENSION_FILE)
      : undefined;
  }

  static agentIds(): string[] {
    return AgentTable.read().map((entry) => {
      return entry.id;
    });
  }
}
