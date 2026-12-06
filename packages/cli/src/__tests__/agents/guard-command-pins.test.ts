import { createHash } from 'node:crypto';
import { describe, expect, test } from 'bun:test';
import { CodexHooks, GuardHook } from '../../agents/index.ts';

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

interface ICodexFile {
  hooks: { PreToolUse: { hooks: { command: string }[] }[] };
}

/**
 * The hash of each hook command, taken from the generators as they stood when the guard runner went in. Codex ties its trust to the hash of the
 * command, so a change here asks every Codex user to trust the hook again, and Antigravity's entry is replaced by key: change them on purpose, with
 * a changelog line, never as a side effect of another edit (the Claude wrapper shares `GuardWrapper` with them).
 */
const PINS = new Map<string, string>([
  ['codex', '7f43c877d339367bd53fabae96790f3aaa907a7d8f31f59f6800f52dbb623fa4'],
  ['antigravity', '83b9e14aaa0904ba3dc13ac763430964e83031aa6b848769d6d6d2b9bb67a1eb'],
  ['codex:.agents/guard', '8bcc2e1d7705e4119d67d3ba9a9f02f41bad9db3a33f92a4ff0cb4196ec1e498'],
  ['antigravity:.agents/guard', '4dd3ac6fd46cecc50373e7ef71bdf4e7525bbd6aa846219d2e78f622fa4a3c81'],
]);

const codexCommand = (opts: { hooksFolder: string | undefined }): string => {
  const merged = CodexHooks.merge({ text: undefined, hooksFolder: opts.hooksFolder });

  if (!merged.ok) {
    throw new Error(merged.reason);
  }

  const file: ICodexFile = JSON.parse(merged.text);

  return file.hooks.PreToolUse[0]?.hooks[0]?.command ?? '';
};

const antigravityEntry = (opts: { hooksFolder: string | undefined }): string => {
  const merged = GuardHook.merge({ text: undefined, hooksFolder: opts.hooksFolder });

  if (!merged.ok) {
    throw new Error(merged.reason);
  }

  return JSON.stringify(JSON.parse(merged.text)['vulcan-guards']);
};

describe('the hook commands of Codex and Antigravity are pinned', () => {
  test.each([undefined, '.agents/guard'])(
    'with agent.hooksFolder %p they are byte-identical to the pin',
    (hooksFolder) => {
      const suffix = hooksFolder === undefined ? '' : `:${hooksFolder}`;

      expect(sha(codexCommand({ hooksFolder })), 'codex').toBe(
        PINS.get(`codex${suffix}`) ?? 'no pin',
      );
      expect(sha(antigravityEntry({ hooksFolder })), 'antigravity').toBe(
        PINS.get(`antigravity${suffix}`) ?? 'no pin',
      );
    },
  );
});
