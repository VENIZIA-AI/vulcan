import { afterAll, describe, expect, test } from 'bun:test';
import { IGNIS_IS_BUILT } from '../helpers/ignis-root.helper.ts';
import { GOLDEN_QUESTIONS } from './golden-questions.ts';
import { GoldenProjects, GoldenRunner, GoldenVerdicts } from './golden.helper.ts';
import type { IGoldenQuestion, TGoldenVerdict } from './golden.helper.ts';

const FLYWHEEL_SEARCH = { tool: 'search', args: { query: 'flywheel', limit: 10 } };

const acmeQuestion = (
  opts: Pick<IGoldenQuestion, 'holds' | 'closedBy' | 'firstPage'>,
): IGoldenQuestion => {
  return {
    id: 'A1',
    question: 'What does the core package boot?',
    project: GoldenProjects.ACME,
    ask: FLYWHEEL_SEARCH,
    ...opts,
  };
};

describe('golden questions: the mechanism, on the acme fixture', () => {
  test('a question one served text answers is answered', async () => {
    const question = acmeQuestion({ holds: ['boots the flywheel engine'] });

    const result = await GoldenRunner.verdictOf({ question });
    expect(result).toBe(GoldenVerdicts.ANSWERED);
  });

  test('a question marked open, with no text that answers it, stays open', async () => {
    const question = acmeQuestion({
      holds: ['a sentence no page has'],
      closedBy: 'an improvement not made yet',
    });

    const result = await GoldenRunner.verdictOf({ question });
    expect(result).toBe(GoldenVerdicts.OPEN);
  });

  test('a question marked open that is now answered is stale: the improvement removes the mark', async () => {
    const question = acmeQuestion({
      holds: ['boots the flywheel engine'],
      closedBy: 'an improvement not made yet',
    });

    const result = await GoldenRunner.verdictOf({ question });
    expect(result).toBe(GoldenVerdicts.STALE_OPEN);
  });

  test('a question not marked open that lost its answer is a regression', async () => {
    const question = acmeQuestion({ holds: ['a sentence no page has'] });

    const result = await GoldenRunner.verdictOf({ question });
    expect(result).toBe(GoldenVerdicts.REGRESSED);
  });

  test('facts spread over two hits are not an answer: one text must hold them all', async () => {
    const question = acmeQuestion({ holds: ['boots the flywheel engine', 'spins faster'] });
    const served = await GoldenRunner.servedOf({ question });

    expect(served.length).toBeGreaterThan(1);
    expect(
      served.some((text) => {
        return text.includes('boots the flywheel engine');
      }),
    ).toBe(true);
    expect(
      served.some((text) => {
        return text.includes('spins faster');
      }),
    ).toBe(true);
    const result = await GoldenRunner.verdictOf({ question });
    expect(result).toBe(GoldenVerdicts.REGRESSED);
  });

  test('a question with a first page is answered by the first hit of that page', async () => {
    const question = acmeQuestion({
      firstPage: 'changelog:2026-01-01-flywheel',
      holds: ['flywheel'],
    });

    const result = await GoldenRunner.verdictOf({ question });
    expect(result).toBe(GoldenVerdicts.ANSWERED);
  });

  test('a first page that moved down is a regression, even with the phrases in a lower hit', async () => {
    const lower = { firstPage: 'okf:overview/core.md', holds: ['flywheel'] };

    const anywhere = await GoldenRunner.verdictOf({
      question: acmeQuestion({ holds: lower.holds }),
    });
    expect(anywhere).toBe(GoldenVerdicts.ANSWERED);

    const result = await GoldenRunner.verdictOf({ question: acmeQuestion(lower) });
    expect(result).toBe(GoldenVerdicts.REGRESSED);
  });

  test('phrases only a lower hit holds do not answer a question with a first page', async () => {
    const question = acmeQuestion({
      firstPage: 'changelog:2026-01-01-flywheel',
      holds: ['boots the flywheel engine', 'spins faster'],
    });

    const result = await GoldenRunner.verdictOf({ question });
    expect(result).toBe(GoldenVerdicts.REGRESSED);
  });

  test('a first page on a tool that is not a search is refused, not ignored', async () => {
    const question: IGoldenQuestion = {
      ...acmeQuestion({ firstPage: 'okf:overview/core.md', holds: [] }),
      ask: { tool: 'get', args: { id: 'okf:overview/core.md#' } },
    };

    let failure = '';

    try {
      await GoldenRunner.verdictOf({ question });
    } catch (error) {
      failure = String(error);
    }

    expect(failure).toContain('firstPage is read for a search only, not for get');
  });

  test('a tool that fails makes the question fail loudly', async () => {
    const question: IGoldenQuestion = {
      ...acmeQuestion({ holds: ['x'] }),
      ask: { tool: 'no-such-tool', args: {} },
    };

    let failure = '';

    try {
      await GoldenRunner.verdictOf({ question });
    } catch (error) {
      failure = String(error);
    }

    expect(failure).toContain('no-such-tool failed');
  });
});

describe('golden questions: the scoreboard', () => {
  const verdicts = new Map<string, TGoldenVerdict>();

  for (const question of GOLDEN_QUESTIONS) {
    // `symbol` answers from built declarations: a checkout that is not built (CI reads IGNIS and runs none of it), or
    // that another session is editing and rebuilding, cannot be asked.
    const canAnswer =
      question.project !== GoldenProjects.IGNIS || question.ask.tool !== 'symbol' || IGNIS_IS_BUILT;
    const present = GoldenProjects.isPresent({ project: question.project }) && canAnswer;

    if (!present) {
      verdicts.set(question.id, GoldenVerdicts.SKIPPED);
    }

    test.skipIf(!present)(
      `${question.id}: ${question.question}`,
      async () => {
        const verdict = await GoldenRunner.verdictOf({ question });

        verdicts.set(question.id, verdict);

        // A stale mark and a regression both fail: the list says what atlas serves today, or it says nothing.
        expect([GoldenVerdicts.ANSWERED, GoldenVerdicts.OPEN]).toContain(verdict);
      },
      // The first question of a project indexes its whole checkout, and the first `symbol` one compiles its
      // declarations: seconds on a loaded machine, past the five a test gets by default.
      60_000,
    );
  }

  afterAll(() => {
    const count = (wanted: string): number => {
      return [...verdicts.values()].filter((verdict) => {
        return verdict === wanted;
      }).length;
    };

    console.log(
      `golden questions: ${count(GoldenVerdicts.ANSWERED)} answered, ${count(GoldenVerdicts.OPEN)} open, ` +
        `${count(GoldenVerdicts.SKIPPED)} skipped (no checkout or no build), of ${GOLDEN_QUESTIONS.length}`,
    );
  });
});
