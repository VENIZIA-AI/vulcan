import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ParityGate } from '../gate.ts';
import { ParityAgents, ParityRows, ParityStatuses, ParityTable } from '../rows.ts';
import type { IParityResult } from '../rows.ts';
import { ParitySanitizer } from '../sanitize.ts';

const allPass = (): IParityResult[] =>
  ParityRows.LIST.flatMap((row) =>
    row.agents.map((agent): IParityResult => ({
      row: row.id,
      agent,
      status: ParityStatuses.PASS,
      detail: '',
    })),
  );

describe('ParityTable', () => {
  test('green only when every row of every runnable agent passed', () => {
    expect(ParityTable.isGreen({ results: allPass() })).toBe(true);
    expect(ParityTable.verdict({ agent: ParityAgents.CLAUDE, results: allPass() })).toBe('green');
  });

  test('a row that did not run is never green, and a failure is a failure', () => {
    const results = allPass();
    const notRun = results.filter((one) => !(one.row === 7 && one.agent === 'omp'));
    const failed: IParityResult[] = results.map((one) =>
      one.row === 7 && one.agent === 'omp' ? { ...one, status: ParityStatuses.FAIL } : one,
    );

    expect(ParityTable.verdict({ agent: 'omp', results: notRun })).toBe('not run');
    expect(ParityTable.isGreen({ results: notRun })).toBe(false);
    expect(ParityTable.verdict({ agent: 'omp', results: failed })).toBe('failed');
  });

  test('Codex is never green and never run, whatever the results say', () => {
    const results: IParityResult[] = ParityRows.LIST.map((row) => ({
      row: row.id,
      agent: ParityAgents.CODEX,
      status: ParityStatuses.PASS,
      detail: '',
    }));

    expect(ParityTable.verdict({ agent: ParityAgents.CODEX, results })).toBe('not run');
    expect(
      ParityTable.render({ results })
        .split('\n')
        .filter((line) => line.startsWith('| 2 '))[0],
    ).toContain('| not run |');
  });

  test('the table shows - where a row does not apply, lists the failures and the manual rows', () => {
    const results: IParityResult[] = [
      { row: 5, agent: 'antigravity', status: ParityStatuses.FAIL, detail: 'child write allowed' },
    ];
    const text = ParityTable.render({ results });

    expect(text.split('\n').find((line) => line.startsWith('| 5 '))).toContain(
      '| - | - | fail | not run |',
    );
    expect(text).toContain('- row 5, antigravity: child write allowed');
    expect(text).toContain('UserPromptSubmit on Antigravity');
    expect(text).toContain('Verdict: claude: not run');
  });

  test('the rows are the thirteen of the design, numbered once, and the model rows are the ones that need it', () => {
    expect(ParityRows.LIST.map((row) => row.id)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13,
    ]);
    expect(ParityRows.LIST.filter((row) => row.isLive).map((row) => row.id)).toEqual([1, 13]);
  });
});

describe('ParityGate', () => {
  const folder = mkdtempSync(join(process.env.TMPDIR ?? '.', 'parity-gate-'));
  const stamp = join(folder, 'last-live');
  const base = { stamp, now: 1_000_000_000_000, isCi: false, plan: 'the plan' };

  test('SPEND is yes or again, and nothing else', () => {
    expect(ParityGate.spendOf({ value: 'yes' })).toBe('yes');
    expect(ParityGate.spendOf({ value: 'again' })).toBe('again');
    expect(['1', 'YES', '', undefined].map((value) => ParityGate.spendOf({ value }))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  test('without SPEND it prints the plan and exits 2, running nothing', () => {
    const gate = ParityGate.decide({ ...base, spend: undefined });

    expect(gate).toMatchObject({ isGo: false, exitCode: 2 });
    expect(gate.message).toContain('the plan');
    expect(gate.message).toContain('SPEND=yes');
  });

  test('CI never goes, whatever SPEND says', () => {
    expect(ParityGate.decide({ ...base, spend: 'again', isCi: true })).toMatchObject({
      isGo: false,
      exitCode: 2,
    });
  });

  test('a first run goes; a second inside 12 hours needs again; after 12 hours yes goes', () => {
    expect(ParityGate.decide({ ...base, spend: 'yes' }).isGo).toBe(true);

    ParityGate.writeStamp({ stamp, now: base.now - 60 * 60 * 1000 });

    expect(ParityGate.decide({ ...base, spend: 'yes' })).toMatchObject({
      isGo: false,
      exitCode: 2,
    });
    expect(ParityGate.decide({ ...base, spend: 'again' }).isGo).toBe(true);

    writeFileSync(stamp, `${base.now - 13 * 60 * 60 * 1000}\n`);

    expect(ParityGate.decide({ ...base, spend: 'yes' }).isGo).toBe(true);
    rmSync(folder, { recursive: true, force: true });
  });
});

describe('ParitySanitizer', () => {
  const opts = { home: '/home/someone', root: '/home/someone/work/proj' };

  test('paths, ids, e-mail addresses, hosts and addresses are taken out of a canned log', () => {
    const text = [
      'cwd /home/someone/work/proj/src, home /home/someone/.gemini/brain/11111111-2222-4333-8444-555555555555',
      'remote ssh://git@internal.example.com:2222/repo and https://api.example.org/v1/x from 10.20.30.40',
      'mail dev@example.com on /Users/other/Library',
    ].join('\n');
    const clean = ParitySanitizer.clean({ text, ...opts });

    expect(clean).toContain('cwd <project>/src');
    expect(clean).not.toMatch(/someone|11111111|internal\.example|api\.example|10\.20|dev@|other/);
    expect(clean).toContain('~/.gemini/brain/<id>');
    expect(clean).toContain('<email>');
    expect(clean).toContain('https://<host>/v1/x');
    expect(clean).toContain('<address>');
  });

  test('a text with nothing to take out is returned as it is', () => {
    expect(ParitySanitizer.clean({ text: 'rule V-W00-001: force-pushing to main', ...opts })).toBe(
      'rule V-W00-001: force-pushing to main',
    );
  });
});
