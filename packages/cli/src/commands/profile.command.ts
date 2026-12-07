import { existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { ExitCodes } from '../common/index.ts';
import type { ICommandContext } from '../common/index.ts';
import { ProjectNames } from '../create/names.ts';
import { OwnerConstants, OwnerProfile, OwnerSurvey } from '../owner/index.ts';
import type { ISurveyIo } from '../owner/index.ts';
import { TerminalCapability, TerminalPrompt } from '../ui/index.ts';

const YES_FLAG = '--yes';

/** The form in a terminal that can draw menus. */
const menuIo: ISurveyIo = {
  // An empty entry takes the default, so only what was typed is checked.
  text: (opts) =>
    TerminalPrompt.promptText({
      ...opts,
      validate: (value) => (value === '' ? undefined : opts.validate?.(value)),
    }),
  select: (opts) => TerminalPrompt.promptSelect(opts),
  confirm: (opts) => TerminalPrompt.promptConfirm(opts),
};

/** The same questions as plain lines, for a pipe, a log or `TERM=dumb`: an empty line takes the default, the end of the input cancels. */
const lineIo: ISurveyIo = {
  text: async (opts) => {
    const answer = ProjectNames.askWithPrompt({
      question: opts.message,
      ...(opts.defaultValue === '' ? {} : { previous: opts.defaultValue }),
    });

    if (answer === null) {
      return null;
    }

    const value = answer.trim() === '' ? opts.defaultValue : answer.trim();
    const problem = opts.validate?.(value);

    if (problem !== undefined) {
      process.stderr.write(`  ${problem}\n`);

      return lineIo.text(opts);
    }

    return value;
  },
  select: async (opts) => {
    const answer = ProjectNames.askWithPrompt({
      question: `${opts.message} [${opts.choices.map((choice) => choice.value).join('/')}]`,
      previous: opts.initial,
    });

    if (answer === null) {
      return null;
    }

    const value = answer.trim() === '' ? opts.initial : answer.trim();

    if (opts.choices.some((choice) => choice.value === value)) {
      return value;
    }

    process.stderr.write(`  one of: ${opts.choices.map((choice) => choice.value).join(', ')}\n`);

    return lineIo.select(opts);
  },
  confirm: async (opts) => {
    const answer = ProjectNames.askWithPrompt({
      question: `${opts.message} [y/n]`,
      previous: opts.initial ? 'y' : 'n',
    });

    if (answer === null) {
      return null;
    }

    const value = answer.trim().toLowerCase();

    if (value === '') {
      return opts.initial;
    }

    if (['y', 'yes', 'n', 'no'].includes(value)) {
      return value.startsWith('y');
    }

    process.stderr.write('  answer y or n\n');

    return lineIo.confirm(opts);
  },
};

/** Runs the form and saves the profile; the exit code of the command. */
const fillInProfile = async (opts: { root: string }): Promise<number> => {
  const current = OwnerProfile.read({ root: opts.root });

  if (!current.ok) {
    process.stderr.write(
      `vulcan profile: ${current.error} - delete it with 'vulcan profile reset --yes' and run again\n`,
    );

    return ExitCodes.FAILURE;
  }

  // Before the questions, not after: an answer that cannot be saved is an answer typed for nothing.
  if (!OwnerProfile.profileIsIgnored({ root: opts.root })) {
    process.stderr.write(
      'vulcan profile: .gitignore does not list .agents/local/ - run vulcan project sync (or add the line) first; a personal file must not be committable\n',
    );

    return ExitCodes.FAILURE;
  }

  const profile = await OwnerSurvey.run({
    io: TerminalCapability.menusAvailable() ? menuIo : lineIo,
    existing: current.profile,
    systemLanguage: OwnerSurvey.systemLanguageOf({ env: process.env }),
  });

  if (profile === null) {
    process.stderr.write('vulcan profile: cancelled, nothing written\n');

    return ExitCodes.FAILURE;
  }

  const saved = OwnerProfile.write({ root: opts.root, profile });

  if (!saved.ok) {
    process.stderr.write(`vulcan profile: ${saved.error}\n`);

    return ExitCodes.FAILURE;
  }

  process.stderr.write(
    `vulcan profile: saved ${OwnerConstants.PROFILE_FILE} - it stays in this project, gitignored; edit it by hand or run 'vulcan profile' again\n`,
  );

  return ExitCodes.OK;
};

export class ProfilePrompt {
  /**
   * After `init`: in a terminal that can draw menus, a project with no profile is offered the form once;
   * anywhere else (a pipe, CI) it only says how to run it. A profile that already exists is left alone.
   */
  static async offer(opts: { root: string }): Promise<void> {
    if (existsSync(join(opts.root, OwnerConstants.PROFILE_FILE))) {
      return;
    }

    if (!TerminalCapability.menusAvailable()) {
      process.stderr.write(
        "tell VULCAN how you like to work (language, how to address you, tone): run 'bun node_modules/.bin/vulcan profile'\n",
      );

      return;
    }

    const now = await TerminalPrompt.promptConfirm({
      message:
        "Tell VULCAN how you like to work (language, how to address you, tone)? Every question can be skipped; 'vulcan profile' does it later.",
      initial: true,
    });

    if (now === true) {
      await fillInProfile({ root: opts.root });
    }
  }
}

/**
 * `vulcan profile`: the form (also `edit`), `show` prints the file, `reply` prints how to answer the owner, `reset` removes it. The file is
 * `.agents/local/profile.json` in this project; nothing is written outside it.
 */
export const runProfileCommand = async (opts: ICommandContext): Promise<number> => {
  const [sub, ...rest] = opts.args.filter((arg) => arg !== YES_FLAG);

  if (sub === undefined || sub === 'edit') {
    return fillInProfile({ root: opts.cwd });
  }

  if (rest.length > 0 || !['show', 'reply', 'reset'].includes(sub)) {
    process.stderr.write(
      `vulcan profile: unknown argument '${rest[0] ?? sub}' - use show, reply, edit or reset\n`,
    );

    return ExitCodes.FAILURE;
  }

  // Only `reply` needs the config and the digest, which load atlas: the other actions stay light.
  if (sub === 'reply') {
    const { ConfigLoader } = await import('../config/loader.ts');
    const { SessionDigest } = await import('../hooks/session-digest.ts');
    const loaded = await ConfigLoader.load({ root: opts.cwd });
    const note = ConfigLoader.unreadableNote({ loaded });
    const owner = SessionDigest.ownerPart({ root: opts.cwd, loaded });

    if (note !== undefined) {
      process.stderr.write(`vulcan profile reply: ${note}\n`);
    }

    process.stdout.write(owner === '' ? '' : `${owner}\n`);

    return ExitCodes.OK;
  }

  const file = join(opts.cwd, OwnerConstants.PROFILE_FILE);

  if (sub === 'show') {
    const read = OwnerProfile.read({ root: opts.cwd });

    if (!read.ok) {
      process.stderr.write(`vulcan profile: ${read.error}\n`);

      return ExitCodes.FAILURE;
    }

    if (read.profile === undefined) {
      process.stderr.write(`vulcan profile: none yet - run 'vulcan profile' to make one\n`);

      return ExitCodes.OK;
    }

    process.stdout.write(OwnerProfile.render({ profile: read.profile }));

    return ExitCodes.OK;
  }

  // The same refusal as read and write: a link at the file's place or at `.agents/local` must never
  // turn a reset into a delete outside the project.
  if (OwnerProfile.linkedAt({ root: opts.cwd }) !== undefined) {
    process.stderr.write(
      `vulcan profile: ${OwnerConstants.PROFILE_FILE} (or .agents/local) is a symlink - remove the link yourself; nothing was deleted\n`,
    );

    return ExitCodes.FAILURE;
  }

  if (!existsSync(file)) {
    process.stderr.write('vulcan profile: nothing to reset\n');

    return ExitCodes.OK;
  }

  if (!lstatSync(file).isFile()) {
    process.stderr.write(
      `vulcan profile: ${OwnerConstants.PROFILE_FILE} is not a file - nothing was deleted\n`,
    );

    return ExitCodes.FAILURE;
  }

  const machine = OwnerProfile.machineKeysOf({ root: opts.cwd });
  const keeps = Object.keys(machine.kept);

  if (!opts.args.includes(YES_FLAG)) {
    process.stderr.write(
      `vulcan profile: would remove your answers from ${OwnerConstants.PROFILE_FILE}${keeps.length === 0 ? ' (the file goes)' : `, and keep ${keeps.join(', ')} of this machine`}${machine.dropped.length === 0 ? '' : `; ${machine.dropped.join(', ')} ${machine.dropped.length === 1 ? 'is' : 'are'} not valid and would be dropped`} (add --yes)\n`,
    );

    return ExitCodes.OK;
  }

  // This machine's keys (the agents it chose, its board roster, tmp folder and events folder) are not the owner's answers: the valid ones stay.
  const done = OwnerProfile.reset({ root: opts.cwd });

  process.stderr.write(
    done.isDeleted
      ? `vulcan profile: deleted ${OwnerConstants.PROFILE_FILE}${done.dropped.length === 0 ? '' : `; ${done.dropped.join(', ')} of this machine was not valid and was dropped`}\n`
      : `vulcan profile: reset the owner's answers in ${OwnerConstants.PROFILE_FILE}; ${done.kept.join(', ')} of this machine were kept${done.dropped.length === 0 ? '' : `; ${done.dropped.join(', ')} was not valid and was dropped`}\n`,
  );

  return ExitCodes.OK;
};
