import { GoldenProjects } from './golden.helper.ts';
import type { IGoldenQuestion } from './golden.helper.ts';

/** The improvements that answer a question that is open. */
export class GoldenImprovements {
  static readonly COMPATIBILITY = 'version serves what a package requires of its neighbours';
}

/** The wiki page of the board's commands. */
const FLOW_PAGE = 'wiki:references/commands/flow.md';

/** The one passage an agent gets when it asks VULCAN about the board. */
const flowSearch = (query: string): IGoldenQuestion['ask'] => {
  return {
    tool: 'search',
    args: { query, source: 'vulcan', limit: 1 },
  };
};

/**
 * Questions agents of consuming apps ask about a framework. A question is open while `closedBy` names the
 * improvement that answers it; that improvement removes the mark in the same change, because the test fails on an
 * open question that is answered.
 *
 * The facts come from the sources, not from atlas: the kernel's changelog table of `getDefaultAsyncContextEnabled`,
 * `scope-through.ts`, `assert-application-boots.ts`, the published manifest of `@venizia/ignis` and the package.json
 * files of ARDOR.
 *
 * Q3 and Q7 are the contract of `ScopeThrough.of`: `entity` must have `relationDefinitions: Record<string, { type:
 * string }> | undefined` whose `type` is the literal `'one'` for the relation named. Checked with tsc against the
 * kernel's declarations: a static `relationDefinitions` typed `as const`, or annotated with a type alias of the object
 * shape, compiles; `satisfies` (the type widens to `string`), an annotation with an interface (no index signature)
 * and an unannotated literal (widens to `string`) do not.
 */
export const GOLDEN_QUESTIONS: IGoldenQuestion[] = [
  {
    id: 'Q1',
    question: 'What is the asyncContext.enable default for each application class?',
    project: GoldenProjects.IGNIS,
    ask: {
      tool: 'search',
      args: {
        query: 'asyncContext.enable default for the kernel and for ServerApplication',
        limit: 10,
      },
    },
    holds: ['| `getDefaultAsyncContextEnabled()` | `false` | `true` |'],
  },
  {
    id: 'Q2',
    question: 'Does ApplicationBootAssertion.assert run the access boot check?',
    project: GoldenProjects.IGNIS,
    ask: { tool: 'symbol', args: { name: 'ApplicationBootAssertion' } },
    // The access boot check is the boot step `validateScopeFilterSupport`: the answer must name it beside the rule that
    // every step but the skipped ones runs.
    holds: [
      'every other step and every component runs as in a real boot',
      'skipSteps',
      'validateScopeFilterSupport',
    ],
  },
  {
    id: 'Q3',
    question: 'How can a hand-written entity satisfy ScopeThrough.of?',
    project: GoldenProjects.IGNIS,
    ask: { tool: 'symbol', args: { name: 'ScopeThrough' } },
    holds: ['IEntityWithRelations', 'relationDefinitions: Record<string, {'],
  },
  {
    id: 'Q4',
    question: 'Which IGNIS packages pin each other exactly?',
    project: GoldenProjects.IGNIS,
    ask: { tool: 'version', args: { cwd: 'packages/core-server' } },
    // `installed` already names these packages, so `"requires"` is what tells a pin from an installed version.
    holds: ['"requires"', '"@venizia/ignis-filter"', '"@venizia/ignis-kernel"'],
    closedBy: GoldenImprovements.COMPATIBILITY,
  },
  {
    id: 'Q5',
    question: 'What are the peer ranges of ARDOR on IGNIS?',
    project: GoldenProjects.ARDOR,
    ask: { tool: 'version', args: { cwd: 'packages/kernel' } },
    holds: ['"requires"', '"@venizia/ignis-kernel"', '"@venizia/ignis-filter"'],
    closedBy: GoldenImprovements.COMPATIBILITY,
  },
  {
    id: 'Q6',
    question: 'In which order does a project upgrade VULCAN when the config schema is strict?',
    project: GoldenProjects.VULCAN,
    ask: {
      tool: 'search',
      args: {
        query: 'strict schema upgrade order config unknown key vulcan project sync',
        limit: 10,
      },
    },
    holds: [
      'The schema is strict.',
      "Upgrade the project's VULCAN before you record a shared package.",
    ],
  },
  {
    id: 'Q7',
    question: 'Why does ScopeThrough.of refuse a relation written without as const?',
    project: GoldenProjects.IGNIS,
    ask: { tool: 'symbol', args: { name: 'TOneRelationNameOf' } },
    holds: ['typeof RelationTypes.ONE', 'the only ones a child can be scoped through'],
  },
  // How to work the board: the flow page comes first, and that passage answers. Q11, Q8 and Q14 win by less than 1
  // point of score over the next page, so an edit of another page can move them.
  {
    id: 'Q8',
    question: 'How do I update the board?',
    project: GoldenProjects.VULCAN,
    ask: flowSearch('how do I update the board'),
    firstPage: FLOW_PAGE,
    holds: ['`vulcan flow set <id> <state>`', '`--done <number>`', '`--next "<what comes next>"`'],
  },
  {
    id: 'Q9',
    question: 'Which flow state should I set?',
    project: GoldenProjects.VULCAN,
    ask: flowSearch('which flow state should I set'),
    firstPage: FLOW_PAGE,
    holds: [
      '| `todo` | planned, not started |',
      '| `doing` | being worked on now |',
      '| `waiting` | paused, or waiting for something else |',
      '| `ask` | waiting for the owner to answer |',
      '| `done` | all of it is live |',
      '| `dropped` | will not be done |',
    ],
  },
  {
    id: 'Q10',
    question: 'Ask the owner a question on the board?',
    project: GoldenProjects.VULCAN,
    ask: flowSearch('ask the owner a question on the board'),
    firstPage: FLOW_PAGE,
    holds: ['state `ask` with the question in `--next`', 'vulcan flow set VULZ-ACME-1 ask --next'],
  },
  {
    id: 'Q11',
    question: 'Change the work order of flows?',
    project: GoldenProjects.VULCAN,
    ask: flowSearch('change the work order of flows'),
    firstPage: FLOW_PAGE,
    holds: ['VULZ-ACME-2 --top', 'VULZ-ACME-2 --after VULZ-ACME-1', 'VULZ-ACME-2 --end'],
  },
  {
    id: 'Q12',
    question: 'My commit is refused no flow?',
    project: GoldenProjects.VULCAN,
    ask: flowSearch('my commit is refused no flow'),
    firstPage: FLOW_PAGE,
    holds: [
      'A commit is refused when no flow that allows it is found',
      'Flow: VULZ-ACME-1',
      'vulcan flow set <id> doing',
    ],
  },
  {
    id: 'Q13',
    question: 'A part is deployed but work continues?',
    project: GoldenProjects.VULCAN,
    ask: flowSearch('a part is deployed but work continues'),
    firstPage: FLOW_PAGE,
    holds: [
      'the flow stays `doing` until all of it is live',
      'vulcan event add --type deploy --flow VULZ-ACME-1',
    ],
  },
  {
    id: 'Q14',
    question: 'The work is dropped?',
    project: GoldenProjects.VULCAN,
    ask: flowSearch('the work is dropped'),
    firstPage: FLOW_PAGE,
    holds: ['state `dropped`', 'vulcan flow set VULZ-ACME-1 dropped --next'],
  },
  {
    id: 'Q15',
    question: 'After a compaction how do I continue my flow?',
    project: GoldenProjects.VULCAN,
    ask: flowSearch('after a compaction how do I continue my flow'),
    firstPage: FLOW_PAGE,
    holds: [
      'go on with the same flow',
      'vulcan event tail --since',
      'vulcan flow set VULZ-ACME-1 doing',
    ],
  },
];
