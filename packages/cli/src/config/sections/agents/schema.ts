import { z } from 'zod';
import { LoaderEnvironment } from '../../../hooks/loader-environment.ts';
import { HOOKS_FOLDER } from '../../../agents/hooks-folder.ts';
import { CodingAgents } from '../../common/index.ts';

const CodingAgentSchema = z.string().refine(
  (value) => {
    return CodingAgents.isValid(value);
  },
  {
    message: `one of: ${[...CodingAgents.SCHEME_SET].join(', ')}`,
  },
);

export const AGENTS_SECTION = {
  /** The project's suggested agents; each developer's own choice lives in `.agents/local/profile.json`. */
  agents: z.array(CodingAgentSchema).optional(),
  /**
   * Run the hooks from a released VULCAN installed in a folder of its own (`.agents/guard`: a `package.json` that depends on one exact
   * `@venizia/vulcan`, and its lock) and not from `node_modules/@venizia/vulcan`: for a repository where that is a link to the source being
   * edited, so a broken file in the hook chain would deny every call. `vulcan project sync` writes the hook commands of Claude Code, Codex
   * and Antigravity, and the guard extension of omp and pi, with this folder; unset (the default) they use `node_modules/@venizia/vulcan`.
   * Set it only when the release installed there knows this key: the pinned hooks read this config.
   */
  hooksFolder: z.literal(HOOKS_FOLDER).optional(),
};

export const CLAUDE_SECTION = {
  /** Team-shared Claude settings (permissions, env, enabledPlugins...), merged by sync over personal keys. */
  claude: z
    .strictObject({
      /** The Claude settings merged into `.claude/settings.json`; an `env` that sets a `VULCAN_GUARD*` variable, `BUN_OPTIONS`, `NODE_OPTIONS` or a `BUN_CONFIG_*` variable is refused. */
      settings: z
        .record(z.string(), z.unknown())
        .superRefine((settings, context) => {
          const env = settings['env'];

          if (typeof env !== 'object' || env === null || Array.isArray(env)) {
            return;
          }

          const guardNames = Object.keys(env).filter((key) => {
            return /^VULCAN_GUARD/.test(key);
          });

          for (const name of guardNames) {
            context.addIssue({
              code: 'custom',
              message: `${name} is the owner's choice and belongs in the environment that launches the agent, not in the project's Claude settings, which an agent can edit`,
            });
          }

          const strippedNames = Object.keys(env).filter((key) => {
            return LoaderEnvironment.isStripped(key);
          });

          for (const name of strippedNames) {
            context.addIssue({
              code: 'custom',
              message: `${name} changes what bun loads before a guard runs, and every hook inherits the \`env\` of these settings: it is refused here, and the hooks remove it from their own environment`,
            });
          }
        })
        .default({}),
    })
    .default({ settings: {} }),
};
