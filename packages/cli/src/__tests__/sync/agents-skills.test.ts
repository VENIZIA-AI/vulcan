import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, lstatSync, mkdirSync, readlinkSync, rmSync } from 'node:fs';
import { AgentTable } from '../../agents/index.ts';
import { join } from 'node:path';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const PROJECT = {
  '.configs/vulcan.config.mts':
    "export default { agent: { rules: { 'V-W02-001': 'read-only' } } };\n",
  'AGENTS.md': '# x\n',
};

const SHIPPED = ['vulz-build', 'vulz-docs', 'vulz-fix', 'vulz-research'];

const sync = (opts: { root: string; agents: string }) => {
  return runCli({ args: ['project', 'sync', '--agents', opts.agents], cwd: opts.root });
};

const isLink = (opts: { path: string }): boolean => {
  return existsSync(opts.path) && lstatSync(opts.path).isSymbolicLink();
};

describe('vulz-rules for every agent of the table (A8)', () => {
  test.each(
    AgentTable.read().map((entry) => {
      return [entry.id, entry.skills.dir];
    }),
  )('%s gets it in %s, and doctor reports it once the link is gone', (id, directory) => {
    const root = createProject({ files: PROJECT });

    expect(sync({ root, agents: id }).code).toBe(0);
    expect(existsSync(join(root, directory, 'vulz-rules', 'SKILL.md'))).toBe(true);

    rmSync(join(root, directory, 'vulz-rules'));

    const doctor = runCli({ args: ['project', 'doctor'], cwd: root });

    expect(doctor.stdout + doctor.stderr).toContain(`${directory}/vulz-rules`);
  });
});

describe('shipped skills for the agents that read .agents/skills', () => {
  test('omp gets the four shipped skills as links in .agents/skills, and no Claude folder', () => {
    const root = createProject({ files: PROJECT });
    const result = sync({ root, agents: 'omp' });

    expect(result.code).toBe(0);

    for (const name of SHIPPED) {
      const link = join(root, '.agents/skills', name);

      expect(isLink({ path: link })).toBe(true);
      expect(existsSync(join(link, 'SKILL.md'))).toBe(true);
      expect(result.stderr).toContain(`created   .agents/skills/${name}`);
    }

    expect(existsSync(join(root, '.claude'))).toBe(false);
  });

  test('the link points at the same stable path the Claude links use', () => {
    const root = createProject({ files: PROJECT });

    sync({ root, agents: 'claude,omp' });

    for (const name of SHIPPED) {
      expect(readlinkSync(join(root, '.agents/skills', name))).toBe(
        readlinkSync(join(root, '.claude/skills', name)),
      );
    }
  });

  test('claude alone leaves .agents/skills without links', () => {
    const root = createProject({ files: PROJECT });

    sync({ root, agents: 'claude' });

    expect(existsSync(join(root, '.agents/skills'))).toBe(false);
  });

  test('every agent that reads the folder shares one set of links', () => {
    const root = createProject({ files: PROJECT });
    const result = sync({ root, agents: 'omp,codex,cursor,antigravity,pi' });

    expect(result.stderr.match(/\.agents\/skills\/vulz-docs/g)).toHaveLength(1);
  });

  test('a project skill of the same name wins: its real folder is left and reported', () => {
    const root = createProject({
      files: { ...PROJECT, '.agents/skills/vulz-docs/SKILL.md': 'mine' },
    });
    const result = sync({ root, agents: 'omp' });

    expect(result.stderr).toContain(
      'skipped   .agents/skills/vulz-docs (a real directory - left untouched)',
    );
    expect(isLink({ path: join(root, '.agents/skills/vulz-docs') })).toBe(false);
    expect(isLink({ path: join(root, '.agents/skills/vulz-fix') })).toBe(true);
  });

  test('project skills that are not shipped names stay as they are', () => {
    const root = createProject({
      files: { ...PROJECT, '.agents/skills/my-skill/SKILL.md': 'mine' },
    });

    sync({ root, agents: 'omp' });

    expect(isLink({ path: join(root, '.agents/skills/my-skill') })).toBe(false);
    expect(existsSync(join(root, '.agents/skills/my-skill/SKILL.md'))).toBe(true);
  });

  test('a second run reports every link unchanged', () => {
    const root = createProject({ files: PROJECT });

    sync({ root, agents: 'omp' });

    const again = sync({ root, agents: 'omp' });

    for (const name of SHIPPED) {
      expect(again.stderr).toContain(`unchanged .agents/skills/${name}`);
    }
  });

  test('the link of a skill this version renamed (docs-update, now vulz-docs) is taken back', () => {
    const root = createProject({ files: PROJECT });

    sync({ root, agents: 'omp' });

    const dead = join(root, '.agents/skills', 'docs-update');
    const stable = readlinkSync(join(root, '.agents/skills', 'vulz-docs')).replace(
      /vulz-docs$/,
      'docs-update',
    );

    mkdirSync(join(root, '.agents/skills'), { recursive: true });
    Bun.spawnSync(['ln', '-s', stable, dead]);

    const again = sync({ root, agents: 'omp' });

    expect(again.stderr).toContain(
      'removed   .agents/skills/docs-update (a shipped skill this version no longer has)',
    );
    expect(existsSync(dead)).toBe(false);
  });

  test('a symlinked .agents/skills is left alone', () => {
    const root = createProject({ files: PROJECT });
    const elsewhere = createProject({ files: {} });

    mkdirSync(join(root, '.agents'), { recursive: true });
    Bun.spawnSync(['ln', '-s', elsewhere, join(root, '.agents/skills')]);

    const result = sync({ root, agents: 'omp' });

    expect(result.stderr).toContain('skipped   .agents/skills (a symlink - left untouched)');
    expect(existsSync(join(elsewhere, 'vulz-docs'))).toBe(false);
  });

  test('--dry-run writes none of it', () => {
    const root = createProject({ files: PROJECT });
    const result = runCli({ args: ['project', 'sync', '--dry-run', '--agents', 'omp'], cwd: root });

    expect(result.stderr).toContain('would create  .agents/skills/vulz-docs');
    expect(existsSync(join(root, '.agents/skills'))).toBe(false);
  });
});
