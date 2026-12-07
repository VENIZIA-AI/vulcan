import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'bun:test';
import { DoctorRunner } from '../../doctor/index.ts';
import type { IViolation } from '../../doctor/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const CONFIG = (transports: string): string =>
  `export default { project: { name: 'acme' }, board: { events: { hooks: { use: true }, transports: ${transports} } } };\n`;

const project = (opts: { transports: string; profile?: unknown }): string =>
  createProject({
    files: {
      '.configs/vulcan.config.mts': CONFIG(opts.transports),
      '.gitignore': '.agents/local/\n',
      ...(opts.profile === undefined
        ? {}
        : {
            '.agents/local/profile.json': JSON.stringify({
              schemaVersion: 1,
              board: { events: { transports: opts.profile } },
            }),
          }),
    },
  });

const CENTRAL = "{ name: 'central', type: 'http', use: true, url: 'https://c.example.com/in' }";

const secrets = (root: string): string => {
  const folder = join(root, '.agents/local/secrets');

  mkdirSync(folder, { recursive: true });

  return folder;
};

const report = async (root: string) => {
  const errors = await DoctorRunner.runChecks({ root });
  const warnings = await DoctorRunner.runWarnings({ root });
  const notes = await DoctorRunner.runNotes({ root });
  const mine = (list: IViolation[]) => list.filter((one) => one.check === 'transports');

  return { errors: mine(errors), warnings: mine(warnings), notes: mine(notes) };
};

describe('doctor and the transports', () => {
  test('no transports and no profile entry: nothing to say', async () => {
    const result = await report(project({ transports: '[]' }));
    expect(result).toEqual({ errors: [], warnings: [], notes: [] });
  });

  test('a tracked entry with no profile entry is a note, a profile name with no tracked entry a warning', async () => {
    const found = await report(
      project({ transports: `[${CENTRAL}]`, profile: { centrl: { type: 'http', use: false } } }),
    );

    expect(found.errors).toEqual([]);
    expect(found.notes.map((one) => one.file)).toEqual(['transports.central']);
    expect(found.warnings.map((one) => one.file)).toEqual(['transports.centrl']);
  });

  test('a profile type that differs from the tracked one is an error', async () => {
    const found = await report(
      project({ transports: `[${CENTRAL}]`, profile: { central: { type: 'tcp', use: true } } }),
    );

    expect(found.errors).toHaveLength(1);
    expect(found.errors[0]?.message).toContain('"http"');
  });

  test('a token pinned to another host than the tracked url is an error', async () => {
    const found = await report(
      project({
        transports: `[${CENTRAL}]`,
        profile: {
          central: {
            type: 'http',
            use: true,
            token: {
              use: true,
              secret: { file: '.agents/local/secrets/c.token' },
              sendTo: 'other.example.com',
            },
          },
        },
      }),
    );

    expect(found.errors.map((one) => one.message).join()).toContain('"other.example.com"');
  });

  test('a parent path must end in vulz.db, and two paths to one file are an error', async () => {
    const root = project({
      transports:
        "[{ name: 'a', type: 'parent', use: true }, { name: 'b', type: 'parent', use: true }, { name: 'c', type: 'parent', use: true }]",
    });
    const folder = join(root, 'parent');

    mkdirSync(folder);
    mkdirSync(join(root, '.agents/local'), { recursive: true });
    writeFileSync(join(folder, 'vulz.db'), '');
    symlinkSync(folder, join(root, 'parent-link'));
    writeFileSync(
      join(root, '.agents/local/profile.json'),
      JSON.stringify({
        schemaVersion: 1,
        board: {
          events: {
            transports: {
              a: { type: 'parent', use: true, path: join(folder, 'vulz.db') },
              b: { type: 'parent', use: true, path: join(root, 'parent-link', 'vulz.db') },
              c: { type: 'parent', use: true, path: join(folder, 'other.db') },
            },
          },
        },
      }),
    );

    const found = await report(root);

    expect(found.errors.map((one) => one.file).sort()).toEqual(['transports.b', 'transports.c']);
  });

  test('a secret file that is missing, a link, or open to other users is a warning', async () => {
    const root = project({
      transports: `[${CENTRAL}]`,
      profile: {
        central: {
          type: 'http',
          use: true,
          token: {
            use: true,
            secret: { file: '.agents/local/secrets/c.token' },
            sendTo: 'c.example.com',
          },
        },
      },
    });

    const result2 = await report(root);
    expect(result2.warnings.map((one) => one.message).join()).toContain('does not exist');

    const folder = secrets(root);

    writeFileSync(join(folder, 'c.token'), 't', { mode: 0o644 });
    chmodSync(join(folder, 'c.token'), 0o644);
    const result3 = await report(root);
    expect(result3.warnings.map((one) => one.message).join()).toContain('readable by other users');

    chmodSync(join(folder, 'c.token'), 0o600);
    const result4 = await report(root);
    expect(result4.warnings).toEqual([]);
  });
});
