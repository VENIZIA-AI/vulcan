import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestTokens } from '../ingest/tokens.ts';

const folder = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'ingest-'));

afterAll(() => rmSync(folder, { recursive: true, force: true }));

const A = 'aaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbb';
const store = IngestDatabase.open({ folder });
const db = store.database();

describe('the tokens of a server', () => {
  test('a token is found by what was printed once, and only its hash is stored', () => {
    const { id, token } = IngestTokens.add({ db, projects: ['ACME', 'OTHER'] });

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(IngestTokens.find({ db, token })).toEqual({ id, projects: ['ACME', 'OTHER'] });
    expect(IngestTokens.find({ db, token: `${token}x` })).toBeUndefined();
    expect(JSON.stringify(db.query('SELECT * FROM ingest_token').all())).not.toContain(token);
  });

  test('is bound to the first origin that uses it', () => {
    const { id, token } = IngestTokens.add({ db, projects: ['ACME'] });

    expect(IngestTokens.bind({ db, id, origin: A })).toBe(true);
    expect(IngestTokens.bind({ db, id, origin: A })).toBe(true);
    expect(IngestTokens.bind({ db, id, origin: B })).toBe(false);
    expect(IngestTokens.find({ db, token })).toEqual({ id, projects: ['ACME'], origin: A });
  });

  test('revoked, it is found no more, and the list says so', () => {
    const { id, token } = IngestTokens.add({ db, projects: ['ACME'] });

    expect(IngestTokens.revoke({ db, id })).toBe(true);
    expect(IngestTokens.revoke({ db, id })).toBe(false);
    expect(IngestTokens.revoke({ db, id: 'nope' })).toBe(false);
    expect(IngestTokens.find({ db, token })).toBeUndefined();
    expect(IngestTokens.bind({ db, id, origin: A })).toBe(false);
    expect(IngestTokens.list({ db }).find((one) => one.id === id)?.revoked).toMatch(/^\d{4}-/);
  });

  test.each([[[]], [['acme']], [['A']], [['ACME', 'ACME']]])(
    'the projects %j are refused',
    (projects) => {
      expect(() => IngestTokens.add({ db, projects })).toThrow('project key');
    },
  );
});
