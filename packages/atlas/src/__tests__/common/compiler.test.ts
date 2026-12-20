import { TypeScriptApi } from '#src/common/compiler';
import { afterEach, expect, test } from 'bun:test';

afterEach(async () => {
  await TypeScriptApi.close();
});

test('two callers of open share one compiler process', async () => {
  const first = await TypeScriptApi.open();
  const second = await TypeScriptApi.open();

  expect(second).toBe(first);
});

test('close then open starts a new process', async () => {
  const first = await TypeScriptApi.open();

  await TypeScriptApi.close();

  const second = await TypeScriptApi.open();

  expect(second).not.toBe(first);
});

test('close with no process open does nothing', async () => {
  await TypeScriptApi.close();
  await TypeScriptApi.close();

  const actual1 = await TypeScriptApi.open();
  expect(actual1).toBeDefined();
});

test('scoped closes a process it opened', async () => {
  const seen: unknown[] = [];

  await TypeScriptApi.scoped({
    task: async (api) => {
      seen.push(api);

      return api.getDefaultFormatCodeSettings();
    },
  });

  const next = await TypeScriptApi.open();

  expect(next).not.toBe(seen[0]);
});

test('scoped leaves a shared process open', async () => {
  const shared = await TypeScriptApi.open();

  await TypeScriptApi.scoped({
    task: async (api) => {
      expect(api).toBe(shared);

      return api.getDefaultFormatCodeSettings();
    },
  });

  const actual2 = await TypeScriptApi.open();
  expect(actual2).toBe(shared);
});

test('scoped leaves a process open when the run called share', async () => {
  TypeScriptApi.share();

  const opened = await TypeScriptApi.scoped({
    task: async (api) => {
      return api;
    },
  });

  const actual3 = await TypeScriptApi.open();
  expect(actual3).toBe(opened);
});

test('parse hands a tree with the statements of the text and releases it', async () => {
  const kinds = await TypeScriptApi.parse({
    fileName: 'sample.ts',
    text: 'export const a = 1;\nexport function b(): void {}\n',
    use: (source) => {
      return source.statements.map((statement) => {
        return statement.kind;
      });
    },
  });

  expect(kinds).toHaveLength(2);
  expect(kinds[0]).not.toBe(kinds[1]);
});
