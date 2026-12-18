import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { RulesBlock } from '../../agents/index.ts';
import { SessionDigest, SubagentCard } from '../../hooks/index.ts';
import { RuleStore } from '../../rules/index.ts';
import { isolateOwnerReplySwitch } from '../helpers/owner-reply-env.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { SpawnUtility } from '@venizia/dev-configs/testing';

afterAll(removeProjects);
isolateOwnerReplySwitch();

const SUBAGENT_CARD = SubagentCard.buildStartOutput({ root: '/nowhere' }).hookSpecificOutput
  .additionalContext;
const SUBAGENT_CARD_MAX_CHARACTERS = 1600;

const HOOK = join(import.meta.dir, '..', '..', '..', 'base', 'hooks', 'session-start.ts');

describe('SessionDigest.build', () => {
  const CONFIG = "export default { agent: { rules: { 'V-W02-001': 'on-user-word' } } };\n";

  test('prints what only the session knows and points to the rules, which are in AGENTS.md', async () => {
    const digest = await SessionDigest.build({
      projectRoot: createProject({ files: { '.configs/vulcan.config.mts': CONFIG } }),
    });

    expect(digest).toContain('# VULCAN session');
    expect(digest).toContain('"Rules that must not be skipped"');
    expect(digest).toContain('node_modules/@venizia/vulcan/base/rules/');
  });

  test('a project with no local manifest says so once, with the command; with the manifest there is no such section', async () => {
    const missing = createProject({ files: { '.configs/vulcan.config.mts': CONFIG } });
    const present = createProject({
      files: { '.configs/vulcan.config.mts': CONFIG, '.agents/local/vulcan.manifest.json': '{}' },
    });

    const result = await SessionDigest.build({ projectRoot: missing });
    expect(result).toContain('## Setup missing');
    const result2 = await SessionDigest.build({ projectRoot: missing });
    expect(result2).toContain('bun node_modules/.bin/vulcan project sync');
    const result3 = await SessionDigest.build({ projectRoot: present });
    expect(result3).not.toContain('Setup missing');
  });

  test('tells the agent to keep scratch in $TMPDIR, not in the scratchpad the tool offers, and has no launch warning', async () => {
    const digest = await SessionDigest.build({
      projectRoot: createProject({ files: { '.configs/vulcan.config.mts': CONFIG } }),
      env: { CLAUDE_PROJECT_DIR: '/x', CLAUDE_CODE_TMPDIR: '/tmp' },
    });

    expect(digest).toContain("not the tool's offered scratchpad in /tmp");
    expect(digest).toContain('guard-outside refuses that');
    expect(digest).not.toContain('Launch warning');
  });

  test("holds no rule row, no project rule, no minimap and no Atlas block: those are AGENTS.md's", async () => {
    const digest = await SessionDigest.build({
      projectRoot: createProject({
        files: {
          '.configs/vulcan.config.mts': CONFIG,
          '.agents/rules.md':
            '| W-09 | A rule of this project. | SOFT |\n<!-- minimap-shape:start -->\nthe map\n<!-- minimap-shape:end -->\n',
          '.mcp.json': '{"mcpServers":{"atlas":{}}}',
        },
      }),
    });

    expect(digest).not.toContain('| V-W-');
    expect(digest).not.toContain('W-09');
    expect(digest).not.toContain('the map');
    expect(digest).not.toContain('## Atlas');
  });

  test('stays within its 2 KB budget, a profile included', async () => {
    const digest = await SessionDigest.build({
      projectRoot: createProject({
        files: {
          '.configs/vulcan.config.mts': CONFIG,
          '.agents/local/profile.json': JSON.stringify({
            schemaVersion: 1,
            address: { you: 'Sam' },
            tone: 'terse',
          }),
        },
      }),
    });

    expect(Buffer.byteLength(digest)).toBeLessThanOrEqual(SessionDigest.MAX_BYTES);
  });

  test('a project without a config still gets the digest', async () => {
    const digest = await SessionDigest.build({ projectRoot: createProject({ files: {} }) });

    expect(digest).toContain('# VULCAN session');
    expect(digest).toContain('## How to answer the owner');
  });
});

test('the session-start hook prints the digest for CLAUDE_PROJECT_DIR', () => {
  const root = createProject({
    files: {
      '.configs/vulcan.config.mts':
        "export default { agent: { rules: { 'V-W02-001': 'on-user-word' } } };\n",
    },
  });
  const child = SpawnUtility.spawnSyncBounded({
    cmd: [process.execPath, HOOK],
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    stdout: 'pipe',
  });
  const text = child.stdout.toString();

  expect(child.exitCode).toBe(0);
  expect(text).toContain('# VULCAN session');
  expect(Buffer.byteLength(text)).toBeLessThanOrEqual(SessionDigest.MAX_BYTES);
});

describe('the owner cards in the digest', () => {
  const CONFIG = "export default { agent: { rules: { 'V-W02-001': 'on-user-word' } } };\n";

  test('every session gets the English shape card, with no profile card', async () => {
    const root = createProject({ files: { '.configs/vulcan.config.mts': CONFIG } });
    const digest = await SessionDigest.build({ projectRoot: root });

    expect(digest).toContain('## How to answer the owner');
    expect(digest).toContain('`Blocked:`');
    expect(digest).not.toContain('## Working with this person');
  });

  test('a profile adds its card; a project that sets enforce off drops the shape card', async () => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts':
          "export default { agent: { rules: { 'V-W02-001': 'on-user-word' }, owner: { report: { enforce: 'off' } } } };\n",
        '.agents/local/profile.json': JSON.stringify({
          schemaVersion: 1,
          address: { you: 'Sam' },
          tone: 'terse',
        }),
      },
    });
    const digest = await SessionDigest.build({ projectRoot: root });

    expect(digest).toContain('## Working with this person');
    expect(digest).toContain('Address them as "Sam"');
    expect(digest).not.toContain('## How to answer the owner');
  });

  test('VULCAN_OWNER_REPLY=off leaves out the shape card and the profile card, and keeps the pointer', async () => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': CONFIG,
        '.agents/local/profile.json': JSON.stringify({ schemaVersion: 1, address: { you: 'Sam' } }),
      },
    });
    const digest = await SessionDigest.build({
      projectRoot: root,
      env: { VULCAN_OWNER_REPLY: 'off' },
    });

    expect(digest).not.toContain('## How to answer the owner');
    expect(digest).not.toContain('## Working with this person');
    expect(digest).toContain('# VULCAN session');
    const result = await SessionDigest.build({ projectRoot: root, env: {} });
    expect(result).toContain('## How to answer the owner');
  });

  test('the digest and the subagent card name the rules layout the project has', async () => {
    const tree = createProject({ files: { '.agents/rules/write/general/W-09.md': 'x' } });
    const file = createProject({ files: { '.agents/rules.md': 'x' } });

    const cardOf = (root: string): string => {
      return SubagentCard.buildStartOutput({ root }).hookSpecificOutput.additionalContext;
    };

    const treeDigest = await SessionDigest.build({ projectRoot: tree });
    const fileDigest = await SessionDigest.build({ projectRoot: file });

    expect(cardOf(tree)).toContain('this project: `.agents/rules/`');
    expect(cardOf(file)).toContain('this project: `.agents/rules.md`');
    expect(treeDigest).toContain('`.agents/rules/`');
    expect(fileDigest).toContain('`.agents/rules.md`');
    expect(cardOf(tree)).toContain('under `.agents/tmp`');
  });

  test('a subagent gets the small card, with neither the owner shape nor the profile', () => {
    expect(SUBAGENT_CARD).not.toContain('How to answer the owner');
    expect(SUBAGENT_CARD).not.toContain('Working with this person');
  });

  // Paid once per subagent: ten subagents multiply it by ten. Growing it is a decision, not a drift.
  test('the subagent card stays within its size budget, about 400 tokens', () => {
    expect(SUBAGENT_CARD.length).toBeLessThanOrEqual(SUBAGENT_CARD_MAX_CHARACTERS);
  });

  test('the card, the rule and the rules block all say the scratchpad an agent tool offers is a temp folder to avoid', () => {
    const rules = Object.values(RuleStore.read()).join('\n');
    const row =
      rules.split('\n').find((line) => {
        return line.startsWith('| V-B01-001 |');
      }) ?? '';
    const block = RulesBlock.render({
      rows: [],
      slotLines: [],
      ownRules: '.agents/rules.md',
      tmp: '.agents/tmp',
      oftenDropped: [],
    });

    expect(SUBAGENT_CARD).toContain('scratchpad');
    expect(row).toContain('scratchpad');
    expect(block).toContain('scratchpad');
    expect(row).not.toContain('internal files are outside this rule');
  });

  test('every rule the subagent card cites exists in the base rules, and the safety gates are all there', () => {
    const rules = Object.values(RuleStore.read()).join('\n');
    const cited = [...SUBAGENT_CARD.matchAll(/\bV-[A-Z]\d{2}-\d{3}\b/g)].map((match) => {
      return match[0];
    });

    for (const id of cited) {
      expect(rules, id).toContain(`| ${id} |`);
    }

    for (const id of [
      'V-B01-001',
      'V-W02-001',
      'V-P00-003',
      'V-C06-002',
      'V-B00-002',
      'V-P02-001',
    ]) {
      expect(cited, id).toContain(id);
    }
  });

  test('a readable profile with a hostile language never breaks the digest', async () => {
    for (const language of ['constructor', '__proto__', 'toString']) {
      const root = createProject({
        files: {
          '.configs/vulcan.config.mts': CONFIG,
          '.agents/local/profile.json': JSON.stringify({ schemaVersion: 1, language }),
        },
      });
      const digest = await SessionDigest.build({ projectRoot: root });

      expect(digest).toContain('# VULCAN session');
      expect(digest).toContain('## How to answer the owner');
      expect(digest).not.toContain('## Working with this person');
    }
  });

  test('an unreadable profile is ignored by the digest, not fatal', async () => {
    const root = createProject({
      files: { '.configs/vulcan.config.mts': CONFIG, '.agents/local/profile.json': '{ nope' },
    });

    const result = await SessionDigest.build({ projectRoot: root });
    expect(result).toContain('# VULCAN session');
  });
});
