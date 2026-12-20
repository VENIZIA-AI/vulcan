import { afterAll, describe, expect, test } from 'bun:test';
import { LocalChoice } from '../../agents/index.ts';
import { DoctorChecks, DoctorRunner } from '../../doctor/index.ts';
import { GUARD_MANIFEST_FILE, guardManifest } from '../helpers/guard-manifest.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const found = async (opts: { use: boolean; agents: string[]; manifestUse?: boolean }) => {
  const root = createProject({
    files: {
      '.configs/vulcan.config.mts': `export default { agent: { rules: { 'V-W02-001': 'read-only' } }, guard: { antigravity: { runWorkflow: { use: ${opts.use} } } } };\n`,
      '.agents/local/profile.json': LocalChoice.render({ agents: opts.agents }),
      ...(opts.manifestUse === undefined
        ? {}
        : {
            [GUARD_MANIFEST_FILE]: guardManifest({
              guard: { antigravity: { runWorkflow: { use: opts.manifestUse } } },
            }),
          }),
    },
  });
  const result = await DoctorRunner.runWarnings({ root });

  return result.filter((violation) => {
    return violation.check === DoctorChecks.RUN_WORKFLOW;
  });
};

describe('doctor: run-workflow', () => {
  test('with the switch on and Antigravity in use it warns that run_workflow is unguarded', async () => {
    const result = await found({ use: true, agents: ['claude', 'antigravity'] });

    expect(result).toHaveLength(1);
    expect(result[0]?.message).toContain('run_workflow is unguarded');
    expect(result[0]?.message).toContain('the guard policy included');
  });

  test('with the switch off it says nothing', async () => {
    const result2 = await found({ use: false, agents: ['claude', 'antigravity'] });
    expect(result2).toEqual([]);
  });

  test('without Antigravity it says nothing', async () => {
    const result3 = await found({ use: true, agents: ['claude'] });
    expect(result3).toEqual([]);
  });

  test('a manifest still on after the config was turned off is caught, and told to sync', async () => {
    const result = await found({
      use: false,
      agents: ['claude', 'antigravity'],
      manifestUse: true,
    });

    expect(result).toHaveLength(1);
    expect(result[0]?.message).toContain('in the manifest');
    expect(result[0]?.message).toContain('vulcan project sync');
  });

  test('the config on and the manifest not yet on is told to sync too', async () => {
    const result = await found({
      use: true,
      agents: ['claude', 'antigravity'],
      manifestUse: false,
    });

    expect(result[0]?.message).toContain('not yet in the manifest');
  });
});
