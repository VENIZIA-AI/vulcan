import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GuardWrapper } from '../../agents/guard-wrapper.ts';
import { HooksFolder } from '../../agents/hooks-folder.ts';
import { LegacyGuards } from '../../sync/legacy-guards.ts';
import { HooksGuardStates } from '../../agents/common/constants.ts';
import oldGuards from '../fixtures/claude-guards-0.5.0-18.json';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const FOLDER = '.agents/guard';

const INSTALLED = `${FOLDER}/node_modules/@venizia/vulcan`;

const SETTINGS = '.claude/settings.json';

interface IEntry {
  matcher?: string;
  hooks: { command: string }[];
}

interface ISettings {
  hooks: { PreToolUse: IEntry[] };
}

/** A project that pins its guards in `.agents/guard`; `pin` says what the pinned package holds (none: not installed). */
const project = (opts: { pin: 'new' | 'old' | 'none'; settings?: string }): string => {
  const files: Record<string, string> = {
    '.configs/vulcan.config.mts': `export default { agent: { hooksFolder: '${FOLDER}' } };\n`,
    'AGENTS.md': '# x\n',
  };

  if (opts.pin !== 'none') {
    files[`${INSTALLED}/package.json`] = '{"name":"@venizia/vulcan","version":"0.0.1"}';
  }

  if (opts.pin === 'new') {
    files[`${INSTALLED}/base/hooks/guard.ts`] = '';
  }

  if (opts.settings !== undefined) {
    files[SETTINGS] = opts.settings;
  }

  return createProject({ files });
};

const sync = (opts: { root: string }): { code: number; stderr: string } => {
  const result = runCli({ args: ['project', 'sync'], cwd: opts.root });

  return { code: result.code, stderr: result.stderr };
};

const settingsOf = (opts: { root: string }): ISettings => {
  return JSON.parse(readFileSync(join(opts.root, SETTINGS), 'utf8'));
};

const guardsOf = (opts: { root: string }): IEntry[] => {
  return settingsOf(opts).hooks.PreToolUse.filter((entry) => {
    return entry.hooks.some((hook) => {
      return hook.command.includes('base/hooks/guard');
    });
  });
};

/** The settings of the release before this step, as sync of that release left them, with a hook of the user beside the guards. */
const OLD_SETTINGS = JSON.stringify({
  hooks: {
    PreToolUse: [
      ...oldGuards,
      { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] },
    ],
  },
});

const OLD_ENTRIES = (opts: { hooksFolder: string | undefined }): IEntry[] => {
  return JSON.parse(
    HooksFolder.rewrite({ text: JSON.stringify(oldGuards), hooksFolder: opts.hooksFolder }),
  );
};

const MANAGED = '.claude/vulcan-managed.json';

/** What the release before this step left as its managed file: its guard entries. */
const OLD_MANAGED = JSON.stringify({ hooks: { PreToolUse: oldGuards } });

describe('the pin of the guards: the wiring depends on the pin alone', () => {
  test('the old wiring is the one release 0.5.0-18 wrote', () => {
    expect(LegacyGuards.wiring({ hooksFolder: undefined }).hooks).toEqual({
      PreToolUse: oldGuards,
    });
  });

  test('1. the pinned package has guard.ts: one guard entry, a hook of the user stays, a second sync changes nothing', () => {
    const root = project({
      pin: 'new',
      settings: JSON.stringify({
        hooks: {
          PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }],
        },
      }),
    });

    expect(sync({ root }).code).toBe(0);

    const first = readFileSync(join(root, SETTINGS), 'utf8');

    expect(guardsOf({ root })).toHaveLength(1);
    expect(guardsOf({ root })[0]?.matcher).toBe('Bash|Write|Edit|MultiEdit|NotebookEdit');
    expect(guardsOf({ root })[0]?.hooks[0]?.command).toBe(
      GuardWrapper.command({ hooksFolder: FOLDER }),
    );
    expect(first).toContain('echo mine');
    expect(sync({ root }).code).toBe(0);
    expect(readFileSync(join(root, SETTINGS), 'utf8')).toBe(first);
  });

  test('1b. the three old entries of the earlier release become one, and a later sync adds none beside them', () => {
    const root = project({ pin: 'new', settings: OLD_SETTINGS });

    expect(sync({ root }).code).toBe(0);
    expect(JSON.stringify(settingsOf({ root }))).not.toContain('guard-outside');
    expect(guardsOf({ root })).toHaveLength(1);
    expect(readFileSync(join(root, SETTINGS), 'utf8')).toContain('echo mine');
    expect(sync({ root }).code).toBe(0);
    expect(guardsOf({ root })).toHaveLength(1);
  });

  test('1c. the old entries are taken back even when the file of what sync managed is gone', () => {
    const root = project({ pin: 'new', settings: OLD_SETTINGS });

    expect(existsSync(join(root, MANAGED))).toBe(false);
    expect(sync({ root }).code).toBe(0);
    expect(guardsOf({ root })).toHaveLength(1);
  });

  test('6. the pin has no guard.ts: the three old entries stay, with the managed file the old release left, a warning, exit 0, a second sync changes nothing', () => {
    const root = project({ pin: 'old', settings: OLD_SETTINGS });

    writeFileSync(join(root, MANAGED), OLD_MANAGED);

    const first = sync({ root });
    const after = readFileSync(join(root, SETTINGS), 'utf8');

    expect(first.code).toBe(0);
    expect(first.stderr).toContain(
      `guards: ${FOLDER} is pinned to an older release with no base/hooks/guard.ts; the three guard entries of that release are used`,
    );
    expect(
      guardsOf({ root }).map((entry) => {
        return entry.hooks[0]?.command;
      }),
    ).toEqual(
      OLD_ENTRIES({ hooksFolder: FOLDER }).map((entry) => {
        return entry.hooks[0]?.command;
      }),
    );
    expect(after).toContain('echo mine');
    expect(after).not.toContain('base/hooks/guard.ts');

    sync({ root });

    expect(readFileSync(join(root, SETTINGS), 'utf8')).toBe(after);
  });

  test('7. the pin moves and sync runs: the old entries are replaced by one, not added to', () => {
    const root = project({ pin: 'old', settings: OLD_SETTINGS });

    sync({ root });
    mkdirSync(join(root, INSTALLED, 'base', 'hooks'), { recursive: true });
    writeFileSync(join(root, INSTALLED, 'base', 'hooks', 'guard.ts'), '');

    expect(sync({ root }).code).toBe(0);
    expect(guardsOf({ root })).toHaveLength(1);
    expect(JSON.stringify(settingsOf({ root }))).not.toContain('guard-outside');
    expect(readFileSync(join(root, SETTINGS), 'utf8')).toContain('echo mine');
  });

  test('8. a fresh clone with the old pin gets the three old entries, pointing into the pin', () => {
    const root = project({ pin: 'old' });

    expect(sync({ root }).code).toBe(0);
    expect(guardsOf({ root })).toHaveLength(3);

    const guardEntries = guardsOf({ root });

    for (const entry of guardEntries) {
      expect(entry.hooks[0]?.command).toContain(`${INSTALLED}/base/hooks/guard-`);
    }

    expect(JSON.stringify(settingsOf({ root }))).not.toContain('base/hooks/guard.ts');
  });

  test('3. the pin is not installed: the three old entries are written, and an install of the new pin moves them to one', () => {
    const root = project({ pin: 'none' });
    const first = sync({ root });

    expect(first.code).toBe(0);
    expect(first.stderr).toContain(`guards: ${FOLDER} is not installed`);
    expect(guardsOf({ root })).toHaveLength(3);

    mkdirSync(join(root, INSTALLED, 'base', 'hooks'), { recursive: true });
    writeFileSync(join(root, INSTALLED, 'package.json'), '{}');
    writeFileSync(join(root, INSTALLED, 'base', 'hooks', 'guard.ts'), '');

    expect(sync({ root }).code).toBe(0);
    expect(guardsOf({ root })).toHaveLength(1);
    expect(JSON.stringify(settingsOf({ root }))).not.toContain('guard-outside');
  });

  test('9. with no hooks folder the one new entry is written, whatever node_modules holds', () => {
    const root = createProject({
      files: { 'AGENTS.md': '# x\n', '.configs/vulcan.config.mts': 'export default {};\n' },
    });

    expect(sync({ root }).code).toBe(0);
    expect(guardsOf({ root })).toHaveLength(1);
    expect(sync({ root }).stderr).not.toContain('guards:');
  });

  test('the doctor warns about an old pin, never fails on it, and says what is true of the settings', () => {
    const old = project({ pin: 'old' });

    sync({ root: old });

    const inUse = runCli({ args: ['project', 'doctor'], cwd: old });

    expect(inUse.stdout + inUse.stderr).toContain('warning [guards-pin]');
    expect(inUse.stdout + inUse.stderr).toContain(
      'the guard entries of the earlier release are the ones in use',
    );

    const locked = project({
      pin: 'old',
      settings: JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              matcher: 'Bash',
              hooks: [{ type: 'command', command: GuardWrapper.command({ hooksFolder: FOLDER }) }],
            },
          ],
        },
      }),
    });
    const cannotRun = runCli({ args: ['project', 'doctor'], cwd: locked });

    expect(cannotRun.stdout + cannotRun.stderr).toContain('warning [guards-pin]');
    expect(cannotRun.stdout + cannotRun.stderr).toContain('it cannot run');

    const fine = project({ pin: 'new' });

    sync({ root: fine });

    expect(runCli({ args: ['project', 'doctor'], cwd: fine }).stdout).not.toContain('guards-pin');
  }, 20_000);
});

describe('HooksFolder.hasGuard reads the pinned package', () => {
  const PACKAGE = 'node_modules/@venizia/vulcan';

  test('YES with base/hooks/guard.ts, NO with the package alone, ABSENT with no package', () => {
    const yes = createProject({
      files: { [`${PACKAGE}/package.json`]: '{}', [`${PACKAGE}/base/hooks/guard.ts`]: '' },
    });
    const no = createProject({ files: { [`${PACKAGE}/package.json`]: '{}' } });
    const absent = createProject({ files: {} });

    expect(HooksFolder.hasGuard({ root: yes, hooksFolder: undefined })).toBe(HooksGuardStates.YES);
    expect(HooksFolder.hasGuard({ root: no, hooksFolder: undefined })).toBe(HooksGuardStates.NO);
    expect(HooksFolder.hasGuard({ root: absent, hooksFolder: undefined })).toBe(
      HooksGuardStates.ABSENT,
    );
  });

  test('with a hooks folder it reads that folder, not the root', () => {
    const root = createProject({
      files: {
        [`${PACKAGE}/package.json`]: '{}',
        [`${PACKAGE}/base/hooks/guard.ts`]: '',
        [`${FOLDER}/${PACKAGE}/package.json`]: '{}',
      },
    });

    expect(HooksFolder.hasGuard({ root, hooksFolder: FOLDER })).toBe(HooksGuardStates.NO);
  });
});

// The old guard entries and the state NO exist only for a pin that predates guard.ts, which no release of 0.6.0 will be pinned to.
describe('the old guard entries leave at 0.6.0', () => {
  test('no legacy recognition remains once the package is at 0.6.0', () => {
    const version = JSON.parse(
      readFileSync(join(import.meta.dir, '..', '..', '..', 'package.json'), 'utf8'),
    ).version;
    const [major = 0, minor = 0] = String(version).split(/[.-]/).map(Number);
    const isAt060 = major > 0 || minor >= 6;
    const legacy = join(import.meta.dir, '..', '..', 'sync', 'legacy-guards.ts');

    expect(
      isAt060 && existsSync(legacy),
      'delete sync/legacy-guards.ts, HooksGuardStates.NO and the guards-pin check',
    ).toBe(false);
  });
});
