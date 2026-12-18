import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildRepositoryServer } from '../helpers/server.helper.ts';
import { SkillCatalog } from '#src/skills/index';
import { makeTempDirectory, TEMP_DIRECTORIES } from '../sources/source-repo.helper.ts';

afterAll(() => {
  for (const directory of TEMP_DIRECTORIES) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const skill = (opts: { name: string; description: string }): string => {
  return `---\nname: ${opts.name}\ndescription: ${opts.description}\n---\n\n# ${opts.name}\n`;
};

const write = (opts: { root: string; path: string; text: string }): void => {
  mkdirSync(join(opts.root, opts.path, '..'), { recursive: true });
  writeFileSync(join(opts.root, opts.path), opts.text);
};

const shipped = (opts: { root: string; name: string; description: string }): void => {
  return write({
    root: opts.root,
    path: `node_modules/@venizia/vulcan/base/skills/${opts.name}/SKILL.md`,
    text: skill(opts),
  });
};

const own = (opts: { root: string; name: string; description: string }): void => {
  return write({
    root: opts.root,
    path: `.agents/skills/${opts.name}/SKILL.md`,
    text: skill(opts),
  });
};

describe('SkillCatalog.triggerOf', () => {
  test('is the "Use when" sentence of the description, without its period', () => {
    expect(
      SkillCatalog.triggerOf({
        description:
          'Builds a feature. Use when the user asks to build, add or implement something, or which workflow you follow. Load it first.',
      }),
    ).toEqual({
      text: 'the user asks to build, add or implement something, or which workflow you follow',
      hasUseWhen: true,
    });
  });

  test('a description with no "Use when" falls back to its first sentence and says so', () => {
    expect(SkillCatalog.triggerOf({ description: 'Writes the docs. It is careful.' })).toEqual({
      text: 'Writes the docs',
      hasUseWhen: false,
    });
  });

  test('a "Use when" at the end with no period still ends cleanly', () => {
    expect(
      SkillCatalog.triggerOf({ description: 'Does a thing. Use when the user says go' }).text,
    ).toBe('the user says go');
  });
});

describe('SkillCatalog.catalogOf', () => {
  test('lists the shipped skills of the installed vulcan and the project own, sorted by name', () => {
    const root = makeTempDirectory({ prefix: 'atlas-skills-' });

    shipped({ root, name: 'vulz-docs', description: 'Docs. Use when the user asks for docs.' });
    shipped({ root, name: 'vulz-build', description: 'Builds. Use when the user builds.' });
    own({ root, name: 'acme-release', description: 'Ships. Use when the user ships.' });

    expect(
      SkillCatalog.catalogOf({ root }).map((entry) => {
        return [entry.name, entry.source];
      }),
    ).toEqual([
      ['acme-release', 'project'],
      ['vulz-build', 'shipped'],
      ['vulz-docs', 'shipped'],
    ]);
  });

  test('a project skill that shadows a shipped name is left out, as sync leaves it out', () => {
    const root = makeTempDirectory({ prefix: 'atlas-skills-' });

    shipped({ root, name: 'vulz-docs', description: 'Docs. Use when the user asks for docs.' });
    own({ root, name: 'vulz-docs', description: 'Mine. Use when the user says mine.' });

    expect(SkillCatalog.catalogOf({ root })).toHaveLength(1);
    expect(SkillCatalog.catalogOf({ root })[0]?.source).toBe('shipped');
  });

  test('an add, a rename and a delete show on the next call, with no hand edit', () => {
    const root = makeTempDirectory({ prefix: 'atlas-skills-' });

    own({ root, name: 'acme-a', description: 'A. Use when the user wants a.' });
    expect(
      SkillCatalog.catalogOf({ root }).map((entry) => {
        return entry.name;
      }),
    ).toEqual(['acme-a']);

    own({ root, name: 'acme-b', description: 'B. Use when the user wants b.' });
    expect(
      SkillCatalog.catalogOf({ root }).map((entry) => {
        return entry.name;
      }),
    ).toEqual(['acme-a', 'acme-b']);

    renameSync(join(root, '.agents/skills/acme-a'), join(root, '.agents/skills/acme-c'));
    expect(
      SkillCatalog.catalogOf({ root }).map((entry) => {
        return entry.name;
      }),
    ).toEqual(['acme-b', 'acme-c']);

    rmSync(join(root, '.agents/skills/acme-b'), { recursive: true });
    expect(
      SkillCatalog.catalogOf({ root }).map((entry) => {
        return entry.name;
      }),
    ).toEqual(['acme-c']);
  });

  test('a folder with no SKILL.md is not a skill, and no vulcan installed is no shipped skill', () => {
    const root = makeTempDirectory({ prefix: 'atlas-skills-' });

    mkdirSync(join(root, '.agents/skills/empty'), { recursive: true });

    expect(SkillCatalog.catalogOf({ root })).toEqual([]);
  });

  test('a SKILL.md whose frontmatter does not parse is listed with an empty description, never a crash', () => {
    const root = makeTempDirectory({ prefix: 'atlas-skills-' });

    write({
      root,
      path: '.agents/skills/acme-broken/SKILL.md',
      text: '---\nname: acme-broken\ndescription: Broken: yes: really\n---\n',
    });

    expect(SkillCatalog.catalogOf({ root })).toEqual([
      { name: 'acme-broken', source: 'project', description: '' },
    ]);
  });
});

describe('a server lists the skills the project has, read when a client connects', () => {
  const project = (): string => {
    const root = makeTempDirectory({ prefix: 'atlas-skills-server-' });

    write({
      root,
      path: '.agents/vulcan.manifest.json',
      text: JSON.stringify({
        schemaVersion: 1,
        name: 'acme',
        packages: [],
        knowledge: { bundle: '.agents/knowledge' },
        release: { tagPattern: '<dir>-v<version>', ignoreTags: [] },
      }),
    });
    write({
      root,
      path: '.agents/knowledge/index.md',
      text: '---\ntype: Concept\ntitle: Acme\ndescription: Acme.\n---\n\nAcme.\n',
    });

    return root;
  };

  const initialize = async (opts: { transport: ReturnType<typeof buildRepositoryServer> }) => {
    const line = await opts.transport.handleLine({
      line: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });

    return JSON.parse(line ?? 'null').result.instructions as string;
  };

  test('shipped and project-owned, one line each', async () => {
    const root = project();

    shipped({ root, name: 'vulz-build', description: 'Builds. Use when the user builds.' });
    own({ root, name: 'acme-release', description: 'Ships. Use when the user ships.' });

    const text = await initialize({ transport: buildRepositoryServer({ root, version: '0.0.0' }) });

    expect(text).toContain('- `acme-release`: the user ships');
    expect(text).toContain('- `vulz-build`: the user builds');
  });

  test('a skill added after the start is in the next initialize: nothing is edited by hand', async () => {
    const root = project();
    const transport = buildRepositoryServer({ root, version: '0.0.0' });

    const result = await initialize({ transport });
    expect(result).not.toContain('acme-new');

    own({ root, name: 'acme-new', description: 'New. Use when the user wants new.' });

    const result2 = await initialize({ transport });
    expect(result2).toContain('- `acme-new`: the user wants new');

    rmSync(join(root, '.agents/skills/acme-new'), { recursive: true });

    const result3 = await initialize({ transport });
    expect(result3).not.toContain('acme-new');
  });
});
