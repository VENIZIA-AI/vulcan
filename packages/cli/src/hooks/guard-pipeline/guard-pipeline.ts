import { GuardDecisions } from '../common/index.ts';
import { ProjectGuards } from '../project-guards.ts';
import type { IGuardPolicy } from '../project-guards.ts';
import { GuardTools } from './common/index.ts';
import type { IGuardOutcome, TGuardCall, TGuardInput } from './common/index.ts';
import { GuardFailure } from './guard-failure.ts';
import { GitVerdict } from './git-verdict.ts';
import { OutsideVerdict } from './outside-verdict.ts';
import { ToolVerdict } from './tool-verdict.ts';
import { WriteVerdict } from './write-verdict.ts';

type TGuardRun = () => Promise<IGuardOutcome | undefined> | IGuardOutcome | undefined;

interface INamedGuard {
  name: string;
  run: TGuardRun;
  /** The git and outside guards (and the flow rule) are what `VULCAN_GUARDS=off` switches off; the writes guard never is. */
  isSilenced: boolean;
}

export class GuardPipeline {
  /**
   * Every guard that covers each call of `input`, in the order the three scripts had: writes, git, outside. A deny wins, asks join into one
   * reason, and where every ask is held each guard has already made its ask a deny. A guard that throws is not a guard that said nothing: its call
   * is answered by `GuardFailure`, and a deny of another guard still wins. `undefined` is allow.
   */
  static async run(opts: {
    input: TGuardInput;
    root: string;
    env: Record<string, string | undefined>;
  }): Promise<IGuardOutcome | undefined> {
    const policy = ProjectGuards.readPolicy({ root: opts.root, env: opts.env });
    const isHeld = policy.asks === GuardDecisions.DENY;

    if (!opts.input.isReadable) {
      return GuardFailure.decide({
        call: undefined,
        isHeld,
        root: opts.root,
        note: policy.asksNote,
        why: opts.input.why,
      });
    }

    const isOff = opts.env['VULCAN_GUARDS'] === 'off';
    const outcomes: IGuardOutcome[] = [];

    for (const call of opts.input.calls) {
      const guards = GuardPipeline.guardsOf({ call, root: opts.root, policy, env: opts.env });

      const activeGuards = guards.filter((item) => {
        return !(isOff && item.isSilenced);
      });

      for (const guard of activeGuards) {
        // eslint-disable-next-line @venizia/no-inline-await -- one guard after the other, in the order of the old scripts
        const outcome = await GuardPipeline.runGuard({
          guard,
          call,
          isHeld,
          root: opts.root,
          note: policy.asksNote,
        });

        if (outcome !== undefined) {
          outcomes.push(outcome);
        }
      }
    }

    return GuardPipeline.combine({ outcomes });
  }

  private static async runGuard(opts: {
    guard: INamedGuard;
    call: TGuardCall;
    isHeld: boolean;
    root: string;
    note: IGuardPolicy['asksNote'];
  }): Promise<IGuardOutcome | undefined> {
    try {
      const outcome = await opts.guard.run();

      return outcome;
    } catch (error) {
      return GuardFailure.decide({
        call: opts.call,
        isHeld: opts.isHeld,
        root: opts.root,
        note: opts.note,
        why: `${opts.guard.name}: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  private static guardsOf(opts: {
    call: TGuardCall;
    root: string;
    policy: IGuardPolicy;
    env: Record<string, string | undefined>;
  }): INamedGuard[] {
    const { call, root, policy, env } = opts;
    const outside: INamedGuard = {
      name: 'outside',
      isSilenced: true,
      run: () => {
        return OutsideVerdict.of({ input: call, projectRoot: root, policy });
      },
    };

    if (GuardTools.OPAQUE.has(call.tool)) {
      // A write path no guard can read: answered whole, and never silenced, as the writes guard.
      return [
        {
          name: 'tool',
          isSilenced: false,
          run: () => {
            return ToolVerdict.of({ call, policy, env });
          },
        },
      ];
    }

    if (call.tool !== GuardTools.BASH || call.command === undefined) {
      return [outside];
    }

    const hookCommand = { command: call.command, cwd: call.cwd, sessionId: call.sessionId };

    return [
      {
        name: 'writes',
        isSilenced: false,
        run: () => {
          return WriteVerdict.of({ call: hookCommand, policy });
        },
      },
      {
        name: 'git',
        isSilenced: true,
        run: () => {
          return GitVerdict.of({ call: hookCommand, root, policy, env });
        },
      },
      outside,
    ];
  }

  private static combine(opts: { outcomes: IGuardOutcome[] }): IGuardOutcome | undefined {
    const denies = opts.outcomes.filter((item) => {
      return item.decision === GuardDecisions.DENY;
    });
    const asks = opts.outcomes.filter((item) => {
      return item.decision === GuardDecisions.ASK;
    });
    const chosen = denies.length > 0 ? denies : asks;

    return chosen.length === 0
      ? undefined
      : {
          decision: denies.length > 0 ? GuardDecisions.DENY : GuardDecisions.ASK,
          reason: [
            ...new Set(
              chosen.map((item) => {
                return item.reason;
              }),
            ),
          ].join('\n\n'),
        };
  }
}
