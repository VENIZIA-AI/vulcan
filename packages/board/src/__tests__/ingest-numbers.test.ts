import { afterAll, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { TransportLimits } from '../../../cli/src/transports/constants.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestNumbers } from '../ingest/numbers.ts';

const folder = (): string => {
  return join(createProject({ files: {} }), 'data');
};

afterAll(removeProjects);

const KEY = 'ACME';

const A = 'aaaaaaaaaaaaaaaa';

const B = 'bbbbbbbbbbbbbbbb';

const id = (number: number): string => {
  return `VULZ-${KEY}-${number}`;
};

const server = () => {
  const store = IngestDatabase.open({ folder: folder() });
  const db = store.database();

  return {
    db,
    allocate: (origin: string, key: string) => {
      return IngestNumbers.allocate({ db, project: KEY, origin, key });
    },
    register: (origin: string, numbers: number[]) => {
      return IngestNumbers.register({ db, project: KEY, origin, numbers });
    },
  };
};

describe('the database of a server', () => {
  test('is never in the .agents/local of a project', () => {
    const local = join(folder(), '.agents/local');

    mkdirSync(local, { recursive: true });

    expect(() => {
      return IngestDatabase.open({ folder: local });
    }).toThrow('.agents/local');
  });
});

describe('the data folder', () => {
  test('is made for its owner alone, and one others can read is refused', () => {
    const made = folder();

    IngestDatabase.open({ folder: made }).close();

    expect(statSync(made).mode & 0o777).toBe(0o700);

    chmodSync(made, 0o750);

    expect(() => {
      return IngestDatabase.open({ folder: made });
    }).toThrow('chmod 700');
  });
});

describe('a number a stored line names', () => {
  test('is kept inside the transaction of the caller', () => {
    const { db, allocate } = server();

    db.transaction(() => {
      IngestNumbers.keep({ db, project: KEY, origin: A, number: 7, isClaim: true });
      IngestNumbers.keep({ db, project: KEY, origin: B, number: 7, isClaim: true });
    }).immediate();

    expect(db.query('SELECT num, origin FROM ingest_number').all()).toEqual([
      { num: 7, origin: A },
    ]);
    expect(allocate(B, 'VULZ-ACME-TAAAAAAAA').id).toBe(id(8));
  });
});

describe('allocate', () => {
  test('gives the next number, and a key that has one is told it', () => {
    const { allocate } = server();

    expect(allocate(A, 'VULZ-ACME-TAAAAAAAA')).toEqual({ status: 200, id: id(1) });
    expect(allocate(B, 'VULZ-ACME-TBBBBBBBB')).toEqual({ status: 200, id: id(2) });
    expect(allocate(A, 'VULZ-ACME-TAAAAAAAA')).toEqual({ status: 409, id: id(1) });
  });

  test('goes above every number a register brought', () => {
    const { allocate, register } = server();

    register(A, [7, 3]);

    expect(allocate(A, 'VULZ-ACME-TAAAAAAAA').id).toBe(id(8));
  });
});

describe('register', () => {
  test('takes free numbers and the sender own, and moves one another copy owns above the request', () => {
    const { register } = server();

    expect(register(A, [1, 2])).toEqual({ taken: [1, 2], aliased: [] });
    expect(register(B, [2, 9, 3])).toEqual({
      taken: [9, 3],
      aliased: [{ from: id(2), to: id(10) }],
    });
    expect(register(A, [1, 2])).toEqual({ taken: [1, 2], aliased: [] });
  });

  test('says the same pair again to a retry, and gives no new number', () => {
    const { register, allocate } = server();

    register(A, [1]);

    const first = register(B, [1]);

    expect(register(B, [1])).toEqual(first);
    expect(first).toEqual({ taken: [], aliased: [{ from: id(1), to: id(2) }] });
    expect(allocate(A, 'VULZ-ACME-TAAAAAAAA').id).toBe(id(3));
  });

  test('moves a pair again when its new number is in the request: a local flow has it', () => {
    const { register } = server();

    register(A, [1]);
    register(B, [1]);

    expect(register(B, [1, 2])).toEqual({ taken: [2], aliased: [{ from: id(1), to: id(3) }] });
    expect(register(B, [1])).toEqual({ taken: [], aliased: [{ from: id(1), to: id(3) }] });
  });

  test('a number a copy was moved to is its own', () => {
    const { register } = server();

    register(A, [1]);
    register(B, [1]);

    expect(register(A, [2])).toEqual({ taken: [], aliased: [{ from: id(2), to: id(3) }] });
  });

  test('marks the copy as registered, for each project on its own', () => {
    const { db, register } = server();

    expect(IngestNumbers.isRegistered({ db, project: KEY, origin: A })).toBe(false);
    register(A, []);
    expect(IngestNumbers.isRegistered({ db, project: KEY, origin: A })).toBe(true);
    expect(IngestNumbers.isRegistered({ db, project: 'OTHER', origin: A })).toBe(false);
  });

  test('changes nothing when a new number would pass the largest a flow can have', () => {
    const { db, register } = server();

    register(A, [999_999_999]);

    const counter = () => {
      return db.query('SELECT next FROM flow_counter').all();
    };

    const before = counter();

    expect(() => {
      return register(B, [1, 999_999_999]);
    }).toThrow('999999999');
    expect(db.query('SELECT count(*) AS n FROM ingest_number').get()).toEqual({ n: 1 });
    expect(db.query('SELECT count(*) AS n FROM ingest_moved').get()).toEqual({ n: 0 });
    expect(IngestNumbers.isRegistered({ db, project: KEY, origin: B })).toBe(false);
    expect(counter()).toEqual(before);
  });

  test('the numbers a body of 1 MiB holds are one transaction', () => {
    const { register } = server();
    const numbers = Array.from({ length: 104_000 }, (_, index) => {
      return 100_000_000 + index;
    });

    expect(JSON.stringify(numbers).length).toBeGreaterThan(1_000_000);
    register(A, numbers);

    const moved = register(B, numbers);

    expect(moved.aliased).toHaveLength(104_000);
    expect(moved.aliased[0]).toEqual({ from: id(100_000_000), to: id(100_104_000) });
  }, 60_000);
});

describe('the largest register', () => {
  test('is answered within what the client reads: 1 MiB of numbers, each moved to a long one', () => {
    const { db } = server();
    const project = 'PROJECT8';
    const numbers: number[] = [];
    const body = { v: 1, project, origin: B, numbers };
    let size = JSON.stringify(body).length;

    for (let number = 1; size <= TransportLimits.MAX_FRAME_BYTES; number++) {
      body.numbers.push(number);
      size += String(number).length + 1;
    }

    body.numbers.pop();
    IngestNumbers.register({ db, project, origin: A, numbers: body.numbers });
    db.query('UPDATE flow_counter SET next = 999000000 WHERE project = ?').run(project);

    const answer = IngestNumbers.register({ db, project, origin: B, numbers: body.numbers });
    const bytes = Buffer.byteLength(JSON.stringify({ v: 1, status: 200, ...answer }));

    expect(answer.aliased).toHaveLength(body.numbers.length);
    expect(bytes).toBeLessThanOrEqual(TransportLimits.MAX_REGISTER_ANSWER_BYTES);
  }, 60_000);
});
