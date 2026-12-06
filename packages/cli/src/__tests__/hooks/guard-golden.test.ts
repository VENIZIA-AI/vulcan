import { afterAll, describe, expect, test } from 'bun:test';
import golden from '../fixtures/guard-golden.json';
import {
  GUARD_CORPUS,
  answerOf,
  corpusProjects,
  oldScriptOf,
} from '../helpers/guard-corpus.helper.ts';
import { removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const ANSWERS: Record<string, string> = golden.answers;

describe('the answers of the guards, as they were before they moved into one process', () => {
  const projects = corpusProjects();

  test('the golden file says which commit made it', () => {
    expect(golden.source).toMatch(/^[0-9a-f]{40}$/);
  });

  test('the corpus and the golden file name the same cases', () => {
    expect(Object.keys(ANSWERS).sort()).toEqual(GUARD_CORPUS.map((item) => item.name).sort());
  });

  test.each(GUARD_CORPUS.map((item) => [item.name, item] as const))('%s', async (_name, guard) => {
    const answer = await answerOf({
      guard,
      root: projects[guard.project] ?? '',
      command: oldScriptOf({ guard }),
    });

    expect(answer).toBe(ANSWERS[guard.name]);
  });
});
