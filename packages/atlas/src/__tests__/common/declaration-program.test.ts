import { TypeScriptAPI } from '#src/common/compiler';
import { DeclarationProgram } from '#src/common/declaration-program';
import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'atlas-program-'));

afterAll(async () => {
  await TypeScriptAPI.close();
  rmSync(root, { recursive: true, force: true });
});

const write = (opts: { name: string; text: string }): string => {
  const file = join(root, opts.name);

  writeFileSync(file, opts.text);

  return file;
};

test('one program serves every entry of a run', async () => {
  const first = write({
    name: 'first.d.ts',
    text: 'export declare const a: number;\nexport interface B {}\n',
  });
  const second = write({ name: 'second.d.ts', text: 'export declare function c(): void;\n' });
  const program = await DeclarationProgram.create({ files: [first, second], scope: 'test' });

  const namesOf = async (opts: { file: string }): Promise<string[]> => {
    const { checker, moduleSymbol } = await program.moduleOf({ file: opts.file });
    const symbols = await checker.getExportsOfModule(moduleSymbol);

    return symbols
      .map((symbol) => {
        return symbol.name;
      })
      .sort();
  };

  const actual1 = await namesOf({ file: first });
  expect(actual1).toEqual(['B', 'a']);
  const actual2 = await namesOf({ file: second });
  expect(actual2).toEqual(['c']);
});

test('a missing entry fails before any parsing, naming the file and the fix', async () => {
  await expect(
    DeclarationProgram.create({ files: [join(root, 'absent.d.ts')], scope: 'test' }),
  ).rejects.toThrow(
    '[test] ' + join(root, 'absent.d.ts') + ' does not exist - build the package first',
  );
});

test('a file that is not a module is reported, never read as empty', async () => {
  const script = write({ name: 'script.d.ts', text: 'declare const global: number;\n' });
  const program = await DeclarationProgram.create({ files: [script], scope: 'test' });

  await expect(program.moduleOf({ file: script })).rejects.toThrow(
    `[test] ${script} is not a module`,
  );
});
