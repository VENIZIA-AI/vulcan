import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ProjectLayout } from '../common/index.ts';
import { ConfigLoader } from '../config/index.ts';
import { OwnerConfigSchema } from '../config/sections/owner/index.ts';
import { ManifestConstants } from '../manifest/index.ts';
import { OwnerCard, OwnerProfile, OwnerView, ReplySwitch } from '../owner/index.ts';
import { RuleLayout } from '../rules/layout.ts';

/**
 * Builds the digest printed at session start by the session-start hook: what only this session knows - a config
 * problem, where scratch goes, how to answer this owner. The rules themselves are the block of AGENTS.md
 * (`RulesBlock`), which every agent reads, Claude Code through CLAUDE.md.
 */
export class SessionDigest {
  /** Claude Code gives the model a hook's output whole up to 10,000 bytes, beyond that a file and its first 2 KB; the digest stays within the 2 KB. */
  static readonly MAX_BYTES = 2048;

  /**
   * How to answer the owner and the person's profile card, as the digest carries them (`vulcan profile reply` prints it for an
   * agent the session-start hook does not reach); empty with `VULCAN_OWNER_REPLY=off`, whose reader is an agent.
   */
  static ownerPart(opts: {
    root: string;
    loaded: Awaited<ReturnType<typeof ConfigLoader.load>>;
    env?: Record<string, string | undefined>;
  }): string {
    if (ReplySwitch.isOwnerOff({ env: opts.env ?? process.env })) {
      return '';
    }

    const profile = OwnerProfile.read({ root: opts.root });
    const view = OwnerView.resolve({
      owner: opts.loaded.ok ? opts.loaded.config.owner : OwnerConfigSchema.parse(undefined),
      profile: profile.ok ? profile.profile : undefined,
    });
    const shape = OwnerCard.renderShape({ view });
    const profileCard = OwnerCard.renderProfile({ view });

    return [shape, profileCard]
      .filter((part) => {
        return part.length > 0;
      })
      .map((part) => {
        return part.join('\n');
      })
      .join('\n\n');
  }

  static async build(opts: {
    projectRoot: string;
    /** The environment of the session; `VULCAN_OWNER_REPLY=off` leaves out the owner's shape and profile cards. */
    env?: Record<string, string | undefined>;
  }): Promise<string> {
    const loaded = await ConfigLoader.load({ root: opts.projectRoot });
    const configNote = ConfigLoader.unreadableNote({ loaded });
    const isManifestMissing =
      loaded.ok && !existsSync(join(opts.projectRoot, ManifestConstants.FILE));
    const lines = [
      '# VULCAN session',
      '',
      `The rules are in AGENTS.md ("Rules that must not be skipped"); the full text is \`node_modules/@venizia/vulcan/base/rules/\` (one file per rule) and \`${RuleLayout.documentOf({ root: opts.projectRoot })}\`. Before you write or change code, look the rules up: \`bun node_modules/.bin/vulcan rules search "<2-5 words>" --get 3\` (one call finds and reads; \`rules get <id>\` reads a rule you know).`,
      ...(configNote === undefined
        ? []
        : ['', '## Config problem', '', `This session: ${configNote}.`]),
      ...(isManifestMissing
        ? [
            '',
            '## Setup missing',
            '',
            `The local manifest is missing, so every call that would need a confirmation is denied until you run \`${ProjectLayout.VULCAN_COMMAND} project sync\` (that command passes).`,
          ]
        : []),
      '',
      "Use the project tmp folder (`$TMPDIR`) for scratch files, not the tool's offered scratchpad in /tmp; guard-outside refuses that.",
    ];

    const owner = SessionDigest.ownerPart({ root: opts.projectRoot, loaded, env: opts.env });

    if (owner !== '') {
      lines.push('', owner);
    }

    return `${lines.join('\n')}\n`;
  }
}
