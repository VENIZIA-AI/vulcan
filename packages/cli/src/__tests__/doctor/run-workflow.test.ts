import { afterAll, describe, expect, test } from 'bun:test';
import { LocalChoice } from '../../agents/index.ts';
import { DoctorChecks, DoctorRunner } from '../../doctor/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const found = async (opts: { use: boolean; agents: string[] }) => {
  const root = createProject({
    files: {
      '.configs/vulcan.config.mts': `export default { agent: { rules: { 'V-W-01': 'read-only' } }, guard: { antigravity: { runWorkflow: { use: ${opts.use} } } } };\n`,
      '.agents/local/profile.json': LocalChoice.render({ agents: opts.agents }),
    },
  });
  const result = await DoctorRunner.runWarnings({ root });

  return result.filter((violation) => violation.check === DoctorChecks.RUN_WORKFLOW);
};

describe('doctor: run-workflow', () => {
  test('with the switch on and Antigravity in use it warns that run_workflow is unguarded', async () => {
    const result = await found({ use: true, agents: ['claude', 'antigravity'] });

    expect(result).toHaveLength(1);
    expect(result[0]?.message).toContain('run_workflow is unguarded');
    expect(result[0]?.message).toContain('the guard policy included');
  });

  test('with the switch off, or without Antigravity, it says nothing', async () => {
    const result2 = await found({ use: false, agents: ['claude', 'antigravity'] });
    expect(result2).toEqual([]);
    const result3 = await found({ use: true, agents: ['claude'] });
    expect(result3).toEqual([]);
  });
});
