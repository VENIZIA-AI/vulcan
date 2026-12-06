import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { mkdirSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DoctorChecks, DoctorRunner } from '../../doctor/index.ts';
import { EventStore, EventStoreConstants } from '../../events/index.ts';
import { VulcanConfigSchema } from '../../config/index.ts';
import { EventSettings } from '../../events/settings.ts';
import { ProjectManifest } from '../../manifest/index.ts';
import { seedRows } from '../helpers/event-db.helper.ts';
import { createProject } from '../helpers/project.helper.ts';

const parse = (events: unknown) => VulcanConfigSchema.safeParse({ events });
const manifestOf = (config: object) =>
  JSON.parse(
    ProjectManifest.render({
      root: createProject({ files: {} }),
      config: VulcanConfigSchema.parse(config),
    }),
  );

describe('the limits of the event log in the config', () => {
  test('sizes such as 50MB, 200MB and 1GB, and whole numbers of days, are accepted', () => {
    expect(parse({ hooks: { use: true }, maxSize: '50MB', maxAgeDays: 30 }).success).toBe(true);
    expect(parse({ maxSize: '200mb' }).success).toBe(true);
    expect(parse({ maxSize: '1 GB' }).success).toBe(true);
    expect(parse({ maxSize: '512KB' }).success).toBe(true);
  });

  test('a size without a unit, in terabytes, or in words, and a number of days that is zero or fractional, are refused', () => {
    for (const maxSize of ['50', '5TB', 'big', '', '-1MB']) {
      const result = parse({ maxSize });

      expect(result.success, maxSize).toBe(false);
    }

    expect(JSON.stringify(parse({ maxSize: '50' }).error?.issues)).toContain(
      'a size such as 50MB, 200MB or 1GB',
    );

    for (const bad of [{ maxAgeDays: 0 }, { maxAgeDays: 2.5 }, { maxSize: 50 }]) {
      expect(parse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  test('maxFiles is gone with the day files: any value is refused, and the message says what to run', () => {
    for (const maxFiles of [30, 0, 'many']) {
      const result = parse({ maxFiles });

      expect(result.success, String(maxFiles)).toBe(false);
      expect(JSON.stringify(result.error?.issues)).toContain('maxAgeDays');
    }
  });

  test('nothing is written to the manifest for the defaults, and only what is set when something is', () => {
    expect(manifestOf({}).events).toBeUndefined();
    expect(manifestOf({ events: { hooks: { use: true } } }).events).toEqual({ log: true });
    expect(
      manifestOf({ events: { hooks: { use: true }, maxSize: '200MB', maxAgeDays: 3 } }).events,
    ).toEqual({
      log: true,
      maxSize: '200MB',
      maxAgeDays: 3,
    });
    expect(manifestOf({ events: { maxAgeDays: 5 } }).events).toEqual({ log: false, maxAgeDays: 5 });
  });

  test('the settings reader takes valid limits from the manifest and drops invalid ones', () => {
    const read = (events: object) =>
      EventSettings.read({
        root: createProject({
          files: { '.agents/local/vulcan.manifest.json': JSON.stringify({ events }) },
        }),
      });

    expect(read({ log: true, maxSize: '1GB', maxAgeDays: 4 })).toEqual({
      log: true,
      maxSize: '1GB',
      maxAgeDays: 4,
    });
    expect(read({ log: true, maxSize: 'huge', maxFiles: 9, maxAgeDays: 1.5 })).toEqual({
      log: true,
    });
  });
});

describe('local.autoClean in the config', () => {
  test('on by default, and the manifest says nothing then', () => {
    expect(VulcanConfigSchema.parse({}).local).toEqual({ autoClean: true });
    expect(manifestOf({}).local).toBeUndefined();
    expect(manifestOf({ local: { autoClean: true } }).local).toBeUndefined();
  });

  test('turned off, the manifest carries it for the hook to read', () => {
    expect(manifestOf({ local: { autoClean: false } }).local).toEqual({ autoClean: false });
  });

  test('a value that is not a boolean and an unknown key are refused', () => {
    expect(VulcanConfigSchema.safeParse({ local: { autoClean: 'no' } }).success).toBe(false);
    expect(VulcanConfigSchema.safeParse({ local: { autoclean: false } }).success).toBe(false);
    expect(VulcanConfigSchema.safeParse({ local: { clean: true } }).success).toBe(false);
  });
});

describe('vulcan project doctor and the size of the event database', () => {
  const project = (events: string): string =>
    createProject({
      files: {
        '.configs/vulcan.config.mts': `export default { board: { events: ${events} } };\n`,
        'AGENTS.md': '# x\n',
      },
    });

  const warnings = async (root: string) => {
    const all = await DoctorRunner.runWarnings({ root });

    return all.filter((entry) => entry.check === DoctorChecks.EVENTS_SIZE);
  };

  const failures = async (root: string) => {
    const all = await DoctorRunner.runChecks({ root });

    return all.filter((entry) => entry.check === DoctorChecks.EVENTS_STORE);
  };

  const fill = (root: string): void => {
    seedRows({ root, rows: Array.from({ length: 3 }, () => ({ ts: Date.now(), pad: 3000 })) });
  };

  test('warns when the database holds more than twice maxSize, and says how to get it down', async () => {
    const root = project("{ hooks: { use: true }, maxSize: '1KB' }");

    fill(root);

    const found = await warnings(root);

    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('vulz.db holds');
    expect(found[0].message).toContain('more than twice board.events.maxSize (1KB)');
    expect(found[0].message).toContain('vulcan project clean --events --yes');
  });

  test('warns when the log file of the database is over the limit', async () => {
    const root = project("{ hooks: { use: true }, maxSize: '1MB' }");

    fill(root);
    writeFileSync(`${EventStore.fileOf({ root })}-wal`, '');
    truncateSync(`${EventStore.fileOf({ root })}-wal`, EventStoreConstants.WAL_WARN_BYTES + 1);

    const found = await warnings(root);

    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('a process holds it open');
  });

  test('is quiet when the database is within the limit, when the log is off with no limit, and when there is no database', async () => {
    const within = project("{ hooks: { use: true }, maxSize: '1MB' }");
    const off = project('{ hooks: { use: false } }');
    const none = project("{ hooks: { use: true }, maxSize: '1KB' }");

    fill(within);
    fill(off);

    const result = await warnings(within);
    expect(result).toEqual([]);
    const result2 = await warnings(off);
    expect(result2).toEqual([]);
    const result3 = await warnings(none);
    expect(result3).toEqual([]);
  });

  test('a database that is not SQLite fails, and the message says to move it aside', async () => {
    const root = project('{ hooks: { use: true } }');

    mkdirSync(join(root, '.agents', 'local'), { recursive: true });
    writeFileSync(EventStore.fileOf({ root }), 'this is not a database, '.repeat(200));

    const found = await failures(root);

    expect(found).toHaveLength(1);
    expect(found[0].file).toBe(join('.agents', 'local', 'vulz.db'));
    expect(found[0].message).toContain('move it aside');
  });

  test('a database written by a newer vulcan fails, and the message says to move it aside', async () => {
    const root = project('{ hooks: { use: true } }');

    fill(root);

    const db = new Database(EventStore.fileOf({ root }));

    db.run(
      `PRAGMA user_version = ${(EventStoreConstants.MAJOR + 1) * EventStoreConstants.MAJOR_STEP}`,
    );
    db.close();

    const found = await failures(root);

    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('newer vulcan');
    expect(found[0].message).toContain('move it aside');
  });

  test('a healthy database and a project with none are quiet', async () => {
    const healthy = project('{ hooks: { use: true } }');
    const none = project('{ hooks: { use: true } }');

    fill(healthy);

    const result = await failures(healthy);
    expect(result).toEqual([]);
    const result2 = await failures(none);
    expect(result2).toEqual([]);
  });
});
