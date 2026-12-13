import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { ParityReplay } from '../replay.ts';
import { ParityAgents, ParityRows, ParityStatuses, ParityTable } from '../rows.ts';
import { ParityScratch } from '../scratch.ts';

setDefaultTimeout(120_000);

const REPO = join(import.meta.dir, '..', '..', '..');
const project = ParityScratch.create({ repo: REPO, date: 'test-replay' });

afterAll(() => {
  rmSync(project.folder, { recursive: true, force: true });
});

describe('the replay runs the recorded payloads through the hooks sync installed', () => {
  test('every row of every agent passes, and the rows that cannot run here say not run', async () => {
    const results = await ParityReplay.run({ project });
    const failed = results.filter((one) => one.status === ParityStatuses.FAIL);

    expect(failed.map((one) => `row ${one.row} ${one.agent}: ${one.detail}`)).toEqual([]);

    const cell = (row: number, agent: string): string =>
      ParityTable.cell({ row: ParityRows.LIST[row - 1] ?? ParityRows.LIST[0]!, agent, results });

    // The rows only a model can answer are never green by default; omp has no board line, so row 11 does not apply to it.
    expect(cell(1, ParityAgents.CLAUDE)).toBe('not run');
    expect(cell(11, ParityAgents.OMP)).toBe('-');
    expect(cell(2, ParityAgents.ANTIGRAVITY)).toBe('pass');
    expect(ParityTable.isGreen({ results })).toBe(false);
  });

  test('the package is back in the scratch project after the fail-closed row', () => {
    const link = join(project.root, 'node_modules', '@venizia', 'vulcan');

    expect(Bun.file(join(link, 'package.json')).size).toBeGreaterThan(0);
  });
});
