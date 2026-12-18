import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { SpawnUtility } from '@venizia/dev-configs/testing';

afterAll(removeProjects);

const CLI = join(import.meta.dir, '..', '..', 'entry', 'cli.ts');
const FILE = '.agents/local/profile.json';
const CONFIG =
  "export default { project: { name: 'acme' }, agent: { rules: { 'V-W02-001': 'on-user-word' } } };\n";

/** Runs `vulcan profile ...` with `lines` on stdin, as a pipe: the plain questions, not the menus. */
const profile = (opts: {
  root: string;
  args?: string[];
  lines?: string[];
  env?: Record<string, string>;
}) => {
  const child = SpawnUtility.spawnSyncBounded({
    cmd: [process.execPath, CLI, 'profile', ...(opts.args ?? [])],
    cwd: opts.root,
    env: { ...process.env, TERM: 'dumb', LANG: 'en_US.UTF-8', ...opts.env },
    stdin: Buffer.from(`${(opts.lines ?? []).join('\n')}\n`),
    stdout: 'pipe',
    stderr: 'pipe',
  });

  return {
    code: child.exitCode ?? 1,
    stdout: child.stdout.toString(),
    stderr: child.stderr.toString(),
  };
};

const project = (): string => {
  return createProject({
    files: {
      '.configs/vulcan.config.mts': CONFIG,
      '.gitignore': '.agents/local/\n',
      'package.json': '{}',
    },
  });
};

// The ten questions in order: language, you, self, formality, tone, detail, ask first, propose commits, about, code taste.
const ANSWERS = [
  '',
  'Sam',
  'I',
  'informal',
  'friendly',
  'headline',
  'y',
  'n',
  'Short answers.',
  'Early returns.',
];

describe('vulcan profile', () => {
  test('asks the questions as plain lines and writes the profile inside the project', () => {
    const root = project();
    const result = profile({ root, lines: ANSWERS });

    expect(result.code).toBe(0);
    expect(result.stderr).toContain('saved .agents/local/profile.json');

    const saved = JSON.parse(readFileSync(join(root, FILE), 'utf8'));

    expect(saved.language).toBe('en');
    expect(saved.address).toEqual({ you: 'Sam', self: 'I', formality: 'informal' });
    expect(saved.tone).toBe('friendly');
    expect(saved.reportDetail).toBe('headline');
    expect(saved.habits).toEqual({ askBeforeReversible: true, proposeCommits: false });
    expect(saved.about).toBe('Short answers.');
  });

  test('every answer left empty takes the default, and the language default is the machine language', () => {
    const root = project();
    const result = profile({
      root,
      // Ten questions and, for a language that is not English, one more: type the report words or let the agent write them.
      lines: Array.from({ length: 11 }, () => {
        return '';
      }),
      env: { LANG: 'fr_FR.UTF-8' },
    });

    expect(result.code).toBe(0);
    // French is not English: the form offers the report words; an empty answer lets the agent write them.
    expect(JSON.parse(readFileSync(join(root, FILE), 'utf8')).language).toBe('fr');
  }, 30_000);

  test('an invalid answer is asked again, with the reason', () => {
    const root = project();
    const result = profile({ root, lines: ['constructor', 'en', ...ANSWERS.slice(1)] });

    expect(result.code).toBe(0);
    expect(result.stderr).toContain('a language code such as en or pt-BR');
    expect(JSON.parse(readFileSync(join(root, FILE), 'utf8')).language).toBe('en');
  });

  test('the end of the input cancels: nothing is written', () => {
    const root = project();
    const result = profile({ root, lines: ['en', 'Sam'] });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('cancelled, nothing written');
    expect(existsSync(join(root, FILE))).toBe(false);
  });

  test('without a .gitignore that lists .agents/local/ it refuses to save', () => {
    const root = createProject({
      files: { '.configs/vulcan.config.mts': CONFIG, 'package.json': '{}' },
    });
    const result = profile({ root, lines: ANSWERS });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('does not list .agents/local/');
    expect(existsSync(join(root, FILE))).toBe(false);
  });

  test('run again, the earlier answers are the defaults', () => {
    const root = project();

    expect(profile({ root, lines: ANSWERS }).code).toBe(0);
    expect(
      profile({
        root,
        lines: Array.from({ length: 10 }, () => {
          return '';
        }),
      }).code,
    ).toBe(0);

    const saved = JSON.parse(readFileSync(join(root, FILE), 'utf8'));

    expect(saved.address.you).toBe('Sam');
    expect(saved.tone).toBe('friendly');
    expect(saved.about).toBe('Short answers.');
  });

  test('show prints the file, or says there is none; edit is the form again', () => {
    const root = project();

    expect(profile({ root, args: ['show'] }).stderr).toContain('none yet');

    profile({ root, lines: ANSWERS });

    const shown = profile({ root, args: ['show'] });

    expect(shown.code).toBe(0);
    expect(JSON.parse(shown.stdout).address.you).toBe('Sam');
    expect(
      profile({
        root,
        args: ['edit'],
        lines: Array.from({ length: 10 }, () => {
          return '';
        }),
      }).code,
    ).toBe(0);
  });

  // The digest reaches only Claude Code; any other agent reads the same owner part from this command.
  test('reply prints how to answer the owner and the profile card, the part the session digest carries', () => {
    const root = project();

    profile({ root, lines: ANSWERS });

    const shown = profile({ root, args: ['reply'] });

    expect(shown.code).toBe(0);
    expect(shown.stdout).toContain('## How to answer the owner');
    expect(shown.stdout).toContain('## Working with this person');
    expect(shown.stdout).toContain('"Sam"');
    expect(shown.stdout).not.toContain('# VULCAN session');
    expect(profile({ root, args: ['reply'], env: { VULCAN_OWNER_REPLY: 'off' } }).stdout).toBe('');
  });

  test('reply on a config it cannot read says so on stderr and prints the default shape', () => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': 'export default { nope: 1 };\n',
        '.gitignore': '.agents/local/\n',
        'package.json': '{}',
      },
    });
    const shown = profile({ root, args: ['reply'] });

    expect(shown.code).toBe(0);
    expect(shown.stderr).toContain('vulcan profile reply:');
    expect(shown.stdout).toContain('## How to answer the owner');
  });

  test('reset is a dry run until --yes, and removes only the profile', () => {
    const root = project();

    profile({ root, lines: ANSWERS });
    mkdirSync(join(root, '.agents/local/reports'), { recursive: true });
    writeFileSync(join(root, '.agents/local/reports/r.md'), 'keep');

    const dry = profile({ root, args: ['reset'] });

    expect(dry.stderr).toContain('would remove your answers');
    expect(existsSync(join(root, FILE))).toBe(true);
    expect(profile({ root, args: ['reset', '--yes'] }).stderr).toContain('deleted');
    expect(existsSync(join(root, FILE))).toBe(false);
    expect(readFileSync(join(root, '.agents/local/reports/r.md'), 'utf8')).toBe('keep');
    expect(profile({ root, args: ['reset', '--yes'] }).stderr).toContain('nothing to reset');
  });

  test('a broken profile is named, and reset is the way out', () => {
    const root = project();

    mkdirSync(join(root, '.agents/local'), { recursive: true });
    writeFileSync(join(root, FILE), '{ nope');

    const result = profile({ root, lines: ANSWERS });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('is not valid JSON');
    expect(result.stderr).toContain('vulcan profile reset --yes');
  });

  test('a yes/no question that is answered with something else is asked again, not read as no', () => {
    const root = project();
    const result = profile({
      root,
      lines: [
        ...ANSWERS.slice(0, 6),
        'maybe',
        'y',
        'y',
        'n',
        'Short answers.',
        'Early returns.',
      ].slice(0, 11),
    });

    expect(result.code).toBe(0);
    expect(result.stderr).toContain('answer y or n');
    expect(JSON.parse(readFileSync(join(root, FILE), 'utf8')).habits.askBeforeReversible).toBe(
      true,
    );
  });

  test('a single dash clears an optional value that an earlier run set; an empty answer keeps it', () => {
    const root = project();

    profile({ root, lines: ANSWERS });
    profile({ root, lines: ['', '-', '', '', '', '', '', '', '', '-', ''] });

    const saved = JSON.parse(readFileSync(join(root, FILE), 'utf8'));

    expect(saved.address.you).toBeUndefined();
    expect(saved.address.self).toBe('I');
    expect(saved.about).toBe('Short answers.');
    expect(saved.codeTaste).toBeUndefined();
  });

  test('free text over the limit is asked again, not a crash after the last question', () => {
    const root = project();
    const result = profile({
      root,
      lines: [...ANSWERS.slice(0, 8), 'x'.repeat(2001), 'Short answers.', 'Early returns.'],
    });

    expect(result.code).toBe(0);
    expect(result.stderr).toContain('at most 2000 characters');
    expect(JSON.parse(readFileSync(join(root, FILE), 'utf8')).about).toBe('Short answers.');
  });

  test('without the ignore line it refuses before asking anything, so no answer is typed for nothing', () => {
    const root = createProject({
      files: { '.configs/vulcan.config.mts': CONFIG, 'package.json': '{}' },
    });
    const result = profile({ root, lines: ANSWERS });

    expect(result.code).toBe(1);
    expect(result.stdout).not.toContain('?');
    expect(result.stderr).toContain('.gitignore does not list .agents/local/');
  });

  test('reset never follows a symlink out of the project, and a profile that is a folder is left alone', () => {
    const outside = createProject({ files: { 'profile.json': '{"keep":true}' } });
    const viaFolder = project();
    const viaFile = project();
    const asDirectory = project();

    mkdirSync(join(viaFolder, '.agents'), { recursive: true });
    symlinkSync(outside, join(viaFolder, '.agents/local'));
    mkdirSync(join(viaFile, '.agents/local'), { recursive: true });
    symlinkSync(join(outside, 'profile.json'), join(viaFile, FILE));
    mkdirSync(join(asDirectory, FILE), { recursive: true });

    for (const root of [viaFolder, viaFile]) {
      const result = profile({ root, args: ['reset', '--yes'] });

      expect(result.code).toBe(1);
      expect(result.stderr).toContain('symlink');
    }

    expect(readFileSync(join(outside, 'profile.json'), 'utf8')).toBe('{"keep":true}');

    const directory = profile({ root: asDirectory, args: ['reset', '--yes'] });

    expect(directory.code).toBe(1);
    expect(directory.stderr).toContain('is not a file');
    expect(existsSync(join(asDirectory, FILE))).toBe(true);
  });

  test('free text is saved without the spaces around it', () => {
    const root = project();
    const result = profile({
      root,
      lines: [' en ', 'Sam ', '  I', 'informal', 'friendly', 'headline', 'y', 'n', ' Short. ', ''],
    });

    expect(result.code).toBe(0);

    const saved = JSON.parse(readFileSync(join(root, FILE), 'utf8'));

    expect(saved.language).toBe('en');
    expect(saved.address).toEqual({ you: 'Sam', self: 'I', formality: 'informal' });
    expect(saved.about).toBe('Short.');
  });

  test('a saved value with spaces around it is read without them', () => {
    const root = project();

    mkdirSync(join(root, '.agents/local'), { recursive: true });
    writeFileSync(join(root, FILE), '{"schemaVersion":1,"address":{"you":"anh "}}');

    expect(profile({ root, args: ['reply'] }).stdout).toContain('"anh"');
  });

  test('set writes the named values with no questions, and keeps the others', () => {
    const root = project();

    profile({ root, lines: ANSWERS });

    const result = profile({
      root,
      args: ['set', 'language=vi', 'tone=terse', 'address.you= anh ', 'habits.proposeCommits=true'],
    });

    expect(result.code).toBe(0);
    expect(result.stderr).toContain('saved .agents/local/profile.json');

    const saved = JSON.parse(readFileSync(join(root, FILE), 'utf8'));

    expect(saved.language).toBe('vi');
    expect(saved.tone).toBe('terse');
    expect(saved.address).toEqual({ you: 'anh', self: 'I', formality: 'informal' });
    expect(saved.habits).toEqual({ askBeforeReversible: true, proposeCommits: true });
    expect(saved.about).toBe('Short answers.');
  });

  test('set makes the profile when there is none, and an empty value removes one', () => {
    const root = project();

    expect(profile({ root, args: ['set', 'address.you=anh', 'about=a=b'] }).code).toBe(0);
    expect(JSON.parse(readFileSync(join(root, FILE), 'utf8')).about).toBe('a=b');
    expect(profile({ root, args: ['set', 'address.you=', 'about='] }).code).toBe(0);

    const saved = JSON.parse(readFileSync(join(root, FILE), 'utf8'));

    expect(saved.address.you).toBeUndefined();
    expect(saved.about).toBeUndefined();
  });

  test.each([
    [['set'], 'key=value'],
    [['set', 'tone'], 'key=value'],
    [['set', 'tone=loud'], 'tone: one of: terse, neutral, friendly'],
    [['set', 'colour=red'], "'colour' is not a key"],
    [['set', 'schemaVersion=2'], "'schemaVersion' is not a key"],
    [['set', 'habits.proposeCommits=maybe'], 'habits.proposeCommits'],
  ])('set refuses %j and writes nothing', (args, message) => {
    const root = project();
    const result = profile({ root, args });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(message);
    expect(existsSync(join(root, FILE))).toBe(false);
  });

  test('with no terminal and no answers it says which command sets the profile', () => {
    const result = profile({ root: project(), lines: [] });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('vulcan profile set ');
  });

  test('an unknown argument is refused', () => {
    expect(profile({ root: project(), args: ['wipe'] }).code).toBe(1);
  });
});
