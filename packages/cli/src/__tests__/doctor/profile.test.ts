import { afterAll, describe, expect, test } from 'bun:test';
import { DoctorRunner } from '../../doctor/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { SpawnUtility } from '@venizia/dev-configs/testing';

afterAll(removeProjects);

const CONFIG =
  "export default { project: { name: 'acme' }, agent: { rules: { 'V-W02-001': 'read-only' } } };\n";

const profileWarnings = async (opts: { root: string }) => {
  const warnings = await DoctorRunner.runWarnings({ root: opts.root });

  return warnings.filter((entry) => {
    return entry.check === 'profile';
  });
};

describe('doctor and the personal profile', () => {
  test('no profile, or a good one, is quiet', async () => {
    const none = createProject({ files: { '.configs/vulcan.config.mts': CONFIG } });
    const good = createProject({
      files: {
        '.configs/vulcan.config.mts': CONFIG,
        '.gitignore': '.agents/local/\n',
        '.agents/local/profile.json': JSON.stringify({ schemaVersion: 1 }),
      },
    });

    const result = await profileWarnings({ root: none });
    expect(result).toEqual([]);
    const result2 = await profileWarnings({ root: good });
    expect(result2).toEqual([]);
  });

  test('a profile git would pick up is flagged with the fix', async () => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': CONFIG,
        '.gitignore': 'node_modules/\n',
        '.agents/local/profile.json': JSON.stringify({ schemaVersion: 1 }),
      },
    });
    const [warning] = await profileWarnings({ root });

    expect(warning?.message).toContain('does not ignore this personal file');
  });

  test('a profile that cannot be read is named with the way out', async () => {
    const root = createProject({
      files: { '.configs/vulcan.config.mts': CONFIG, '.agents/local/profile.json': '{ nope' },
    });
    const [warning] = await profileWarnings({ root });

    expect(warning?.file).toBe('.agents/local/profile.json');
    expect(warning?.message).toContain('is not valid JSON');
  });

  test('a profile git tracks is flagged with the command that untracks it', async () => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': CONFIG,
        '.gitignore': '.agents/local/\n',
        '.agents/local/profile.json': JSON.stringify({ schemaVersion: 1 }),
      },
    });

    for (const args of [
      ['init', '-q'],
      ['add', '-f', '.agents/local/profile.json'],
    ]) {
      expect(SpawnUtility.spawnSyncBounded({ cmd: ['git', ...args], cwd: root }).exitCode).toBe(0);
    }

    const result = await profileWarnings({ root });
    const messages = result.map((warning) => {
      return warning.message;
    });

    expect(
      messages.some((message) => {
        return message.includes('git rm --cached .agents/local/profile.json');
      }),
    ).toBe(true);
  });
});
