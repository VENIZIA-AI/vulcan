import { describe, expect, test } from 'bun:test';
import { GuardInput, GuardTools } from '../../hooks/guard-pipeline/index.ts';

const FILE_PATH = 'file_path';

const NOTEBOOK_PATH = 'notebook_path';

const wire = (opts: { tool: string; input: Record<string, unknown>; cwd?: string }): string => {
  return JSON.stringify(
    Object.fromEntries([
      ['tool_name', opts.tool],
      ['tool_input', opts.input],
      ['cwd', opts.cwd ?? '/p'],
    ]),
  );
};

const calls = (input: ReturnType<typeof GuardInput.parse>) => {
  return input.isReadable ? input.calls : [];
};

describe('GuardInput.parse for Claude and omp', () => {
  test('reads the shell call, the file tools and the notebook path', () => {
    const bash = GuardInput.parse({
      agent: 'claude',
      text: wire({ tool: 'Bash', input: { command: 'ls' } }),
    });
    const write = GuardInput.parse({
      agent: 'claude',
      text: wire({ tool: 'Write', input: { [FILE_PATH]: '/p/a' } }),
    });
    const notebook = GuardInput.parse({
      agent: 'omp',
      text: wire({ tool: 'NotebookEdit', input: { [NOTEBOOK_PATH]: '/p/n.ipynb' } }),
    });

    expect(calls(bash)).toEqual([
      { tool: GuardTools.BASH, command: 'ls', filePath: undefined, cwd: '/p' },
    ]);
    expect(calls(write)[0]?.filePath).toBe('/p/a');
    expect(calls(notebook)[0]).toMatchObject({
      tool: GuardTools.NOTEBOOK_EDIT,
      filePath: '/p/n.ipynb',
    });
  });

  test('reads the shell tool under the names other hosts give it', () => {
    for (const tool of ['Shell', 'shell', 'bash']) {
      expect(
        calls(
          GuardInput.parse({ agent: 'claude', text: wire({ tool, input: { command: 'ls' } }) }),
        )[0]?.tool,
      ).toBe(GuardTools.BASH);
    }
  });

  test('a tool no guard covers has no calls and is readable', () => {
    const input = GuardInput.parse({
      agent: 'claude',
      text: wire({ tool: 'Read', input: { [FILE_PATH]: '/etc/passwd' } }),
    });

    expect(input).toEqual({ isReadable: true, calls: [], cwd: '/p' });
  });

  test('not JSON, empty, no tool, a covered tool with a missing or non-string field are unreadable', () => {
    const texts = [
      'not json',
      '',
      '[]',
      '{}',
      wire({ tool: 'Bash', input: {} }),
      wire({ tool: 'Bash', input: { command: 7 } }),
      wire({ tool: 'Write', input: {} }),
      wire({ tool: 'Edit', input: { [FILE_PATH]: '' } }),
    ];

    for (const text of texts) {
      expect(GuardInput.parse({ agent: 'claude', text }).isReadable, text).toBe(false);
    }
  });
});

describe('GuardInput.parse for Antigravity', () => {
  const event = (opts: { name: string; args: Record<string, unknown> }): string => {
    return JSON.stringify({ toolCall: opts, workspacePaths: ['/p'] });
  };

  test('maps the 1.5 and the 1.4 tools and reads Path, TargetFile, CommandLine and the workspace', () => {
    const run = GuardInput.parse({
      agent: 'antigravity',
      text: event({ name: 'run_command', args: { CommandLine: 'ls' } }),
    });
    const write = GuardInput.parse({
      agent: 'antigravity',
      text: event({ name: 'write_file', args: { Path: '/p/a' } }),
    });
    const edit = GuardInput.parse({
      agent: 'antigravity',
      text: event({ name: 'edit_file', args: { Path: '/p/a', Edits: [] } }),
    });
    const old = GuardInput.parse({
      agent: 'antigravity',
      text: event({ name: 'replace_file_content', args: { TargetFile: '/p/a' } }),
    });

    expect(calls(run)[0]).toMatchObject({ tool: GuardTools.BASH, command: 'ls', cwd: '/p' });
    expect(calls(write)[0]).toMatchObject({ tool: GuardTools.WRITE, filePath: '/p/a' });
    expect(calls(edit)[0]?.tool).toBe(GuardTools.EDIT);
    expect(calls(old)[0]).toMatchObject({ tool: GuardTools.EDIT, filePath: '/p/a' });
  });

  test('a tool no guard covers is no call; a covered one with no Path or CommandLine is unreadable', () => {
    expect(
      GuardInput.parse({
        agent: 'antigravity',
        text: event({ name: 'read_file', args: { Path: '/etc/passwd' } }),
      }),
    ).toMatchObject({ isReadable: true, calls: [] });

    for (const [name, args] of [
      ['write_file', { Content: 'x' }],
      ['edit_file', {}],
      ['run_command', { WaitMsBeforeAsync: 1 }],
    ] as const) {
      expect(
        GuardInput.parse({ agent: 'antigravity', text: event({ name, args }) }).isReadable,
        name,
      ).toBe(false);
    }
  });
});

describe('GuardInput.parse for Codex', () => {
  test('reads Bash, and an apply_patch file by file: Add is a write, the others are edits', () => {
    const patch =
      '*** Begin Patch\n*** Add File: a.txt\n+x\n*** Update File: b.txt\n@@\n*** Delete File: c.txt\n*** End Patch';
    const input = GuardInput.parse({
      agent: 'codex',
      text: wire({ tool: 'apply_patch', input: { command: patch }, cwd: '/p' }),
    });

    expect(
      calls(input).map((call) => {
        return [call.tool, call.filePath];
      }),
    ).toEqual([
      [GuardTools.WRITE, '/p/a.txt'],
      [GuardTools.EDIT, '/p/b.txt'],
      [GuardTools.EDIT, '/p/c.txt'],
    ]);
    expect(
      calls(
        GuardInput.parse({
          agent: 'codex',
          text: wire({ tool: 'Bash', input: { command: 'ls' } }),
        }),
      )[0]?.tool,
    ).toBe(GuardTools.BASH);
  });

  test('an apply_patch with no file it recognises (CRLF headers, an unknown header) is unreadable, not allowed', () => {
    const crlf = '*** Begin Patch\r\n*** Add File: a.txt\r\n+x\r\n*** End Patch';
    const unknown = '*** Begin Patch\n*** Rename File: a.txt\n*** End Patch';

    for (const patch of [crlf, unknown, '']) {
      expect(
        GuardInput.parse({
          agent: 'codex',
          text: wire({ tool: 'apply_patch', input: { command: patch } }),
        }).isReadable,
        patch,
      ).toBe(false);
    }
  });

  test('another Codex tool is no call', () => {
    expect(
      GuardInput.parse({ agent: 'codex', text: wire({ tool: 'update_plan', input: {} }) }),
    ).toMatchObject({ isReadable: true, calls: [] });
  });
});
