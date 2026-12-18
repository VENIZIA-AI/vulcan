import { relative } from 'node:path';
import { GuardDecisions } from '../common/index.ts';
import type { IManifestHookInput } from '../common/index.ts';
import { OutsideGuard } from '../guard-outside.ts';
import type { IGuardPolicy } from '../project-guards.ts';
import { ProjectTmp } from '../project-tmp.ts';
import type { IGuardOutcome } from './common/index.ts';

/** What the outside guard (V-B01-001) says about one call, and the words it says it in. */
export class OutsideVerdict {
  /** `undefined` is allow. */
  static of(opts: {
    input: IManifestHookInput;
    projectRoot: string;
    policy: IGuardPolicy;
  }): IGuardOutcome | undefined {
    const { projectRoot } = opts;
    const { toolOwnedPaths, configModules, outside, asks, asksNote } = opts.policy;
    const isHeld = asks === GuardDecisions.DENY;
    const hits = OutsideGuard.inspect({
      input: opts.input,
      projectRoot,
      toolOwnedPaths,
      configModules,
    });

    if (hits.length === 0) {
      return undefined;
    }

    const read = hits.filter((hit) => {
      return !hit.isUnread;
    });
    const isScratchpad = read.some((hit) => {
      return hit.isAgentToolScratchpad;
    });

    const linesOf = (list: typeof hits) => {
      return list.map((hit) => {
        return `  - ${hit.message} (${hit.path})`;
      });
    };

    const tmpFolder = relative(projectRoot, ProjectTmp.projectOf({ root: projectRoot }));
    const places = `Scratch files go under ${tmpFolder}/<task>/ (worktrees under .agents/local/worktrees/, clones under .agents/local/clones/), never in /tmp or the home folder.`;
    const owned =
      'A store a tool manages itself can be allowed with guard.toolOwnedPaths in .configs/vulcan.config.*.';

    // A line the check could not read is denied, whatever the project sets: the agent can write it again so that it is read.
    const unreadHits = hits.filter((hit) => {
      return hit.isUnread;
    });
    const unread =
      unreadHits.length === 0
        ? []
        : [
            ...(read.length > 0 ? [''] : []),
            'Part of this call could not be read, so it was not checked for files outside the project (V-B01-001):',
            ...linesOf(unreadHits),
          ];
    // A link to a path outside the project is a way to write there with a name inside it: denied, as the agent can copy or link inside.
    const linkHits = read.filter((hit) => {
      return hit.isLink === true;
    });
    // A file the guards read their policy from: denied, so no agent loosens a guard by editing it.
    const protectedHits = read.filter((hit) => {
      return hit.isProtected === true;
    });
    const isDeny =
      isScratchpad ||
      protectedHits.length > 0 ||
      linkHits.length > 0 ||
      unreadHits.length > 0 ||
      ((outside === GuardDecisions.DENY || isHeld) && read.length > 0);
    let reason: string[];

    if (unreadHits.length > 0 && !isScratchpad) {
      reason = [
        'Part of this call could not be read, so it cannot be checked for files outside the project (V-B01-001):',
        ...linesOf(unreadHits),
        ...(read.length > 0
          ? [
              '',
              'The part that was read would also create files outside the project:',
              ...linesOf(read),
            ]
          : []),
        '',
        `Nothing was run. Write it again so the guard can read it: a literal path in every redirect (no $VAR or $(...) in a target; after a cd the guard cannot work out, an absolute path), a cd to a literal folder, the folder assigned on the same line (S=${tmpFolder}/x; ... > "$S/a") or named by a for loop over literal words; or put the script in a file under ${tmpFolder}/<task>/ and run it by that literal path (bun ${tmpFolder}/<task>/step.ts), with literal paths inside the project in its own redirects too: the guard does not read the script. ${places}`,
        owned,
      ];
    } else if (isScratchpad) {
      reason = [
        'This would write into the scratchpad folder the agent tool offers (V-B01-001):',
        ...linesOf(read),
        ...unread,
        '',
        `That folder is under /tmp, and V-B01-001 overrides the tool line that says to use it. Nothing was written. ${places} Read a fetched file through a pipe (for example gh api ... | grep) rather than saving it.`,
      ];
    } else if (protectedHits.length > 0) {
      reason = [
        'This would change a file the guards read their policy from (V-B01-001):',
        ...linesOf(protectedHits),
        ...(read.length > protectedHits.length
          ? [
              '',
              'It would also create files outside the project:',
              ...linesOf(
                read.filter((hit) => {
                  return hit.isProtected !== true;
                }),
              ),
            ]
          : []),
        ...unread,
        '',
        'Nothing was run. These files are changed by the owner, by hand or through bun node_modules/.bin/vulcan project sync; an agent that could edit them could switch a guard off.',
      ];
    } else if (linkHits.length > 0) {
      reason = [
        'This would hard-link a path outside the project (V-B01-001); a hard link cannot be told from the file, so a write through it changes that path later too:',
        ...linesOf(linkHits),
        ...(read.length > linkHits.length
          ? [
              '',
              'It would also create files outside the project:',
              ...linesOf(
                read.filter((hit) => {
                  return hit.isLink !== true;
                }),
              ),
            ]
          : []),
        '',
        `Nothing was run. Copy the file into the project (cp) instead of linking it, link a path inside the project, or make a symbolic link (ln -s), which is read once it exists. ${places}`,
        owned,
      ];
    } else if (isDeny) {
      reason = [
        `This would create files outside the project (V-B01-001), and this project denies it (${isHeld ? 'guard.asks' : 'guard.outside'}):`,
        ...linesOf(read),
        ...unread,
        '',
        `Nothing was written. ${places}`,
        ...(isHeld && asksNote !== undefined ? ['', asksNote] : []),
        owned,
      ];
    } else {
      reason = [
        'This would create files outside the project (V-B01-001):',
        ...linesOf(read),
        ...unread,
        '',
        `${places} Use that place, or confirm only if the owner asked for this exact path.`,
        owned,
      ];
    }

    return {
      decision: isDeny ? GuardDecisions.DENY : GuardDecisions.ASK,
      reason: reason.join('\n'),
    };
  }
}
