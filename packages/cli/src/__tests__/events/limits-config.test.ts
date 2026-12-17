import { describe, expect, test } from 'bun:test';
import { truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DoctorChecks, DoctorRunner } from '../../doctor/index.ts';
import { EventStore, EventStoreConstants } from '../../events/index.ts';
import { VulcanConfigSchema } from '../../config/index.ts';
import { EventSettings } from '../../events/settings.ts';
import { ProjectManifest } from '../../manifest/index.ts';
import { EventRetention } from '../../events/retention.ts';
import { EventRows } from '../helpers/event-rows.helper.ts';
import { createProject } from '../helpers/project.helper.ts';

const parse = (events: unknown) => {
  return VulcanConfigSchema.safeParse({ events });
};

const manifestOf = (config: object) => {
  return JSON.parse(
    ProjectManifest.render({
      root: createProject({ files: {} }),
      config: VulcanConfigSchema.parse(config),
    }),
  );
};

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

  test('board.events.dir is gone: the refusal says to copy <dir>/.flow-ids into .agents/local/events/ first', () => {
    const result = parse({ dir: '/srv/events' });
    const text = JSON.stringify(result.error?.issues);

    expect(result.success).toBe(false);
    expect(text).toContain('.flow-ids');
    expect(text).toContain('.agents/local/events/');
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
    const read = (events: object) => {
      return EventSettings.read({
        root: createProject({
          files: { '.agents/local/vulcan.manifest.json': JSON.stringify({ events }) },
        }),
      });
    };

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
  const project = (events: string): string => {
    return createProject({
      files: {
        '.configs/vulcan.config.mts': `export default { board: { events: ${events} } };\n`,
        'AGENTS.md': '# x\n',
      },
    });
  };

  const warnings = async (root: string) => {
    const all = await DoctorRunner.runWarnings({ root });

    return all.filter((entry) => {
      return entry.check === DoctorChecks.EVENTS_SIZE;
    });
  };

  const failures = async (root: string) => {
    const all = await DoctorRunner.runChecks({ root });

    return all.filter((entry) => {
      return entry.check === DoctorChecks.EVENTS_STORE;
    });
  };

  const fill = (root: string): void => {
    EventRows.insert({
      root,
      rows: Array.from({ length: 3 }, () => {
        return { ts: Date.now(), pad: 3000 };
      }),
    });
  };

  test('warns when the database holds more than twice maxSize, and says how to get it down', async () => {
    const root = project("{ hooks: { use: true }, maxSize: '250KB' }");

    EventRows.insert({
      root,
      rows: Array.from({ length: 200 }, () => {
        return { ts: Date.now(), pad: 3000 };
      }),
    });

    const found = await warnings(root);

    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('vulz.db holds');
    expect(found[0].message).toContain('more than twice board.events.maxSize (250KB)');
    expect(found[0].message).toContain('vulcan project clean --events --yes');
  });

  test('warns when maxSize is less than an empty database takes, which no clean can reach', async () => {
    const root = project("{ hooks: { use: true }, maxSize: '150KB' }");

    EventStore.open({ root }).close();

    const found = await warnings(root);

    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('board.events.maxSize (150KB) is less than an empty');
    expect(found[0].message).toContain('raise maxSize');
    // The figure the warning goes by, against what an empty database really holds.
    expect(EventRetention.liveBytes({ root })).toBeLessThanOrEqual(EventStoreConstants.EMPTY_BYTES);
    expect(EventRetention.liveBytes({ root })).toBeGreaterThan(
      EventStoreConstants.EMPTY_BYTES * 0.8,
    );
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

  test('a database that is not SQLite fails, and the message says to close the sessions and move the three files together', async () => {
    const root = project('{ hooks: { use: true } }');

    EventRows.damage({ root });

    const found = await failures(root);

    expect(found).toHaveLength(1);
    expect(found[0].file).toBe(join('.agents', 'local', 'vulz.db'));
    expect(found[0].message).toContain('close every session');

    for (const name of ['vulz.db', 'vulz.db-wal', 'vulz.db-shm']) {
      expect(found[0].message, name).toContain(name);
    }
  });

  test('a database written by a newer vulcan fails, and the message says to upgrade and not to move it', async () => {
    const root = project('{ hooks: { use: true } }');

    EventRows.makeNewer({ root });

    const found = await failures(root);

    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('newer vulcan');
    expect(found[0].message).toContain('upgrade');
    expect(found[0].message).toContain('do not move it');
    expect(found[0].message).not.toContain('move it aside');
    expect(found[0].message).not.toContain('-wal');
  });

  test('rows retention never removes are named when they alone are over maxSize', async () => {
    const root = project("{ hooks: { use: true }, maxSize: '250KB' }");

    EventRows.insert({
      root,
      rows: Array.from({ length: 100 }, (_, index) => {
        return {
          ts: Date.now(),
          type: 'flow',
          flowId: `F-${index}`,
          state: 'done',
          pad: 3000,
        };
      }),
    });

    const found = await warnings(root);

    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('retention never removes');
    expect(found[0].message).toContain('raise maxSize');
  });

  const unusable: { name: string; make: (root: string) => void }[] = [
    {
      name: 'a file that is not SQLite',
      make: (root) => {
        return EventRows.damage({ root });
      },
    },
    {
      name: 'a database of a newer schema',
      make: (root) => {
        return EventRows.makeNewer({ root });
      },
    },
  ];

  for (const { name, make } of unusable) {
    test(`the report of ${name}, with the log on, names the file, does not throw and has no size warning`, async () => {
      const root = project("{ hooks: { use: true }, maxSize: '1KB' }");

      make(root);

      const report = await DoctorRunner.runReport({ root });

      expect(
        report.violations.filter((entry) => {
          return entry.check === DoctorChecks.EVENTS_STORE;
        }),
      ).toHaveLength(1);
      expect(
        report.warnings.filter((entry) => {
          return entry.check === DoctorChecks.EVENTS_SIZE;
        }),
      ).toEqual([]);
      const quiet = await warnings(root);

      expect(quiet).toEqual([]);
    });
  }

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
