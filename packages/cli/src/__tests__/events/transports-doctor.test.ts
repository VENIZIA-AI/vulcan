import { Database } from 'bun:sqlite';
import { chmodSync, linkSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'bun:test';
import { VulcanConfigSchema } from '../../config/index.ts';
import { DoctorRunner } from '../../doctor/index.ts';
import { ProjectManifest } from '../../manifest/index.ts';
import type { IViolation } from '../../doctor/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const CONFIG = (transports: string): string => {
  return `export default { project: { name: 'acme' }, board: { events: { hooks: { use: true }, transports: ${transports} } } };\n`;
};

const project = (opts: { transports: string; profile?: unknown }): string => {
  return createProject({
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
};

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

  const mine = (list: IViolation[]) => {
    return list.filter((one) => {
      return one.check === 'transports';
    });
  };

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
    expect(
      found.notes.map((one) => {
        return one.file;
      }),
    ).toEqual(['transports.central']);
    expect(
      found.warnings.map((one) => {
        return one.file;
      }),
    ).toEqual(['transports.centrl']);
  });

  test('a profile type that differs from the tracked one is an error', async () => {
    const found = await report(
      project({ transports: `[${CENTRAL}]`, profile: { central: { type: 'tcp', use: true } } }),
    );

    expect(found.errors).toHaveLength(1);
    expect(found.errors[0]?.message).toContain('is not http but tcp');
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

    expect(
      found.errors
        .map((one) => {
          return one.message;
        })
        .join(),
    ).toContain('"other.example.com"');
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

    expect(
      found.errors
        .map((one) => {
          return one.file;
        })
        .sort(),
    ).toEqual(['transports.b', 'transports.c']);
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
    expect(
      result2.warnings
        .map((one) => {
          return one.message;
        })
        .join(),
    ).toContain('does not exist');

    const folder = secrets(root);

    writeFileSync(join(folder, 'c.token'), 't', { mode: 0o644 });
    chmodSync(join(folder, 'c.token'), 0o644);
    const result3 = await report(root);
    expect(
      result3.warnings
        .map((one) => {
          return one.message;
        })
        .join(),
    ).toContain('readable by other users');

    chmodSync(join(folder, 'c.token'), 0o600);
    const result4 = await report(root);
    expect(result4.warnings).toEqual([]);
  });

  const TCP = "{ name: 't', type: 'tcp', use: true, host: 't.example.com', port: 9 }";
  const UDP = `{ name: 'u', type: 'udp', use: true, host: 'u.example.com', port: 9, family: 'ip4' }`;
  const TOKEN_FILE = '.agents/local/secrets/c.token';

  const httpWith = (extra: Record<string, unknown>) => {
    return {
      central: { type: 'http', use: true, ...extra },
    };
  };

  test('a secret that is a link, made for real, is not a regular file', async () => {
    const root = project({
      transports: `[${CENTRAL}]`,
      profile: httpWith({
        token: { use: true, secret: { file: TOKEN_FILE }, sendTo: 'c.example.com' },
      }),
    });
    const folder = secrets(root);

    writeFileSync(join(root, 'real.token'), 't', { mode: 0o600 });
    symlinkSync(join(root, 'real.token'), join(folder, 'c.token'));

    const found = await report(root);

    expect(
      found.warnings
        .map((one) => {
          return one.message;
        })
        .join(),
    ).toContain('not a regular file');
  });

  test('a secret outside .agents/local/secrets/ is a warning, also when the folder itself is a link out', async () => {
    const outside = project({
      transports: `[${CENTRAL}]`,
      profile: httpWith({
        token: { use: true, secret: { file: 'other/c.token' }, sendTo: 'c.example.com' },
      }),
    });

    mkdirSync(join(outside, 'other'));
    writeFileSync(join(outside, 'other/c.token'), 't', { mode: 0o600 });

    const result5 = await report(outside);
    expect(
      result5.warnings
        .map((one) => {
          return one.message;
        })
        .join(),
    ).toContain('not inside');

    const linked = project({
      transports: `[${CENTRAL}]`,
      profile: httpWith({
        token: { use: true, secret: { file: TOKEN_FILE }, sendTo: 'c.example.com' },
      }),
    });

    mkdirSync(join(linked, 'elsewhere'));
    writeFileSync(join(linked, 'elsewhere/c.token'), 't', { mode: 0o600 });
    symlinkSync(join(linked, 'elsewhere'), join(linked, '.agents/local/secrets'));

    const result6 = await report(linked);
    expect(
      result6.warnings
        .map((one) => {
          return one.message;
        })
        .join(),
    ).toContain('not inside');
  });

  test('a parent that is this project own database, by hard link or symlink, or not a file, is an error', async () => {
    const root = project({
      transports:
        "[{ name: 'a', type: 'parent', use: true }, { name: 'b', type: 'parent', use: true }, { name: 'c', type: 'parent', use: true }]",
    });
    const own = join(root, '.agents/local/vulz.db');
    const outside = join(root, '..', `${root.split('/').pop()}-parents`);

    mkdirSync(join(root, '.agents/local'), { recursive: true });
    mkdirSync(join(outside, 'a'), { recursive: true });
    mkdirSync(join(outside, 'b'), { recursive: true });
    mkdirSync(join(outside, 'c', 'vulz.db'), { recursive: true });
    writeFileSync(own, '');
    linkSync(own, join(outside, 'a', 'vulz.db'));
    symlinkSync(own, join(outside, 'b', 'vulz.db'));
    writeFileSync(
      join(root, '.agents/local/profile.json'),
      JSON.stringify({
        schemaVersion: 1,
        board: {
          events: {
            transports: {
              a: { type: 'parent', use: true, path: join(outside, 'a', 'vulz.db') },
              b: { type: 'parent', use: true, path: join(outside, 'b', 'vulz.db') },
              c: { type: 'parent', use: true, path: join(outside, 'c', 'vulz.db') },
            },
          },
        },
      }),
    );

    const found = await report(root);

    const message = (name: string) => {
      return (
        found.errors.find((one) => {
          return one.file === `transports.${name}`;
        })?.message ?? ''
      );
    };

    expect(message('a')).toContain('own database');
    expect(message('b')).toContain('own database');
    expect(message('c')).toContain('not a regular file');
  });

  test('mtls: a missing certificate and a key outside the folder warn, and a sendTo of another host is an error', async () => {
    const mtls = (sendTo: string) => {
      return {
        use: true,
        certificate: { file: '.agents/local/secrets/c.crt' },
        key: { file: 'c.key' },
        sendTo,
      };
    };

    const root = project({
      transports: `[${CENTRAL}]`,
      profile: httpWith({ mtls: mtls('c.example.com') }),
    });

    writeFileSync(join(root, 'c.key'), 'k', { mode: 0o600 });
    secrets(root);

    const result7 = await report(root);
    const warnings = result7.warnings
      .map((one) => {
        return one.message;
      })
      .join();

    expect(warnings).toContain('c.crt does not exist');
    expect(warnings).toContain('c.key is not inside');

    const pinned = await report(
      project({
        transports: `[${CENTRAL}]`,
        profile: httpWith({ mtls: mtls('other.example.com') }),
      }),
    );

    expect(
      pinned.errors
        .map((one) => {
          return one.message;
        })
        .join(),
    ).toContain('"other.example.com"');
  });

  test('sendTo is judged for tcp and udp too, and an IPv6 host matches with or without brackets', async () => {
    const tcp = await report(
      project({
        transports: `[${TCP}]`,
        profile: {
          t: {
            type: 'tcp',
            use: true,
            token: { use: true, secret: { env: 'X' }, sendTo: 'wrong.example.com' },
          },
        },
      }),
    );
    const udp = await report(
      project({
        transports: `[${UDP}]`,
        profile: {
          u: {
            type: 'udp',
            use: true,
            token: { env: 'X' },
            sendTo: 'wrong.example.com',
            serverKey: Buffer.alloc(32, 1).toString('base64'),
          },
        },
      }),
    );
    const v6 = await report(
      project({
        transports: "[{ name: 'six', type: 'http', use: true, url: 'https://[::1]/in' }]",
        profile: {
          six: {
            type: 'http',
            use: true,
            token: { use: true, secret: { env: 'X' }, sendTo: '::1' },
          },
        },
      }),
    );

    expect(
      tcp.errors
        .map((one) => {
          return one.message;
        })
        .join(),
    ).toContain('"wrong.example.com"');
    expect(
      udp.errors
        .map((one) => {
          return one.message;
        })
        .join(),
    ).toContain('"wrong.example.com"');
    expect(v6.errors).toEqual([]);
  });

  test.each([
    ['no serverKey', {}],
    ['a serverKey of small order', { serverKey: Buffer.alloc(32).toString('base64') }],
    ['a pasted secret for a serverKey', { serverKey: 'SENTINEL-secret-pasted-here' }],
  ])('a udp profile entry with %s is an error that names it', async (_, key) => {
    const found = await report(
      project({
        transports: `[${UDP}]`,
        profile: {
          u: { type: 'udp', use: true, token: { env: 'X' }, sendTo: 'u.example.com', ...key },
        },
      }),
    );

    expect(found.errors).toEqual([
      expect.objectContaining({ message: expect.stringContaining('serverKey') }),
    ]);
    expect(JSON.stringify(found)).not.toContain('SENTINEL');
  });

  test('an invalid profile entry is an error that names the key, and a type that is not a word never echoes the value', async () => {
    const found = await report(
      project({
        transports: `[${CENTRAL}, ${TCP}]`,
        profile: {
          central: { type: 'http', use: true, token: { use: true } },
          t: { type: { token: 'SECRET-TOKEN-123' }, use: true },
        },
      }),
    );
    const messages = found.errors
      .map((one) => {
        return one.message;
      })
      .join('\n');

    expect(
      found.errors
        .map((one) => {
          return one.file;
        })
        .sort(),
    ).toEqual(['transports.central', 'transports.t']);
    expect(messages).toContain('token');
    expect(messages).toContain('not one of parent, http, tcp, udp');
    expect(messages).not.toContain('SECRET-TOKEN-123');
  });

  test('a manifest list that cannot be read is a warning that says what holds until sync', async () => {
    const root = project({ transports: '[]' });
    const config = VulcanConfigSchema.parse({ events: { hooks: { use: true } } });
    const manifest = JSON.parse(ProjectManifest.render({ root, config }));

    mkdirSync(join(root, '.agents/local'), { recursive: true });
    writeFileSync(
      join(root, '.agents/local/vulcan.manifest.json'),
      JSON.stringify({ ...manifest, events: { log: true, transports: 5 } }),
    );

    const found = await report(root);

    expect(found.errors).toEqual([]);
    expect(
      found.warnings
        .map((one) => {
          return one.message;
        })
        .join(),
    ).toContain('cannot be read');
  });

  test('a parent that holds the mark of this project as its child is a warning: the two ship to each other', async () => {
    const root = project({ transports: "[{ name: 'up', type: 'parent', use: true }]" });
    const other = project({ transports: '[]' });

    const open = (path: string): Database => {
      mkdirSync(join(path, '..'), { recursive: true });

      return new Database(path);
    };

    const own = open(join(root, '.agents/local/vulz.db'));
    const theirs = open(join(other, '.agents/local/vulz.db'));

    for (const db of [own, theirs]) {
      db.run('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT');
    }

    own.run(
      `INSERT INTO meta VALUES ('origin', 'aaaaaaaaaaaaaaaa'), ('child:bbbbbbbbbbbbbbbb', '${Date.now()}')`,
    );
    theirs.run("INSERT INTO meta VALUES ('origin', 'bbbbbbbbbbbbbbbb')");
    own.close();
    theirs.close();
    writeFileSync(
      join(root, '.agents/local/profile.json'),
      JSON.stringify({
        schemaVersion: 1,
        board: {
          events: {
            transports: {
              up: { type: 'parent', use: true, path: join(other, '.agents/local/vulz.db') },
            },
          },
        },
      }),
    );

    const found = await report(root);

    expect(found.errors).toEqual([]);
    expect(
      found.warnings
        .map((one) => {
          return one.message;
        })
        .join(),
    ).toContain('back and forth');
  });

  test('a child mark older than the age limit of the log is no cycle; a shipper that stopped beating but still runs is a warning', async () => {
    const root = project({ transports: "[{ name: 'up', type: 'parent', use: true }]" });
    const other = project({ transports: '[]' });

    const open = (path: string): Database => {
      mkdirSync(join(path, '..'), { recursive: true });

      return new Database(path);
    };

    const own = open(join(root, '.agents/local/vulz.db'));
    const theirs = open(join(other, '.agents/local/vulz.db'));

    for (const db of [own, theirs]) {
      db.run('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT');
    }

    own.run(
      `INSERT INTO meta VALUES ('origin', 'aaaaaaaaaaaaaaaa'), ('child:bbbbbbbbbbbbbbbb', '${Date.now() - 90 * 86_400_000}')`,
    );
    own.run(
      'CREATE TABLE shipper_lock (transport TEXT PRIMARY KEY, owner TEXT NOT NULL, pid INTEGER NOT NULL, beat_ms INTEGER NOT NULL) STRICT',
    );
    own.run(`INSERT INTO shipper_lock VALUES ('up', 'o', ${process.ppid}, ${Date.now() - 30_000})`);
    theirs.run("INSERT INTO meta VALUES ('origin', 'bbbbbbbbbbbbbbbb')");
    own.close();
    theirs.close();
    writeFileSync(
      join(root, '.agents/local/profile.json'),
      JSON.stringify({
        schemaVersion: 1,
        board: {
          events: {
            transports: {
              up: { type: 'parent', use: true, path: join(other, '.agents/local/vulz.db') },
            },
          },
        },
      }),
    );

    const result8 = await report(root);
    const messages = result8.warnings
      .map((one) => {
        return one.message;
      })
      .join('\n');

    expect(messages).not.toContain('back and forth');
    expect(messages).toContain('stalled');
  });
});
