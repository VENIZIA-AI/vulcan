import { lstatSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { TransportResolver } from '../events/transports/resolver.ts';
import type { IResolvedTransport } from '../events/transports/resolver.ts';
import {
  TransportLevels,
  TransportLimits,
  TransportTypes,
} from '../events/transports/constants.ts';
import type { ITransportProblem, TTransportLevel } from '../events/transports/types.ts';
import { OwnerConstants, OwnerProfile } from '../owner/index.ts';
import { RecordValue } from '../common/record.ts';
import { Fallback } from '../common/fallback.ts';
import { DoctorChecks } from './common/index.ts';
import type { ICheckContext, IViolation } from './common/index.ts';
import { Violations } from './violations.ts';

/** The checks of the event log's transports: the tracked list joined with this machine's profile by name and type. */
export class TransportChecks {
  /** An active entry whose profile part does not match, a parent path that cannot work, a token that would go to another host: an error. */
  static checkErrors(opts: ICheckContext): IViolation[] {
    return TransportChecks.of({ context: opts, level: TransportLevels.ERROR });
  }

  /** A profile name with no tracked entry, a secret file that is missing, a link or readable by others: a warning. */
  static checkWarnings(opts: ICheckContext): IViolation[] {
    return TransportChecks.of({ context: opts, level: TransportLevels.WARNING });
  }

  /** A tracked entry with no profile entry: a note, because it is the normal state of a fresh clone and of CI. */
  static checkNotes(opts: ICheckContext): IViolation[] {
    return TransportChecks.of({ context: opts, level: TransportLevels.NOTE });
  }

  private static of(opts: { context: ICheckContext; level: TTransportLevel }): IViolation[] {
    return TransportChecks.problemsOf({ context: opts.context })
      .filter((problem) => problem.level === opts.level)
      .map((problem) =>
        Violations.createViolation({
          check: DoctorChecks.TRANSPORTS,
          file: problem.name === '' ? OwnerConstants.PROFILE_FILE : `transports.${problem.name}`,
          message: problem.message,
        }),
      );
  }

  /** Every finding, whatever its level; empty while the tracked list is empty and the profile has no transports. */
  static problemsOf(opts: { context: ICheckContext }): ITransportProblem[] {
    const tracked = opts.context.config.events.transports;
    const read = OwnerProfile.read({ root: opts.context.root });

    // A profile that cannot be read is the profile check's finding; here it means no entry is active.
    const profile = read.ok ? read.profile : undefined;
    const local: unknown = profile?.board?.events?.transports;

    if (tracked.length === 0 && !RecordValue.isRecord(local)) {
      return [];
    }

    const resolved = TransportResolver.resolve({ tracked, local });
    const active = resolved.entries.filter((entry) => entry.isActive);

    return [
      ...resolved.problems,
      ...TransportChecks.parentProblems({ root: opts.context.root, active }),
      ...active.flatMap((entry) => TransportChecks.sendToProblems({ entry })),
      ...active.flatMap((entry) =>
        TransportChecks.secretProblems({ root: opts.context.root, entry }),
      ),
    ];
  }

  /** A parent's path: the file is named `vulz.db`, is not this project's own database, and no earlier active parent reaches the same file. */
  private static parentProblems(opts: {
    root: string;
    active: IResolvedTransport[];
  }): ITransportProblem[] {
    const own = Fallback.of({
      read: () => realpathSync(join(opts.root, '.agents', 'local', TransportLimits.PARENT_DB)),
      orElse: undefined,
    });
    const seen = new Map<string, string>();
    const problems: ITransportProblem[] = [];

    for (const entry of opts.active.filter((one) => one.type === TransportTypes.PARENT)) {
      if (basename(entry.destination) !== TransportLimits.PARENT_DB) {
        problems.push({
          level: TransportLevels.ERROR,
          name: entry.name,
          message: `the path must end in ${TransportLimits.PARENT_DB}, the one name of an event database`,
        });

        continue;
      }

      // A parent that does not exist yet has no real path: the shipper checks again when it starts.
      const real = Fallback.of({ read: () => realpathSync(entry.destination), orElse: undefined });

      if (real === undefined) {
        continue;
      }

      if (real === own) {
        problems.push({
          level: TransportLevels.ERROR,
          name: entry.name,
          message: "the path is this project's own database: an event cannot be shipped to itself",
        });
      }

      const first = seen.get(real);

      if (first !== undefined) {
        problems.push({
          level: TransportLevels.ERROR,
          name: entry.name,
          message: `reaches the same file as "${first}" through another path; the later name stays off`,
        });
      }

      seen.set(real, entry.name);
    }

    return problems;
  }

  /** A secret is sent only to the host its `sendTo` names, and that host is the one the tracked entry points to. */
  private static sendToProblems(opts: { entry: IResolvedTransport }): ITransportProblem[] {
    const { entry } = opts;
    const { tracked, local } = entry;

    if (!tracked.use || local === undefined || !local.use || local.type === TransportTypes.PARENT) {
      return [];
    }

    const host =
      tracked.type === TransportTypes.HTTP
        ? (URL.parse(tracked.url)?.hostname ?? '')
        : 'host' in tracked
          ? tracked.host
          : '';
    const sendTo =
      'token' in local && 'sendTo' in local.token
        ? [local.token.sendTo]
        : 'sendTo' in local
          ? [local.sendTo]
          : [];
    const mtls = 'mtls' in local && 'sendTo' in local.mtls ? [local.mtls.sendTo] : [];

    return [...sendTo, ...mtls]
      .filter((one) => one.toLowerCase() !== host.toLowerCase())
      .map((one) => ({
        level: TransportLevels.ERROR,
        name: entry.name,
        message: `a secret is pinned to "${one}" but the entry points to "${host}": nothing would be sent until the profile says ${host}`,
      }));
  }

  /** The secret files of an entry: inside .agents/local/secrets/, regular files (never links), and closed to other users. */
  private static secretProblems(opts: {
    root: string;
    entry: IResolvedTransport;
  }): ITransportProblem[] {
    const { entry } = opts;
    const { local } = entry;

    if (local === undefined || !local.use || local.type === TransportTypes.PARENT) {
      return [];
    }

    const refs: { file: string; isSecret: boolean }[] = [];

    const push = (ref: unknown, isSecret: boolean): void => {
      if (RecordValue.isRecord(ref) && typeof ref['file'] === 'string') {
        refs.push({ file: ref['file'], isSecret });
      }
    };

    if ('token' in local) {
      push('secret' in local.token ? local.token.secret : local.token, true);
    }

    if ('mtls' in local && local.mtls.use) {
      push(local.mtls.certificate, false);
      push(local.mtls.key, true);
    }

    const folder = resolve(opts.root, TransportLimits.SECRETS_FOLDER);
    const problems: ITransportProblem[] = [];

    const warn = (message: string): void => {
      problems.push({ level: TransportLevels.WARNING, name: entry.name, message });
    };

    for (const ref of refs) {
      const path = isAbsolute(ref.file) ? ref.file : resolve(opts.root, ref.file);
      const inside = !relative(folder, path).startsWith('..') && relative(folder, path) !== '';

      if (ref.isSecret && !inside) {
        warn(`${ref.file} is outside ${TransportLimits.SECRETS_FOLDER}/`);
      }

      const stat = Fallback.of({ read: () => lstatSync(path), orElse: undefined });

      if (stat === undefined) {
        warn(`${ref.file} does not exist`);
      } else if (!stat.isFile()) {
        warn(`${ref.file} is not a regular file (a link is refused)`);
      } else if (ref.isSecret && process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
        warn(`${ref.file} is readable by other users: chmod 600 it`);
      }
    }

    return problems;
  }
}
