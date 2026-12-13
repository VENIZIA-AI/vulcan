import { afterAll, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import { PublishCondition } from '../../checks/publish-condition.ts';

const WORKFLOW = join(
  import.meta.dir,
  '..',
  '..',
  '..',
  '.github',
  'workflows',
  'package-release.yml',
);
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

interface IWorkflowStep {
  name?: string;
  if?: string;
  run?: string;
  uses?: string;
  with?: Record<string, unknown>;
  continueOnError?: boolean;
  env?: Record<string, unknown>;
}

const isRecord = (opts: { value: unknown }): opts is { value: Record<string, unknown> } =>
  typeof opts.value === 'object' && opts.value !== null && !Array.isArray(opts.value);

const toText = (opts: { value: unknown }): string | undefined =>
  typeof opts.value === 'string' ? opts.value : undefined;

/** One job of the workflow as plain data; the YAML is data until it has the shape. */
const readJob = (opts: { name: string }): Record<string, unknown> => {
  const workflow = { value: Bun.YAML.parse(readFileSync(WORKFLOW, 'utf8')) };
  const jobs = { value: isRecord(workflow) ? workflow.value.jobs : undefined };
  const job = { value: isRecord(jobs) ? jobs.value[opts.name] : undefined };

  if (!isRecord(job)) {
    throw new Error(`[readJob] ${WORKFLOW} has no job '${opts.name}'`);
  }

  return job.value;
};

/** The publish job's steps, read through type checks. */
const readSteps = (): IWorkflowStep[] => {
  const steps = readJob({ name: 'publish' }).steps;

  if (!Array.isArray(steps)) {
    throw new Error(`[readSteps] ${WORKFLOW} has no jobs.publish.steps list`);
  }

  return steps.flatMap((value) => {
    const step = { value };

    if (!isRecord(step)) {
      return [];
    }

    const env = { value: step.value.env };
    const given = { value: step.value.with };

    return [
      {
        name: toText({ value: step.value.name }),
        if: toText({ value: step.value.if }),
        run: toText({ value: step.value.run }),
        uses: toText({ value: step.value.uses }),
        with: isRecord(given) ? given.value : undefined,
        continueOnError: step.value['continue-on-error'] === true,
        env: isRecord(env) ? env.value : undefined,
      },
    ];
  });
};

const findStep = (opts: { name: string }): IWorkflowStep => {
  const step = readSteps().find((candidate) => candidate.name === opts.name);

  if (step?.run === undefined) {
    throw new Error(`[findStep] no step '${opts.name}' with a run script in ${WORKFLOW}`);
  }

  return step;
};

const run = (opts: { cmd: string[]; cwd: string; env?: Record<string, string> }) => {
  const result = SpawnUtility.spawnSyncBounded({
    cmd: opts.cmd,
    cwd: opts.cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'ci',
      GIT_AUTHOR_EMAIL: 'ci@example.dev',
      GIT_COMMITTER_NAME: 'ci',
      GIT_COMMITTER_EMAIL: 'ci@example.dev',
      ...opts.env,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });

  return {
    code: result.exitCode ?? 1,
    output: `${result.stdout.toString()}${result.stderr.toString()}`,
  };
};

const git = (opts: { args: string[]; cwd: string }): string => {
  const result = run({ cmd: ['git', ...opts.args], cwd: opts.cwd });

  if (result.code !== 0) {
    throw new Error(`[git] ${opts.args.join(' ')} | ${result.output}`);
  }

  return result.output.trim();
};

const writeFile = (opts: { path: string; text: string }): void => {
  mkdirSync(dirname(opts.path), { recursive: true });
  writeFileSync(opts.path, opts.text);
};

/** A bare `origin` with a develop branch, and the runner's checkout of it. */
const createRemote = (): { root: string; checkout: string } => {
  const root = mkdtempSync(join(tmpdir(), 'release-workflow-'));
  const origin = join(root, 'origin.git');
  const checkout = join(root, 'checkout');

  roots.push(root);
  git({
    args: ['init', '--quiet', '--bare', '--initial-branch=develop', origin],
    cwd: root,
  });
  git({ args: ['clone', '--quiet', origin, checkout], cwd: root });
  writeFile({
    path: join(checkout, 'packages', 'cli', 'package.json'),
    text: '{ "version": "0.1.0" }\n',
  });
  writeFile({ path: join(checkout, 'bun.lock'), text: '{}\n' });
  git({ args: ['add', '.'], cwd: checkout });
  git({ args: ['commit', '--quiet', '-m', 'seed'], cwd: checkout });
  git({ args: ['push', '--quiet', 'origin', 'HEAD:develop'], cwd: checkout });

  return { root, checkout };
};

/** Runs steps in order the way Actions does: bash -eo pipefail, GITHUB_ENV carried between steps. */
const runSteps = (opts: { names: string[]; cwd: string; env: Record<string, string> }) => {
  const githubEnv = join(opts.cwd, '..', 'github-env');
  const env: Record<string, string> = { ...opts.env, GITHUB_ENV: githubEnv };
  let output = '';

  writeFileSync(githubEnv, '');

  for (const name of opts.names) {
    const result = run({
      cmd: ['bash', '--noprofile', '--norc', '-eo', 'pipefail', '-c', findStep({ name }).run ?? ''],
      cwd: opts.cwd,
      env,
    });

    output += result.output;

    for (const line of readFileSync(githubEnv, 'utf8').split('\n').filter(Boolean)) {
      const separator = line.indexOf('=');

      env[line.slice(0, separator)] = line.slice(separator + 1);
    }

    if (result.code !== 0) {
      return { code: result.code, output, env };
    }
  }

  return { code: 0, output, env };
};

const RELEASE_ENV = {
  BUMP: 'preminor',
  NEW_VERSION: '0.2.0',
  TAG_NAME: 'v0.2.0',
  RELEASE_ISSUE: '',
  TARGET_BRANCH: 'develop',
};
const RELEASE_STEPS = ['Commit release', 'Push release', 'Create tag'];

describe('package-release.yml: tagging', () => {
  test('develop moving during the run: the tag goes on the release commit as built, not on the rebase', () => {
    const { root, checkout } = createRemote();
    const other = join(root, 'other');

    writeFile({
      path: join(checkout, 'packages', 'cli', 'package.json'),
      text: '{ "version": "0.2.0" }\n',
    });
    git({ args: ['clone', '--quiet', join(root, 'origin.git'), other], cwd: root });
    writeFile({ path: join(other, 'newer.txt'), text: 'merged mid-run\n' });
    git({ args: ['add', '.'], cwd: other });
    git({ args: ['commit', '--quiet', '-m', 'newer merge'], cwd: other });
    git({ args: ['push', '--quiet', 'origin', 'HEAD:develop'], cwd: other });

    const result = runSteps({ names: RELEASE_STEPS, cwd: checkout, env: RELEASE_ENV });

    expect(result.code, result.output).toBe(0);
    git({ args: ['fetch', '--quiet', '--tags', 'origin'], cwd: other });

    const tagged = git({ args: ['rev-parse', 'v0.2.0^{commit}'], cwd: other });

    expect(tagged).toBe(result.env.RELEASE_SHA);
    expect(git({ args: ['ls-tree', '--name-only', tagged], cwd: other })).not.toContain(
      'newer.txt',
    );
    expect(git({ args: ['log', '-1', '--format=%s', 'origin/develop'], cwd: other })).toBe(
      'chore(release): v0.2.0 [preminor]',
    );
  });

  test('a bump none retry after a finished run finds the tag at the release commit and skips it', () => {
    const { checkout } = createRemote();

    git({ args: ['tag', '-a', 'v0.1.0', '-m', 'VULCAN 0.1.0'], cwd: checkout });
    git({ args: ['push', '--quiet', 'origin', 'v0.1.0'], cwd: checkout });

    const result = runSteps({
      names: ['Create tag'],
      cwd: checkout,
      env: { BUMP: 'none', NEW_VERSION: '0.1.0', TAG_NAME: 'v0.1.0' },
    });

    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain('tag: v0.1.0 is already on origin');
    expect(result.env.IS_TAGGED).toBe('true');
  });

  test('a tag on origin at a commit of ANOTHER version stops the run, and is not reported as missing', () => {
    const { checkout } = createRemote();

    writeFile({
      path: join(checkout, 'packages', 'cli', 'package.json'),
      text: '{ "version": "0.0.9" }\n',
    });
    git({ args: ['commit', '--quiet', '-am', 'an older version'], cwd: checkout });
    git({ args: ['tag', '-a', 'v0.1.0', '-m', 'VULCAN 0.1.0'], cwd: checkout });
    git({ args: ['push', '--quiet', 'origin', 'v0.1.0'], cwd: checkout });
    git({ args: ['commit', '--quiet', '--allow-empty', '-m', 'later'], cwd: checkout });

    const result = runSteps({
      names: ['Create tag'],
      cwd: checkout,
      env: { BUMP: 'none', NEW_VERSION: '0.1.0', TAG_NAME: 'v0.1.0' },
    });

    expect(result.code).not.toBe(0);
    expect(result.output).toContain('ERROR | v0.1.0 is already on origin at');
    expect(result.env.TAG_CONFLICT).toBeDefined();
    expect(findStep({ name: 'Report - tag missing' }).if).toContain("env.TAG_CONFLICT == ''");
  });

  test('a bump none run on a develop that moved on accepts the tag of the same version, and skips it', () => {
    const { checkout } = createRemote();

    git({ args: ['tag', '-a', 'v0.1.0', '-m', 'VULCAN 0.1.0'], cwd: checkout });
    git({ args: ['push', '--quiet', 'origin', 'v0.1.0'], cwd: checkout });
    git({ args: ['commit', '--quiet', '--allow-empty', '-m', 'later'], cwd: checkout });

    const result = runSteps({
      names: ['Create tag'],
      cwd: checkout,
      env: { BUMP: 'none', NEW_VERSION: '0.1.0', TAG_NAME: 'v0.1.0' },
    });

    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain('tag: v0.1.0 is already on origin');
    expect(result.output).toContain('is version 0.1.0');
    expect(result.env.IS_TAGGED).toBe('true');
    expect(result.env.TAG_CONFLICT).toBeUndefined();
  });

  test('a release that committed (bump patch) never accepts a tag at another commit', () => {
    const { checkout } = createRemote();

    git({ args: ['tag', '-a', 'v0.1.0', '-m', 'VULCAN 0.1.0'], cwd: checkout });
    git({ args: ['push', '--quiet', 'origin', 'v0.1.0'], cwd: checkout });
    git({ args: ['commit', '--quiet', '--allow-empty', '-m', 'later'], cwd: checkout });

    const result = runSteps({
      names: ['Create tag'],
      cwd: checkout,
      env: {
        BUMP: 'patch',
        NEW_VERSION: '0.1.0',
        TAG_NAME: 'v0.1.0',
        RELEASE_SHA: git({ args: ['rev-parse', 'HEAD'], cwd: checkout }),
      },
    });

    expect(result.code).not.toBe(0);
    expect(result.env.TAG_CONFLICT).toBeDefined();
  });
});

describe('package-release.yml: the next dist-tag', () => {
  const STEP = 'Keep next at or above latest';
  const stepNames = (): string[] =>
    readSteps().flatMap((step) => (step.name === undefined ? [] : [step.name]));

  test('a step moves next up to latest for every package in the train', () => {
    const step = findStep({ name: STEP });

    expect(step.run).toContain('bun scripts/release/next-tag.ts');
    expect(step.run).toContain('--published "$NEW_VERSION"');
    expect(step.run).toContain('--tag "$NPM_TAG"');
    expect(step.run).toContain('$PUBLISH_ORDER');
  });

  test('it runs after the publish and before the release is recorded in git', () => {
    const names = stepNames();

    expect(names.indexOf(STEP)).toBeGreaterThan(names.indexOf('Publish to NPM'));
    expect(names.indexOf(STEP)).toBeLessThan(names.indexOf('Commit release'));
  });

  test('bump none runs it too, so a dispatch with no publish heals the tags', () => {
    const step = findStep({ name: STEP });

    expect(step.if).toBeUndefined();
  });

  test("it holds no token: over trusted publishing the job's own identity lets it move a dist-tag", () => {
    expect(Object.keys(findStep({ name: STEP }).env ?? {})).not.toContain('NODE_AUTH_TOKEN');
    expect(findStep({ name: STEP }).run).not.toContain('secrets.');
  });
});

describe('package-release.yml: the wiki is rebuilt after a release', () => {
  const docs = (): Record<string, unknown> => readJob({ name: 'docs' });
  const stepsOfDocs = (): Record<string, unknown>[] => {
    const { steps } = docs();

    return Array.isArray(steps)
      ? steps.flatMap((value) => {
          const step = { value };

          return isRecord(step) ? [step.value] : [];
        })
      : [];
  };

  test('a job of its own starts the docs run on develop, after publish', () => {
    const [step] = stepsOfDocs();

    expect(stepsOfDocs()).toHaveLength(1);
    expect(toText({ value: step?.run })).toBe('gh workflow run deploy-docs.yml --ref develop');
    expect(docs().needs).toEqual(['plan', 'publish']);
  });

  test('it runs once the tag is pushed (a stable also once main is merged back) and cannot fail a release', () => {
    const condition = toText({ value: docs().if }) ?? '';

    expect(condition).toContain("needs.publish.outputs.tagged == 'true'");
    expect(condition).toContain("needs.plan.outputs.kind == 'prerelease'");
    expect(condition).toContain("needs.publish.outputs.merged_back == 'true'");
    expect(docs()['continue-on-error']).toBe(true);
    expect(typeof docs()['timeout-minutes']).toBe('number');
  });

  test('it has no checkout, no install, no secret and no environment: the Actions token and the repository only', () => {
    const [step] = stepsOfDocs();
    const env = { value: step?.env };

    expect(JSON.stringify(stepsOfDocs())).not.toContain('checkout');
    expect(JSON.stringify(stepsOfDocs())).not.toContain('secrets.');
    expect(Object.keys(isRecord(env) ? env.value : {}).sort()).toEqual(['GH_REPO', 'GH_TOKEN']);
    expect(docs().environment).toBeUndefined();
  });

  test('publish says whether the tag is pushed and the merge back done, and holds no actions permission', () => {
    const outputs = { value: readJob({ name: 'publish' }).outputs };

    expect(isRecord(outputs) ? Object.keys(outputs.value).sort() : []).toEqual([
      'merged_back',
      'tagged',
    ]);
    const permissions = { value: readJob({ name: 'publish' }).permissions };

    expect(isRecord(permissions) ? permissions.value.actions : undefined).toBeUndefined();
    expect(findStep({ name: 'Record what was pushed' }).if).toBe('always()');
  });

  test('actions: write is on the docs job only', () => {
    for (const name of ['plan', 'test', 'approve', 'publish']) {
      const permissions = { value: readJob({ name }).permissions };

      expect(isRecord(permissions) ? permissions.value.actions : undefined).toBeUndefined();
    }
  });
});

describe('package-release.yml: the atlas index of the release', () => {
  const STEP = 'Publish the atlas index of the release';
  const stepNames = (): string[] =>
    readSteps().flatMap((step) => (step.name === undefined ? [] : [step.name]));
  const stepNamed = (): IWorkflowStep => {
    const step = readSteps().find((candidate) => candidate.name === STEP);

    if (step === undefined) {
      throw new Error(`[stepNamed] no step '${STEP}' in ${WORKFLOW}`);
    }

    return step;
  };

  test('the pair of the tag commit is published by the local action, with the tag as the ref', () => {
    const step = stepNamed();

    expect(step.uses).toBe('./.github/actions/atlas-index');
    expect(step.with?.['ref']).toBe('${{ env.TAG_NAME }}');
  });

  test('it runs after the tag is pushed: the release pushes with the Actions token, which starts no workflow of its own', () => {
    expect(stepNames().indexOf(STEP)).toBeGreaterThan(stepNames().indexOf('Create tag'));
  });

  test('it cannot fail a release that has already published: continue-on-error', () => {
    expect(stepNamed().continueOnError).toBe(true);
  });

  test('the signing key reaches the step as an Actions secret, nowhere else', () => {
    expect(stepNamed().env?.['ATLAS_INDEX_KEY']).toBe('${{ secrets.ATLAS_INDEX_KEY }}');
    expect(readFileSync(WORKFLOW, 'utf8').match(/secrets\.ATLAS_INDEX_KEY/g)).toHaveLength(1);
  });

  test('the job can write contents: the pair goes up as an asset of a release', () => {
    const permissions = { value: readJob({ name: 'publish' }).permissions };

    expect(isRecord(permissions) ? permissions.value.contents : undefined).toBe('write');
  });
});

const manifestText = (opts: { version: string }): string =>
  `${JSON.stringify({ name: 'x', version: opts.version }, null, 2)}\n`;

/**
 * An origin the way a stable run meets it: `main` is the Sync's state (0.1.0-0), `develop` has published a
 * prerelease since (0.1.0-1), and the runner has `main` checked out with the merge-back script in it.
 */
const createStableRemote = (): { root: string; checkout: string; origin: string } => {
  const root = mkdtempSync(join(tmpdir(), 'release-workflow-stable-'));
  const origin = join(root, 'origin.git');
  const checkout = join(root, 'checkout');

  roots.push(root);
  git({
    args: ['init', '--quiet', '--bare', '--initial-branch=main', origin],
    cwd: root,
  });
  git({ args: ['clone', '--quiet', origin, checkout], cwd: root });
  writeFile({
    path: join(checkout, 'packages', 'cli', 'package.json'),
    text: manifestText({ version: '0.1.0-0' }),
  });
  writeFile({ path: join(checkout, 'bun.lock'), text: '{}\n' });
  writeFile({ path: join(checkout, 'shared.txt'), text: 'one\n' });
  writeFile({
    path: join(checkout, 'scripts', 'release', 'merge-back.ts'),
    text: readFileSync(join(import.meta.dir, '..', 'merge-back.ts'), 'utf8'),
  });
  git({ args: ['add', '.'], cwd: checkout });
  git({ args: ['commit', '--quiet', '-m', 'sync'], cwd: checkout });
  git({ args: ['push', '--quiet', 'origin', 'HEAD:main'], cwd: checkout });
  git({ args: ['checkout', '--quiet', '-b', 'develop'], cwd: checkout });
  writeFile({
    path: join(checkout, 'packages', 'cli', 'package.json'),
    text: manifestText({ version: '0.1.0-1' }),
  });
  git({
    args: ['commit', '--quiet', '-am', 'chore(release): v0.1.0-1 [prerelease]'],
    cwd: checkout,
  });
  git({ args: ['push', '--quiet', 'origin', 'HEAD:develop'], cwd: checkout });
  git({ args: ['checkout', '--quiet', 'main'], cwd: checkout });

  return { root, checkout, origin };
};

const STABLE_ENV = {
  BUMP: 'patch',
  NEW_VERSION: '0.1.0',
  TAG_NAME: 'vulcan-v0.1.0',
  RELEASE_ISSUE: '',
  TARGET_BRANCH: 'main',
};
const STABLE_STEPS = [
  'Commit release',
  'Push release',
  'Create tag',
  'Merge main back into develop',
];

describe('package-release.yml: a stable', () => {
  const GUARD = 'Refuse a stable when a branch moved since the plan';

  const guard = (opts: { checkout: string; sha: string; developSha: string }) =>
    runSteps({
      names: [GUARD],
      cwd: opts.checkout,
      env: { GITHUB_SHA: opts.sha, PLAN_DEVELOP_SHA: opts.developSha },
    });

  test('runs when main is where the dispatch left it and develop is where the plan saw it', () => {
    const { checkout } = createStableRemote();
    const result = guard({
      checkout,
      sha: git({ args: ['rev-parse', 'origin/main'], cwd: checkout }),
      developSha: git({ args: ['rev-parse', 'origin/develop'], cwd: checkout }),
    });

    expect(result.code, result.output).toBe(0);
  });

  test('stops before anything is published when main moved', () => {
    const { checkout } = createStableRemote();
    const result = guard({
      checkout,
      sha: '0000000000000000000000000000000000000000',
      developSha: git({ args: ['rev-parse', 'origin/develop'], cwd: checkout }),
    });

    expect(result.code).toBe(1);
    expect(result.output).toContain('main moved');
  });

  test('stops before anything is published when develop moved since the plan tested the merge', () => {
    const { root, checkout, origin } = createStableRemote();
    const other = join(root, 'other');
    const planned = git({ args: ['rev-parse', 'origin/develop'], cwd: checkout });

    git({ args: ['clone', '--quiet', '--branch', 'develop', origin, other], cwd: root });
    writeFile({ path: join(other, 'newer.txt'), text: 'a prerelease after the plan\n' });
    git({ args: ['add', '.'], cwd: other });
    git({ args: ['commit', '--quiet', '-m', 'develop moved'], cwd: other });
    git({ args: ['push', '--quiet', 'origin', 'HEAD:develop'], cwd: other });

    const result = guard({
      checkout,
      sha: git({ args: ['rev-parse', 'origin/main'], cwd: checkout }),
      developSha: planned,
    });

    expect(result.code).toBe(1);
    expect(result.output).toContain('develop moved');
  });

  test('the release commit goes to main, the tag on it, and main is merged back into develop with the stable version', () => {
    const { root, checkout, origin } = createStableRemote();
    const verify = join(root, 'verify');

    writeFile({
      path: join(checkout, 'packages', 'cli', 'package.json'),
      text: manifestText({ version: '0.1.0' }),
    });

    const result = runSteps({
      names: STABLE_STEPS,
      cwd: checkout,
      env: { ...STABLE_ENV, RUNNER_TEMP: root },
    });

    expect(result.code, result.output).toBe(0);
    expect(result.env.IS_MERGED_BACK).toBe('true');
    git({ args: ['clone', '--quiet', origin, verify], cwd: root });
    git({ args: ['fetch', '--quiet', '--tags', 'origin'], cwd: verify });

    const tagged = git({ args: ['rev-parse', 'vulcan-v0.1.0^{commit}'], cwd: verify });

    expect(git({ args: ['log', '-1', '--format=%s', 'origin/main'], cwd: verify })).toBe(
      'chore(release): v0.1.0 [patch]',
    );
    expect(tagged).toBe(git({ args: ['rev-parse', 'origin/main'], cwd: verify }));
    expect(
      git({ args: ['merge-base', '--is-ancestor', tagged, 'origin/develop'], cwd: verify }),
    ).toBe('');
    expect(
      git({ args: ['log', '-1', '--format=%P', 'origin/develop'], cwd: verify }).split(' '),
    ).toHaveLength(2);
    expect(
      JSON.parse(git({ args: ['show', 'origin/develop:packages/cli/package.json'], cwd: verify }))
        .version,
    ).toBe('0.1.0');
    expect(git({ args: ['rev-parse', 'HEAD'], cwd: checkout })).toBe(result.env.RELEASE_SHA);
  });

  test('a second run of the merge back finds develop holding the release and skips it', () => {
    const { root, checkout } = createStableRemote();

    writeFile({
      path: join(checkout, 'packages', 'cli', 'package.json'),
      text: manifestText({ version: '0.1.0' }),
    });

    const first = runSteps({
      names: STABLE_STEPS,
      cwd: checkout,
      env: { ...STABLE_ENV, RUNNER_TEMP: root },
    });

    expect(first.code, first.output).toBe(0);

    const again = runSteps({
      names: ['Merge main back into develop'],
      cwd: checkout,
      env: { ...STABLE_ENV, RUNNER_TEMP: root, RELEASE_SHA: first.env.RELEASE_SHA },
    });

    expect(again.code, again.output).toBe(0);
    expect(again.output).toContain('already holds');
  });

  test('a conflict that is more than a version stops the merge back, leaves develop as it was and does not set the flag', () => {
    const { root, checkout, origin } = createStableRemote();
    const other = join(root, 'other');

    git({ args: ['clone', '--quiet', '--branch', 'develop', origin, other], cwd: root });
    writeFile({ path: join(other, 'shared.txt'), text: 'develop edit\n' });
    git({ args: ['commit', '--quiet', '-am', 'develop edits shared'], cwd: other });
    git({ args: ['push', '--quiet', 'origin', 'HEAD:develop'], cwd: other });
    writeFile({ path: join(checkout, 'shared.txt'), text: 'main edit\n' });
    git({ args: ['commit', '--quiet', '-am', 'main edits shared'], cwd: checkout });
    git({ args: ['push', '--quiet', 'origin', 'HEAD:main'], cwd: checkout });
    writeFile({
      path: join(checkout, 'packages', 'cli', 'package.json'),
      text: manifestText({ version: '0.1.0' }),
    });

    const before = git({ args: ['rev-parse', 'develop'], cwd: other });
    const result = runSteps({
      names: STABLE_STEPS,
      cwd: checkout,
      env: { ...STABLE_ENV, RUNNER_TEMP: root },
    });

    expect(result.code).not.toBe(0);
    expect(result.output).toContain('shared.txt');
    expect(result.env.IS_MERGED_BACK).toBeUndefined();
    git({ args: ['fetch', '--quiet', 'origin'], cwd: other });
    expect(git({ args: ['rev-parse', 'origin/develop'], cwd: other })).toBe(before);
  });
});

describe('package-release.yml: where the release commit goes', () => {
  test('a stable goes to main and a prerelease to develop', () => {
    const env = { value: readJob({ name: 'publish' }).env };
    const target = isRecord(env) ? toText({ value: env.value.TARGET_BRANCH }) : undefined;

    expect(target).toBe("${{ needs.plan.outputs.kind == 'stable' && 'main' || 'develop' }}");
  });
});

describe('package-release.yml: the job graph', () => {
  const textOf = (opts: { value: unknown }): string => toText(opts) ?? '';
  const needsOf = (opts: { name: string }): string[] => {
    const { needs } = readJob(opts);

    if (typeof needs === 'string') {
      return [needs];
    }

    return Array.isArray(needs) ? needs.map((value) => textOf({ value })) : [];
  };
  const environmentOf = (opts: { name: string }): string | undefined =>
    toText({ value: readJob(opts).environment });
  const permissionsOf = (opts: { name: string }): Record<string, unknown> | undefined => {
    const permissions = { value: readJob(opts).permissions };

    return isRecord(permissions) ? permissions.value : undefined;
  };

  test('five jobs: plan, then the gates, then the approval of a stable, then the publish, then the docs run', () => {
    const workflow = { value: Bun.YAML.parse(readFileSync(WORKFLOW, 'utf8')) };
    const jobs = { value: isRecord(workflow) ? workflow.value.jobs : undefined };

    expect(isRecord(jobs) ? Object.keys(jobs.value) : []).toEqual([
      'plan',
      'test',
      'approve',
      'publish',
      'docs',
    ]);
    expect(needsOf({ name: 'test' })).toEqual(['plan']);
    expect(needsOf({ name: 'approve' })).toEqual(['plan', 'test']);
    expect(needsOf({ name: 'publish' })).toEqual(['plan', 'test', 'approve']);
    expect(needsOf({ name: 'docs' })).toEqual(['plan', 'publish']);
  });

  test('no job is skipped by a ref guard of its own: the plan refuses a wrong ref loudly instead', () => {
    expect(readFileSync(WORKFLOW, 'utf8')).not.toContain("github.ref == 'refs/heads/develop'");
    expect(readJob({ name: 'plan' }).if).toBeUndefined();
    expect(readJob({ name: 'test' }).if).toBeUndefined();
  });

  test('the plan job names no environment, reads only, and hands the version, the kind and the dist-tag on', () => {
    const outputs = { value: readJob({ name: 'plan' }).outputs };

    expect(environmentOf({ name: 'plan' })).toBeUndefined();
    expect(permissionsOf({ name: 'plan' })).toEqual({ contents: 'read' });
    expect(isRecord(outputs) ? Object.keys(outputs.value) : []).toEqual([
      'version',
      'kind',
      'npm_tag',
      'develop_sha',
      'changelog_base',
    ]);
  });

  test('a stable dates its version folder before the release commit, and the commit adds that file', () => {
    const text = readFileSync(
      join(import.meta.dir, '..', '..', '..', '.github', 'workflows', 'package-release.yml'),
      'utf8',
    );
    const stamp = text.indexOf('stamp-release.ts');
    const commit = text.indexOf('git commit -m "$SUBJECT"');

    expect(stamp).toBeGreaterThan(0);
    expect(commit).toBeGreaterThan(stamp);
    expect(text).toContain('git add -- "$STAMPED_LOG"');
    expect(text).toContain("needs.plan.outputs.kind == 'stable' && env.BUMP != 'none'");
  });

  test('the gates job runs the history check of a stable against the previous stable tag', () => {
    const text = readFileSync(
      join(import.meta.dir, '..', '..', '..', '.github', 'workflows', 'package-release.yml'),
      'utf8',
    );

    expect(text).toContain('vulcan check changelog --history --base "$CHANGELOG_BASE"');
  });

  test('the environments: the stable approval is release-approval, the publish identity is npm-release, the rest have none', () => {
    expect(environmentOf({ name: 'approve' })).toBe('release-approval');
    expect(environmentOf({ name: 'publish' })).toBe('npm-release');
    expect(environmentOf({ name: 'test' })).toBeUndefined();
    expect(environmentOf({ name: 'plan' })).toBeUndefined();
  });

  test('only publish can write and only publish holds id-token', () => {
    expect(permissionsOf({ name: 'publish' })).toEqual({ contents: 'write', 'id-token': 'write' });
    expect(permissionsOf({ name: 'docs' })).toEqual({ actions: 'write' });
    expect(permissionsOf({ name: 'approve' })).toEqual({});
    expect(permissionsOf({ name: 'plan' })).toEqual({ contents: 'read' });
    expect(permissionsOf({ name: 'test' })).toBeUndefined();
  });

  test('approve exists for a stable only, and runs nothing but an echo', () => {
    const { steps } = readJob({ name: 'approve' });
    const first = { value: Array.isArray(steps) ? steps[0] : undefined };

    expect(textOf({ value: readJob({ name: 'approve' }).if })).toBe(
      "${{ needs.plan.outputs.kind == 'stable' }}",
    );
    expect(textOf({ value: readJob({ name: 'approve' }).name })).toContain(
      '${{ needs.plan.outputs.version }}',
    );
    expect(Array.isArray(steps) ? steps : []).toHaveLength(1);
    expect(isRecord(first) ? textOf({ value: first.value.run }) : '').toStartWith('echo ');
  });

  describe('the publish condition', () => {
    const condition = textOf({ value: readJob({ name: 'publish' }).if });

    for (const testCase of PublishCondition.CASES) {
      test(testCase.name, () => {
        expect(PublishCondition.runs({ condition, testCase })).toBe(testCase.expected);
      });
    }
  });

  test('the publish job takes the dist-tag from the plan and stops when its own bump disagrees', () => {
    const step = findStep({ name: 'Set the release version' });

    expect(step.env?.PLAN_VERSION).toBe('${{ needs.plan.outputs.version }}');
    expect(step.env?.PLAN_NPM_TAG).toBe('${{ needs.plan.outputs.npm_tag }}');
    expect(step.run).toContain('NPM_TAG="$PLAN_NPM_TAG"');
    expect(step.run).toContain('[ "$NEW_VERSION" != "$PLAN_VERSION" ]');
  });
});

// npm lists a version minutes before its tarball is served. @venizia/vulcan pins its siblings, so it goes out only
// once each of them can be installed: from the moment it is listed, an install of it gets everything.
describe('package-release.yml: the publish waits for what a package pins', () => {
  /** The publish step with an npm that has nothing yet and a bun that only writes down what it was asked to wait for. */
  const publish = (opts: { isServed: boolean }) => {
    const root = mkdtempSync(join(tmpdir(), 'release-publish-'));
    const calls = join(root, 'calls');

    roots.push(root);

    for (const directory of ['okf', 'atlas', 'cli', 'board']) {
      writeFile({
        path: join(root, 'packages', directory, 'package.json'),
        text: `{ "name": "@v/${directory}" }\n`,
      });
      writeFile({ path: join(root, 'tarballs', `${directory}.tgz`), text: directory });
    }

    writeFile({
      path: join(root, 'bin', 'npm'),
      text: `#!/bin/sh\n[ "$1" = view ] && exit 1\necho "publish $(basename "$2" .tgz) $6" >> "${calls}"\n`,
    });
    writeFile({
      path: join(root, 'bin', 'bun'),
      text: `#!/bin/sh\necho "wait $3 $4 $5 $6" >> "${calls}"\nexit ${opts.isServed ? 0 : 1}\n`,
    });
    writeFile({ path: join(root, 'bin', 'sha256sum'), text: '#!/bin/sh\nexit 0\n' });

    for (const name of ['npm', 'bun', 'sha256sum']) {
      chmodSync(join(root, 'bin', name), 0o755);
    }

    const workflow: { env: { PUBLISH_ORDER: string } } = JSON.parse(
      JSON.stringify(Bun.YAML.parse(readFileSync(WORKFLOW, 'utf8'))),
    );
    const result = runSteps({
      names: ['Publish to NPM'],
      cwd: root,
      env: {
        PATH: `${join(root, 'bin')}:${process.env.PATH}`,
        PUBLISH_ORDER: workflow.env.PUBLISH_ORDER,
        TARBALLS: join(root, 'tarballs'),
        NEW_VERSION: '1.0.0',
        NPM_TAG: 'next',
      },
    });
    const lines = existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [];

    return { ...result, lines: lines.map((line) => line.trim()) };
  };

  test('okf, a wait for it, atlas and board, a wait for all three, then the cli', () => {
    const result = publish({ isServed: true });

    expect(result.code, result.output).toBe(0);
    expect(result.lines).toEqual([
      'publish okf next',
      'wait 1.0.0 @v/okf',
      'publish atlas next',
      'publish board next',
      'wait 1.0.0 @v/okf @v/atlas @v/board',
      'publish cli next',
    ]);
  });

  test('a package that is never served stops the publish before anything that pins it', () => {
    const result = publish({ isServed: false });

    expect(result.code).not.toBe(0);
    expect(result.lines).toEqual(['publish okf next', 'wait 1.0.0 @v/okf']);
  });

  test('the run says all four can be installed only after a last check of all four', () => {
    const step = findStep({ name: 'Check every package can be installed' });
    const names = readSteps().map((entry) => entry.name);

    expect(step.run?.indexOf('release-wait.ts')).toBeGreaterThan(-1);
    expect(step.run?.indexOf('all 4 installable')).toBeGreaterThan(
      step.run?.indexOf('release-wait.ts') ?? Infinity,
    );
    expect(names.indexOf('Check every package can be installed')).toBeGreaterThan(
      names.indexOf('Create tag'),
    );
  });
});

// The stub stands in for pin-guard.ts, which asks npm: it writes the two files where the step tells it to.
const PIN_STUB = `const at = (flag: string) => Bun.argv[Bun.argv.indexOf(flag) + 1];

if (!Bun.argv.includes('--lock-only')) {
  process.exit(1);
}

for (const file of ['package.json', 'bun.lock']) {
  await Bun.write(at('--repo') + '/.agents/guard/' + file, at('--version') + '\\n');
}
`;

describe('package-release.yml: the guard of this repository', () => {
  const STEP = 'Pin the guard to the release';

  /** develop pins 0.1.0-0 and moved past the runner's checkout by one commit. */
  const createPinRemote = () => {
    const { root, checkout } = createRemote();
    const verify = join(root, 'verify');

    for (const file of ['package.json', 'bun.lock']) {
      writeFile({ path: join(checkout, '.agents', 'guard', file), text: '0.1.0-0\n' });
    }

    writeFile({ path: join(checkout, 'scripts', 'release', 'pin-guard.ts'), text: PIN_STUB });
    git({ args: ['add', '.'], cwd: checkout });
    git({ args: ['commit', '--quiet', '-m', 'guard'], cwd: checkout });
    git({ args: ['push', '--quiet', 'origin', 'HEAD:develop'], cwd: checkout });
    git({ args: ['commit', '--quiet', '--allow-empty', '-m', 'merged mid-run'], cwd: checkout });
    git({ args: ['push', '--quiet', 'origin', 'HEAD:develop'], cwd: checkout });
    git({ args: ['reset', '--quiet', '--hard', 'HEAD~1'], cwd: checkout });
    git({ args: ['clone', '--quiet', join(root, 'origin.git'), verify], cwd: root });

    const pin = (opts: { version: string }) => {
      const result = runSteps({
        names: [STEP],
        cwd: checkout,
        env: { NEW_VERSION: opts.version, RUNNER_TEMP: mkdtempSync(join(root, 'runner-')) },
      });

      git({ args: ['fetch', '--quiet', 'origin'], cwd: verify });

      return result;
    };

    return { pin, verify };
  };

  test('one commit on develop, on top of what was merged meanwhile, with the two files', () => {
    const { pin, verify } = createPinRemote();
    const result = pin({ version: '0.1.0-1' });

    expect(result.code, result.output).toBe(0);
    expect(git({ args: ['log', '-2', '--format=%s', 'origin/develop'], cwd: verify })).toBe(
      'chore(guard): pin the guard to 0.1.0-1\nmerged mid-run',
    );
    expect(git({ args: ['show', '--name-only', '--format=', 'origin/develop'], cwd: verify })).toBe(
      '.agents/guard/bun.lock\n.agents/guard/package.json',
    );
  });

  test('develop that already pins the version gets no commit', () => {
    const { pin, verify } = createPinRemote();
    const result = pin({ version: '0.1.0-0' });

    expect(result.code, result.output).toBe(0);
    expect(git({ args: ['log', '-1', '--format=%s', 'origin/develop'], cwd: verify })).toBe(
      'merged mid-run',
    );
  });

  test('it runs last, after every package is installable, and cannot fail a published release', () => {
    const names = readSteps().map((entry) => entry.name);

    expect(names.indexOf(STEP)).toBeGreaterThan(
      names.indexOf('Check every package can be installed'),
    );
    expect(names.indexOf(STEP)).toBeGreaterThan(names.indexOf('Merge main back into develop'));
    expect(findStep({ name: STEP }).continueOnError).toBe(true);
    expect(findStep({ name: STEP }).run).not.toContain('HEAD:main');
  });
});
