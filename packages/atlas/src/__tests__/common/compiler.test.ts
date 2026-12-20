import { TypeScriptAPI } from '#src/common/compiler';
import { afterEach, expect, test } from 'bun:test';

afterEach(async () => {
  await TypeScriptAPI.close();
});

test('two callers of open share one compiler process', async () => {
  const first = await TypeScriptAPI.open();
  const second = await TypeScriptAPI.open();

  expect(second).toBe(first);
});

test('close then open starts a new process', async () => {
  const first = await TypeScriptAPI.open();

  await TypeScriptAPI.close();

  const second = await TypeScriptAPI.open();

  expect(second).not.toBe(first);
});

test('close with no process open does nothing', async () => {
  await TypeScriptAPI.close();
  await TypeScriptAPI.close();

  const actual1 = await TypeScriptAPI.open();
  expect(actual1).toBeDefined();
});

test('scoped closes a process it opened', async () => {
  const seen: unknown[] = [];

  await TypeScriptAPI.scoped({
    task: async (api) => {
      seen.push(api);

      return api.getDefaultFormatCodeSettings();
    },
  });

  const next = await TypeScriptAPI.open();

  expect(next).not.toBe(seen[0]);
});

test('scoped tasks that overlap use one process, closed when the last one ends', async () => {
  const seen: unknown[] = [];

  const task = async (api: Parameters<Parameters<typeof TypeScriptAPI.scoped>[0]['task']>[0]) => {
    seen.push(api);

    await api.getDefaultFormatCodeSettings();
  };

  await Promise.all([TypeScriptAPI.scoped({ task }), TypeScriptAPI.scoped({ task })]);

  const next = await TypeScriptAPI.open();

  expect(seen[0]).toBe(seen[1]);
  expect(next).not.toBe(seen[0]);
});

test('scoped closes the process when its task throws', async () => {
  const seen: unknown[] = [];

  await expect(
    TypeScriptAPI.scoped({
      task: async (api) => {
        seen.push(api);
        await api.getDefaultFormatCodeSettings();

        throw new Error('task failed');
      },
    }),
  ).rejects.toThrow('task failed');

  const next = await TypeScriptAPI.open();

  expect(next).not.toBe(seen[0]);
});

test('scoped leaves a process open when the run called share', async () => {
  TypeScriptAPI.share();

  const opened = await TypeScriptAPI.scoped({
    task: async (api) => {
      return api;
    },
  });

  const actual3 = await TypeScriptAPI.open();
  expect(actual3).toBe(opened);
});

test('parse hands a tree with the statements of the text and releases it', async () => {
  const kinds = await TypeScriptAPI.parse({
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
