import { GuardDecisions } from '../common/index.ts';
import type { IGitHit, IHookCommand } from '../common/index.ts';
import { GitGuard } from '../guard-git.ts';
import { RunnerGuard } from '../guard-runner.ts';
import { PackageSwap } from '../package-swap.ts';
import type { IGuardPolicy } from '../project-guards.ts';
import type { IGuardOutcome } from './common/index.ts';

/** What the git guards (git and gh actions, the runner and package-swap checks, V-P-13) say about one command, and the words they say it in. */
export class GitVerdict {
  /**
   * `undefined` is allow. A call whose input could not be read (`call` undefined) asks, because nothing was checked.
   * V-P-13 exists only in a project that logs events, and only for a line that names git, gh or glab: a project with the log off never
   * loads the events module or the flow fold, and a rule that cannot load is no hit, never an ask.
   */
  static async of(opts: {
    call: IHookCommand | undefined;
    root: string;
    policy: IGuardPolicy;
    env: Record<string, string | undefined>;
  }): Promise<IGuardOutcome | undefined> {
    const { call, policy } = opts;
    const cwd = call?.cwd ?? process.cwd();
    let flowHits: IGitHit[] = [];

    if (call !== undefined && /\b(git|gh|glab)\b/.test(call.command)) {
      const result = await GitVerdict.flowHits({
        ...opts,
        command: call.command,
        cwd,
        sessionId: call.sessionId,
      });
      flowHits = result;
    }

    const hits = call
      ? [
          ...GitGuard.inspect({ command: call.command, cwd, askPush: policy.askPush }),
          ...flowHits,
          ...RunnerGuard.inspect({ command: call.command, cwd, allow: policy.runnersAllow }),
          ...PackageSwap.inspectCommand({ command: call.command, cwd }),
        ]
      : [
          {
            rule: 'V-W-01',
            message: 'the hook input could not be read, so the command was not checked',
            decision: GuardDecisions.ASK,
            fix: undefined,
          },
        ];

    if (hits.length === 0) {
      return undefined;
    }

    const denied = hits.some((hit) => hit.decision === GuardDecisions.DENY);
    // A project that sets guard.asks to deny refuses what would ask a human, with the owner to hand it to.
    const isHeld = !denied && policy.asks === GuardDecisions.DENY;
    // A denial the agent can repair says how; one that is the owner's to decide is handed to the owner.
    const fixes = [
      ...new Set(
        hits.flatMap((hit) =>
          hit.decision === GuardDecisions.DENY && hit.fix !== undefined ? [hit.fix] : [],
        ),
      ),
    ];
    const isOwners = hits.some(
      (hit) => hit.decision === GuardDecisions.DENY && hit.fix === undefined,
    );
    const reason = [
      denied
        ? 'This command is refused by the base rules:'
        : isHeld
          ? 'This command needs a human to confirm, and every ask is denied here:'
          : 'This command needs a human to confirm:',
      ...hits.map((hit) => `  - ${hit.rule}: ${hit.message}`),
      '',
      ...(denied
        ? [
            ...(fixes.length > 0 ? [`Nothing was run. Write it again: ${fixes.join('; ')}.`] : []),
            ...(isOwners || fixes.length === 0
              ? [
                  'Hand the exact command to the owner instead (V-W-06); VULCAN_GUARDS=off switches the guards off for a session.',
                ]
              : []),
          ]
        : isHeld
          ? [
              'Nothing was run. Hand the exact command to the owner instead (V-W-06).',
              ...(policy.asksNote === undefined ? [] : [policy.asksNote]),
            ]
          : ['Confirm only if the owner asked for exactly this.']),
    ];

    return {
      decision: denied || isHeld ? GuardDecisions.DENY : GuardDecisions.ASK,
      reason: reason.join('\n'),
    };
  }

  private static async flowHits(opts: {
    root: string;
    command: string;
    cwd: string;
    sessionId?: string | undefined;
    env: Record<string, string | undefined>;
  }): Promise<IGitHit[]> {
    try {
      const { EventSettings } = await import('../../events/settings.ts');

      if (!EventSettings.read({ root: opts.root }).log) {
        return [];
      }

      const state = await import('../../events/flow-state.ts');
      const { FlowGuard } = await import('../flow-guard.ts');

      return FlowGuard.inspect({
        root: opts.root,
        command: opts.command,
        cwd: opts.cwd,
        sessionId: opts.sessionId,
        env: opts.env,
        isOver: state.FlowState.isOver,
      });
      // eslint-disable-next-line @venizia/no-silent-catch -- a flow rule that cannot load is no hit, never an ask (V-P-13 is advisory); the hook speaks only its protocol
    } catch {
      return [];
    }
  }
}
