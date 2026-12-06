import { ExitCodes } from '../common/index.ts';
import {
  EventFlags,
  EventTypes,
  FlowStateRules,
  RemovedFlowForms,
} from '../events/common/index.ts';
import type { ICommandSpec } from './table.ts';

const FLOW_STATE_LIST = Object.entries(FlowStateRules.OF)
  .map(
    ([state, rule]) => `${state} (${rule.meaning}${rule.passesCommit ? ', a commit passes' : ''})`,
  )
  .join(', ');
const EVENT_TYPE_LIST = Object.values(EventTypes)
  .filter((value) => typeof value === 'string' && value !== EventTypes.QUEUE)
  .join(', ');

/** The `event` command's entry of the command table, held apart so the table stays under the file-length limit. */
export class EventCommandSpec {
  static readonly SPEC: ICommandSpec = {
    usage: [
      {
        command: 'flow add',
        args: '--title <text> [--why <text>] [--context <text>] [--next <text>] [--step <text>]... [--check <text>]... [--app <name>]... [--due <YYYY-MM-DD>] [--ref <ref>] [--actor <name>]',
        text: 'Open a flow, to do and last in the work order, and print its id.',
      },
      {
        command: 'flow set',
        args: '<flow id> [<state>] [--done <number>]... [--open <number>]... [--drop <number>]... [--step <text>]... [--check <text>]... [--app <name>]... [--title <text>] [--why <text>] [--context <text>] [--next <text>] [--due <YYYY-MM-DD>] [--ref <ref>] [--top | --after <flow id> | --end] [--actor <name>]',
        text: `State where a flow is and change it; give at least one change, and only what is given changes. The states: ${FLOW_STATE_LIST}. ask needs --next; done is refused while a step is open. Every step and check has a number, printed by flow add and flow set and shown on the board; --step and --check add one with the next number, and --done, --open and --drop name it by that number (or <flow id>.<number>). Exit 2 refuses the change and writes nothing, except when another change may have met this one or a move did not settle: then it says what was written.`,
      },
      {
        command: 'flow show',
        args: '[<flow id>] [--json] [--events <n>]',
        text: 'Print one flow: its state and since when, owner, reason, context, steps, place in the work order, pull requests and its last events (10, or --events). It reads the log the board reads, so the two agree, and writes nothing. With no id: the flow of this session (Claude Code only), else the flow of the branch, else the only flow being done. Exit 1 when there is no log or none can be told; exit 2 for an unknown flow or bad arguments.',
      },
      {
        command: 'event add',
        args: '--type <type> --summary <text> [--flow <flow id>] [--ref <ref>] [--status approve|park|reject] [--actor <name>]',
        text: `Write one row to the event log (the database .agents/local/vulz.db). Types: ${EVENT_TYPE_LIST}. --status is required on a decision and refused elsewhere. With board.events.hooks.use on, sync installs the Claude Code hooks that write the log. Exit 2 on bad input.`,
      },
      {
        command: 'event tail',
        args: '[--since <time>] [--json]',
        text: 'Print the events since a time (default: the last 24 hours); --json prints each as JSON.',
      },
      {
        command: 'event commit-hook',
        args: '--repo <folder> --sha <sha> --branch <name>',
        text: 'Run by the git post-commit hook that sync writes with board.events.postCommit.use on: log the commit just made, on the flow of its branch, else the only flow that is doing, from a commit of your own shell. Logs nothing for an amend, a rebase, a sha already logged, a repository other than --repo, a Claude Code session, an event log that is off, or when no flow is found. Prints nothing and exits 0 always.',
      },
    ],
    // Removed flags the command still reads, to say what replaces them.
    ignored: {
      flags: [],
      values: Object.keys(RemovedFlowForms.OF).filter((flag) => flag !== EventFlags.FLOW),
    },
    flags: {
      [EventFlags.JSON]: 'tail and show: print as JSON',
      [EventFlags.TOP]: 'set only: put the flow first in the work order',
      [EventFlags.END]: 'set only: put the flow last in the work order',
    },
    values: {
      [EventFlags.REPO]: 'commit-hook only: the top level of the repository that committed',
      [EventFlags.SHA]: 'commit-hook only: the commit the hook ran for',
      [EventFlags.BRANCH]: 'commit-hook only: the branch it was made on, empty when detached',
      [EventFlags.EVENTS]: 'show only: how many of the last events to print; default 10',
      [EventFlags.TYPE]: 'One of the fourteen event kinds',
      [EventFlags.SUMMARY]: 'A short label, cut to one line of 200 characters',
      [EventFlags.FLOW]: 'The id of a flow the log already has',
      [EventFlags.DONE]: 'set only: the number of a step or check to set done',
      [EventFlags.OPEN]: 'set only: the number of a done step or check to open again',
      [EventFlags.DROP]: 'set only: the number of a step or check to remove',
      [EventFlags.AFTER]: 'set only: put the flow behind this one in the work order',
      [EventFlags.STEP]: 'Flow only, repeatable: a step still to do',
      [EventFlags.CHECK]: 'Flow only, repeatable: an acceptance check still open',
      [EventFlags.APP]: 'Flow only, repeatable: an app or module the flow touches',
      [EventFlags.DUE]: 'Flow only: the day it is due, YYYY-MM-DD',
      [EventFlags.REF]: 'A commit, a PR number, a recipient, or a tracker id',
      [EventFlags.STATUS]: 'approve, park or reject; required on a decision',
      [EventFlags.TITLE]: 'Flow only, required: the title of the flow',
      [EventFlags.WHY]: 'Flow only: one line on why the flow exists',
      [EventFlags.CONTEXT]: 'Flow only: what the flow is, up to 600 characters',
      [EventFlags.NEXT]: 'Flow only: the next step and who does it',
      [EventFlags.ACTOR]: 'Who wrote the event; else VULCAN_ACTOR or the session name',
      [EventFlags.DIR]: 'Gone: exits 2; the event log is the database .agents/local/vulz.db',
      [EventFlags.SINCE]: 'tail only: print events at or after this time; default 24 hours',
    },
    positionals: 3,
    unknownExit: ExitCodes.USAGE,
    exits:
      '0 when written, printed or already so; 1 when the log cannot be written or read; 2 on bad input.',
  };
}
