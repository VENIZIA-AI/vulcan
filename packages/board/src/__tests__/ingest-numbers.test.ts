import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestNumbers } from '../ingest/numbers.ts';

const folders: string[] = [];

const folder = (): string => {
  const made = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'ingest-'));

  folders.push(made);

  return made;
};

afterAll(() => {
  for (const one of folders) {
    rmSync(one, { recursive: true, force: true });
  }
});

const KEY = 'ACME';
const A = 'aaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbb';
const id = (number: number): string => `VULZ-${KEY}-${number}`;

const server = () => {
  const store = IngestDatabase.open({ folder: folder() });
  const db = store.database();

  return {
    db,
    allocate: (origin: string, key: string) =>
      IngestNumbers.allocate({ db, project: KEY, origin, key }),
    register: (origin: string, numbers: number[]) =>
      IngestNumbers.register({ db, project: KEY, origin, numbers }),
  };
};

describe('the database of a server', () => {
  test('is never in the .agents/local of a project', () => {
    const local = join(folder(), '.agents/local');

    mkdirSync(local, { recursive: true });

    expect(() => IngestDatabase.open({ folder: local })).toThrow('.agents/local');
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

    expect(() => register(B, [1, 999_999_999])).toThrow('999999999');
    expect(db.query('SELECT count(*) AS n FROM ingest_number').get()).toEqual({ n: 1 });
  });

  test('as many numbers as one body holds are one transaction', () => {
    const { register } = server();
    const numbers = Array.from({ length: 20_000 }, (_, index) => index + 1);

    register(A, numbers);

    const moved = register(B, numbers);

    expect(moved.aliased).toHaveLength(20_000);
    expect(moved.aliased[0]).toEqual({ from: id(1), to: id(20_001) });
  });
});
