import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import {
  GitVerdict,
  GuardInput,
  GuardPipeline,
  OutsideVerdict,
  WriteVerdict,
} from '../../hooks/guard-pipeline/index.ts';
import { corpusProject } from '../helpers/guard-corpus.helper.ts';
import { removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const bash = (opts: { command: string; root: string }) => {
  return GuardInput.parse({
    agent: 'claude',
    text: JSON.stringify(
      Object.fromEntries([
        ['tool_name', 'Bash'],
        ['tool_input', { command: opts.command }],
        ['cwd', opts.root],
      ]),
    ),
  });
};

const file = (opts: { path: string; root: string }) => {
  return GuardInput.parse({
    agent: 'claude',
    text: JSON.stringify(
      Object.fromEntries([
        ['tool_name', 'Write'],
        ['tool_input', Object.fromEntries([['file_path', opts.path]])],
        ['cwd', opts.root],
      ]),
    ),
  });
};

const run = (opts: {
  input: ReturnType<typeof GuardInput.parse>;
  root: string;
  env?: Record<string, string>;
}) => {
  return GuardPipeline.run({ input: opts.input, root: opts.root, env: { ...opts.env } });
};

describe('GuardPipeline.run', () => {
  const root = corpusProject({ kind: 'plain' });
  const held = corpusProject({ kind: 'held' });
  const spies: { mockRestore: () => void }[] = [];

  afterEach(() => {
    const pendingSpies = spies.splice(0);

    for (const spy of pendingSpies) {
      spy.mockRestore();
    }
  });

  test('a line no guard speaks for is allowed', async () => {
    const result2 = await run({ input: bash({ command: 'ls -la', root }), root });
    expect(result2).toBeUndefined();
  });

  test('a deny wins over an ask, and asks of two guards join into one reason', async () => {
    const deny = await run({
      input: bash({
        command: 'git push -f origin main; touch /var/tmp/vulcan-pipeline-never',
        root,
      }),
      root,
    });
    const asks = await run({
      input: bash({ command: 'git reset --hard; touch /var/tmp/vulcan-pipeline-never', root }),
      root,
    });

    expect(deny?.decision).toBe('deny');
    expect(deny?.reason).toContain('V-W00-001');
    expect(asks?.decision).toBe('ask');
    expect(asks?.reason).toContain('V-W00-001');
    expect(asks?.reason).toContain('V-B01-001');
  });

  test('where every ask is held each ask is a deny, once', async () => {
    const result = await run({
      input: bash({
        command: 'git reset --hard; touch /var/tmp/vulcan-pipeline-never',
        root: held,
      }),
      root: held,
    });

    expect(result?.decision).toBe('deny');
  });

  test('a file tool is checked by the outside guard only', async () => {
    const write = spyOn(WriteVerdict, 'of');
    const git = spyOn(GitVerdict, 'of');

    spies.push(write, git);

    const result = await run({
      input: file({ path: '/var/tmp/vulcan-pipeline-never', root }),
      root,
    });

    expect(result?.decision).toBe('ask');
    expect(write).not.toHaveBeenCalled();
    expect(git).not.toHaveBeenCalled();
  });

  test('a guard that throws denies a shell call, even a line another guard would allow, and another guard still wins with its deny', async () => {
    spies.push(spyOn(GitVerdict, 'of').mockRejectedValue(new Error('boom')));

    const plain = await run({ input: bash({ command: 'ls', root }), root });
    const both = await run({
      input: bash({
        command: 'kubectl apply -f x.yaml; touch /etc/vulcan-pipeline-never',
        root: held,
      }),
      root: held,
    });

    expect(plain?.decision).toBe('deny');
    expect(plain?.reason).toContain('git: boom');
    expect(both?.decision).toBe('deny');
    expect(both?.reason).toContain('V-W01-002');
  });

  test('a guard that throws on a write asks, and denies where every ask is held', async () => {
    spies.push(
      spyOn(OutsideVerdict, 'of').mockImplementation(() => {
        throw new Error('boom');
      }),
    );

    const asked = await run({ input: file({ path: '/p/a', root }), root });
    const denied = await run({ input: file({ path: '/p/a', root: held }), root: held });

    expect(asked?.decision).toBe('ask');
    expect(denied?.decision).toBe('deny');
  });

  test('a repair line passes when the git guard throws, the writes guard throws, and every guard throws', async () => {
    const guards = [
      spyOn(GitVerdict, 'of'),
      spyOn(WriteVerdict, 'of'),
      spyOn(OutsideVerdict, 'of'),
    ];

    for (const spy of guards) {
      spy.mockImplementation(() => {
        throw new Error('boom');
      });
      spies.push(spy);
    }

    const result3 = await run({ input: bash({ command: 'bun install', root }), root });
    expect(result3).toBeUndefined();
    const more = await run({ input: bash({ command: 'bun install; rm -rf x', root }), root });

    expect(more?.decision).toBe('deny');
  });

  test('an input that could not be read asks, and is denied where every ask is held', async () => {
    const input = GuardInput.parse({ agent: 'claude', text: 'not json' });

    const asked = await run({ input, root });
    const denied = await run({ input, root: held });

    expect(asked?.decision).toBe('ask');
    expect(denied?.decision).toBe('deny');
  });

  test('VULCAN_GUARDS=off silences git and outside, never the writes guard', async () => {
    const env = { VULCAN_GUARDS: 'off' };

    const result4 = await run({
      input: bash({ command: 'git push -f origin main', root }),
      root,
      env,
    });
    expect(result4).toBeUndefined();
    const result5 = await run({
      input: bash({ command: 'touch /var/tmp/vulcan-pipeline-never', root }),
      root,
      env,
    });
    expect(result5).toBeUndefined();
    const result6 = await run({
      input: file({ path: '/var/tmp/vulcan-pipeline-never', root }),
      root,
      env,
    });
    expect(result6).toBeUndefined();
    const deploy = await run({
      input: bash({ command: 'kubectl apply -f x.yaml', root }),
      root,
      env,
    });

    expect(deploy?.reason).toContain('V-W01-002');
  });
});
