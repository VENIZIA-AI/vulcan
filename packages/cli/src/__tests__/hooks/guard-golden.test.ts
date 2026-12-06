import { afterAll, describe, expect, test } from 'bun:test';
import golden from '../fixtures/guard-golden.json';
import {
  GUARD_CORPUS,
  answerOf,
  corpusProject,
  oldScriptOf,
} from '../helpers/guard-corpus.helper.ts';
import { removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

describe('the answers of the guards, as they were before they moved into one process', () => {
  const plain = corpusProject({ held: false });
  const held = corpusProject({ held: true });

  test('the corpus and the golden file name the same cases', () => {
    expect(Object.keys(golden).sort()).toEqual(GUARD_CORPUS.map((item) => item.name).sort());
  });

  test.each(GUARD_CORPUS.map((item) => [item.name, item] as const))('%s', async (_name, guard) => {
    const answer = await answerOf({
      guard,
      root: guard.project === 'held' ? held : plain,
      command: oldScriptOf({ guard }),
    });

    expect(answer).toBe(golden[guard.name as keyof typeof golden]);
  });
});
