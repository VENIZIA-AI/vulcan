import { afterAll, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ContentsList } from '@venizia/vulcan-okf';
import { RulesBlock } from '../../agents/index.ts';
import { BunFormatter } from '../../common/index.ts';
import { DoctorRunner } from '../../doctor/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const MCP = JSON.stringify({
  mcpServers: {
    atlas: { command: 'bun', args: ['x', '--no-install', 'vulcan', 'x', 'atlas', 'mcp'] }, // retired-form: the entry an earlier release wrote, which a sync still recognises
  },
});
const CONFIG = [
  'export default {',
  "  project: { name: 'acme' },",
  "  agent: { rules: { 'V-W02-001': 'read-only' } },",
  "  knowledge: { atlas: { sources: [{ name: 'ignis', repo: 'VENIZIA-AI/ignis', ref: 'develop' }] } },",
  '};',
  '',
].join('\n');
const AGENTS_MD = '# AGENTS.md\n\n## Must read first\n\n| a | b |\n\n## Commands\n\n| c | d |\n';

const project = (opts: { mcp?: boolean; agents?: string } = {}) => {
  return createProject({
    files: {
      '.configs/vulcan.config.mts': CONFIG,
      'AGENTS.md': AGENTS_MD,
      ...(opts.mcp === false ? {} : { '.mcp.json': MCP }),
    },
  });
};

/** Short enough to need no contents list until the two blocks make it long. */
const LONG_AGENTS_MD = [
  '# AGENTS.md',
  '',
  ...Array.from({ length: 20 }, (_, index) => {
    return `## Part ${index}\n\nText of part ${index}.\n`;
  }),
].join('\n');

const sync = (opts: { root: string; agents?: string }) => {
  return runCli({ args: ['project', 'sync', '--agents', opts.agents ?? 'omp'], cwd: opts.root });
};

describe('the Atlas and rules blocks in AGENTS.md', () => {
  test('sync inserts it for every agent, built from the config', () => {
    const root = project();
    const result = sync({ root });
    const text = readFileSync(join(root, 'AGENTS.md'), 'utf8');

    expect(result.stderr).toContain('replaced  AGENTS.md (Atlas, rules and skills blocks)');
    expect(text).toContain('<!-- vulcan:atlas:start');
    expect(text).toContain('acme (this repository), ignis');
    expect(text.indexOf('<!-- vulcan:atlas:end')).toBeLessThan(text.indexOf('## Commands'));
  });

  test.each([
    ['a new project', 0],
    ['a file long enough for a contents list', 30],
  ])('%s: what sync writes, bun fmt and a second sync leave as it is', (_name, parts) => {
    const template = readFileSync(
      join(import.meta.dir, '../../../base/templates/AGENTS.md'),
      'utf8',
    );
    const root = project();

    const own = Array.from({ length: parts }, (_, index) => {
      return `\n## Part ${index}\n\nText.\n`;
    });

    writeFileSync(join(root, 'AGENTS.md'), template.replaceAll('{{name}}', 'acme') + own.join(''));
    sync({ root });

    const text = readFileSync(join(root, 'AGENTS.md'), 'utf8');

    expect(sync({ root }).stderr).toContain('unchanged AGENTS.md');
    expect(BunFormatter.format({ text, file: 'AGENTS.md' })).toBe(text);
  });

  test('the rules block sits before the Atlas block, built from the config, with no path of this machine', () => {
    const root = project();

    sync({ root });

    const text = readFileSync(join(root, 'AGENTS.md'), 'utf8');
    const block = text.slice(
      text.indexOf('<!-- vulcan:rules:start'),
      text.indexOf('<!-- vulcan:rules:end'),
    );

    expect(text.indexOf('vulcan:rules:start')).toBeLessThan(text.indexOf('vulcan:atlas:start'));
    expect(text.indexOf('vulcan:atlas:end')).toBeLessThan(text.indexOf('## Commands'));
    expect(block).toContain('- V-W02-001: this project: `read-only`');
    expect(block).toContain('`.agents/tmp`');
    expect(block).not.toContain(root);
    expect(Buffer.byteLength(block)).toBeLessThanOrEqual(RulesBlock.MAX_BYTES);
  });

  test('a change of the slot choice or of the often-dropped list rewrites the rules block only', () => {
    const root = project();

    sync({ root });
    writeFileSync(
      join(root, '.configs/vulcan.config.mts'),
      CONFIG.replace("'read-only'", "'on-user-word'").replace(
        '  knowledge:',
        "  common: { remove: { 'agent.digest.oftenDropped': ['V-P00-002'] } },\n  knowledge:",
      ),
    );
    sync({ root });

    const text = readFileSync(join(root, 'AGENTS.md'), 'utf8');
    const block = text.slice(
      text.indexOf('<!-- vulcan:rules:start'),
      text.indexOf('<!-- vulcan:rules:end'),
    );

    expect(block).toContain('- V-W02-001: this project: `on-user-word`');
    expect(block).toContain('- V-B00-001:');
    expect(block).not.toContain('- V-P00-002:');
    expect(text).toContain('acme (this repository), ignis');
  });

  test('a project that turns the venizia pack on gets it named, with its rules, in the block; one that does not, neither', () => {
    const off = project();
    const on = project();

    writeFileSync(
      join(on, '.configs/vulcan.config.mts'),
      CONFIG.replace('  agent: { rules:', "  agent: { packs: ['venizia'], rules:"),
    );
    sync({ root: off });
    sync({ root: on });

    const withPack = readFileSync(join(on, 'AGENTS.md'), 'utf8');
    const without = readFileSync(join(off, 'AGENTS.md'), 'utf8');

    expect(withPack).toContain('- Pack `venizia` (`node_modules/@venizia/vulcan/base/rules`)');
    expect(withPack).toContain('V-B02-001, V-B02-002, V-B03-004, V-C00-001, V-C00-002, V-C00-003');
    expect(withPack).toContain('- V-B02-002: Agent scripting uses bun by default.');
    expect(without).not.toContain('Pack `venizia`');
    expect(without).not.toContain('- V-B02-002:');
  });

  test('doctor says the rules block is out of date after the config changes', async () => {
    const root = project();

    sync({ root });
    writeFileSync(
      join(root, '.configs/vulcan.config.mts'),
      CONFIG.replace("'read-only'", "'on-user-word'"),
    );

    const result = await DoctorRunner.runNotes({ root });

    expect(
      result.map((note) => {
        return note.file;
      }),
    ).toContain('AGENTS.md');
  });

  test('the skills block lists every skill sync links with its "Use when" text, a project skill included', () => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': CONFIG,
        'AGENTS.md': AGENTS_MD,
        '.agents/skills/acme-deploy/SKILL.md':
          '---\nname: acme-deploy\ndescription: Deploys. Use when asked to deploy a | b.\n---\n',
      },
    });

    sync({ root });

    const text = readFileSync(join(root, 'AGENTS.md'), 'utf8');
    const block = text.slice(
      text.indexOf('<!-- vulcan:skills:start'),
      text.indexOf('<!-- vulcan:skills:end'),
    );

    expect(block).toContain('| something is broken, throwing, failing, slow');
    expect(block).toContain('| `vulz-fix` ');
    expect(block).toMatch(/\| asked to deploy a \\\| b +\| `acme-deploy` +\|/);
    expect(text.indexOf('vulcan:skills:end')).toBeLessThan(text.indexOf('## Commands'));
  });

  test('a description that names a block marker leaves every block whole, and a second sync changes nothing', () => {
    const markers = [
      '<!-- vulcan:skills:end -->',
      '<!-- vulcan:rules:start',
      '<!-- vulcan:atlas:end -->',
    ].join(' ');
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': CONFIG,
        'AGENTS.md': AGENTS_MD,
        '.agents/skills/acme-blocks/SKILL.md': `---\nname: acme-blocks\ndescription: "Use when asked about ${markers}."\n---\n`,
      },
    });

    sync({ root });

    const first = readFileSync(join(root, 'AGENTS.md'), 'utf8');

    expect(sync({ root }).stderr).toContain('unchanged AGENTS.md');
    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toBe(first);

    for (const marker of [
      'skills:start',
      'skills:end',
      'rules:start',
      'rules:end',
      'atlas:start',
      'atlas:end',
    ]) {
      expect(first.split(`<!-- vulcan:${marker}`)).toHaveLength(2);
    }

    expect(first).toContain('&lt;!-- vulcan:rules:start');
  });

  test('a row is cut at a word within 140 characters', () => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': CONFIG,
        'AGENTS.md': AGENTS_MD,
        '.agents/skills/acme-long/SKILL.md': `---\nname: acme-long\ndescription: Use when ${'asked about words '.repeat(20).trim()}.\n---\n`,
      },
    });

    sync({ root });

    const row = readFileSync(join(root, 'AGENTS.md'), 'utf8')
      .split('\n')
      .find((line) => {
        return line.includes('| `acme-long` ');
      });

    const cell = row?.split('|')[1]?.trim() ?? '';

    expect(cell.length).toBeLessThanOrEqual(140);
    expect(cell.length).toBeGreaterThan(100);
    expect(cell).toMatch(/ (asked|about|words)$/);
  });

  describe('a broken project skill never stops sync or doctor', () => {
    const isRoot = process.getuid?.() === 0;

    const broken = (opts: { files: Record<string, string> }) => {
      return createProject({
        files: { '.configs/vulcan.config.mts': CONFIG, 'AGENTS.md': AGENTS_MD, ...opts.files },
      });
    };

    const expectRuns = async (opts: { root: string }) => {
      const result = sync({ root: opts.root, agents: 'claude' });

      expect(result.code).toBe(0);
      expect(result.stderr).not.toContain('    at ');
      expect(readFileSync(join(opts.root, 'AGENTS.md'), 'utf8')).toContain('| `vulz-fix` ');
      const result2 = await DoctorRunner.runChecks({ root: opts.root });
      expect(Array.isArray(result2)).toBe(true);
      const result3 = await DoctorRunner.runNotes({ root: opts.root });
      expect(Array.isArray(result3)).toBe(true);
    };

    test('a SKILL.md that is a folder', async () => {
      const root = broken({ files: { '.agents/skills/folder/SKILL.md/inner.md': 'x' } });

      await expectRuns({ root });
      expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).not.toContain('`folder`');
    });

    test.skipIf(isRoot)('a SKILL.md that cannot be read', async () => {
      const root = broken({
        files: {
          '.agents/skills/locked/SKILL.md': '---\nname: locked\ndescription: Use when x.\n---\n',
        },
      });
      const file = join(root, '.agents/skills/locked/SKILL.md');

      chmodSync(file, 0o000);

      try {
        await expectRuns({ root });
        expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).not.toContain('`locked`');
      } finally {
        chmodSync(file, 0o644);
      }
    });

    // These two hold for any user, root included, where a mode of 000 does not stop a read.
    test('a SKILL.md whose frontmatter cannot be parsed', async () => {
      const root = broken({
        files: {
          '.agents/skills/garbled/SKILL.md': '---\nname: [garbled\ndescription: : :\n---\n',
        },
      });

      await expectRuns({ root });
      expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).not.toContain('`garbled`');
    });

    test('a SKILL.md that is a link to nothing', async () => {
      const root = broken({ files: {} });

      mkdirSync(join(root, '.agents/skills/dangling'), { recursive: true });
      symlinkSync(join(root, 'missing.md'), join(root, '.agents/skills/dangling/SKILL.md'));

      await expectRuns({ root });
      expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).not.toContain('`dangling`');
    });

    test.skipIf(isRoot)('a skill folder that cannot be listed', async () => {
      const root = broken({
        files: {
          '.agents/skills/closed/SKILL.md': '---\nname: closed\ndescription: Use when x.\n---\n',
        },
      });
      const folder = join(root, '.agents/skills/closed');

      chmodSync(folder, 0o000);

      try {
        await expectRuns({ root });
        expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).not.toContain('`closed`');
      } finally {
        chmodSync(folder, 0o755);
      }
    });

    test('.agents/skills that is a file', async () => {
      const root = broken({ files: {} });

      mkdirSync(join(root, '.agents'), { recursive: true });
      writeFileSync(join(root, '.agents/skills'), 'x');

      await expectRuns({ root });
    });
  });

  test('it is not tied to Claude: an agent list without claude gets it too', () => {
    const root = project();

    sync({ root, agents: 'none' });

    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toContain('vulcan:atlas:start');
  });

  test('it does not wait for a .mcp.json: a machine of an agent that has its own MCP file gets it too', () => {
    const root = project({ mcp: false });
    const result = sync({ root, agents: 'antigravity' });

    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toContain('vulcan:atlas:start');
    expect(result.stderr).toContain('replaced  AGENTS.md (Atlas, rules and skills blocks)');
  });

  test('a second run reports it unchanged', () => {
    const root = project();

    sync({ root });

    expect(sync({ root }).stderr).toContain('unchanged AGENTS.md');
  });

  test('a change in the config rewrites only the block', () => {
    const root = project();

    sync({ root });
    writeFileSync(
      join(root, '.configs/vulcan.config.mts'),
      CONFIG.replace("[{ name: 'ignis', repo: 'VENIZIA-AI/ignis', ref: 'develop' }]", '[]'),
    );

    const result = sync({ root });
    const text = readFileSync(join(root, 'AGENTS.md'), 'utf8');

    expect(result.stderr).toContain('replaced  AGENTS.md (Atlas, rules and skills blocks)');
    expect(text).toContain('acme (this repository).');
    expect(text).not.toContain('ignis');
    expect(text.startsWith('# AGENTS.md\n\n## Must read first')).toBe(true);
  });

  test('--dry-run writes nothing', () => {
    const root = project();

    runCli({ args: ['project', 'sync', '--dry-run', '--agents', 'omp'], cwd: root });

    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toBe(AGENTS_MD);
  });

  test('doctor notes (info, never a failure) a missing block and then a current one', async () => {
    const root = project();
    const before = await DoctorRunner.runNotes({ root });

    expect(
      before.map((note) => {
        return note.file;
      }),
    ).toContain('AGENTS.md');
    expect(
      before.find((note) => {
        return note.file === 'AGENTS.md';
      })?.message,
    ).toBe(
      "the Atlas, rules or skills block of AGENTS.md is missing or out of date - run 'bun node_modules/.bin/vulcan project sync'",
    );

    sync({ root });

    const result = await DoctorRunner.runNotes({ root });
    expect(
      result.map((note) => {
        return note.file;
      }),
    ).not.toContain('AGENTS.md');
    expect(runCli({ args: ['project', 'doctor'], cwd: root }).stderr).not.toContain('rules block');
  });

  test('doctor notes a missing block whether or not a .mcp.json exists', async () => {
    const root = project({ mcp: false });

    const result = await DoctorRunner.runNotes({ root });
    expect(
      result.map((note) => {
        return note.file;
      }),
    ).toContain('AGENTS.md');
  });

  test('the blocks that make AGENTS.md long come with its contents list, so okf check --strict finds it fresh', () => {
    const root = createProject({
      files: { '.configs/vulcan.config.mts': CONFIG, 'AGENTS.md': LONG_AGENTS_MD },
    });

    expect(LONG_AGENTS_MD.split('\n').length).toBeLessThan(100);
    sync({ root });

    const text = readFileSync(join(root, 'AGENTS.md'), 'utf8');

    expect(text.split('\n').length).toBeGreaterThan(100);
    expect(text).toContain('[Part 19](#part-19)');
    expect(ContentsList.withContents({ text })).toBe(text);
    expect(sync({ root }).stderr).not.toContain('replaced  AGENTS.md');
  });

  test('a project that takes AGENTS.md out of okf.contents.files gets no list', () => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': CONFIG.replace(
          '  knowledge: {',
          "  knowledge: { okf: { contents: { files: ['.agents/rules.md'] } },",
        ),
        'AGENTS.md': LONG_AGENTS_MD,
      },
    });

    sync({ root });

    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).not.toContain('(#part-19)');
  });
});
