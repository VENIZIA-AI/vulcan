import { resolve } from 'node:path';
import {
  EventConstants,
  EventFlags,
  EventSubcommands,
  EventTypes,
  RemovedFlowForms,
} from './common/index.ts';
import type { IEventItem } from './common/index.ts';
import { FlowSet } from './flow-set.ts';
import { EventSettings } from './settings.ts';
import { EventText } from './text.ts';

export type TFlagValues = Record<string, string>;

/** A flag that may be given again, and the order of the given ones matters: the lists of a flow line. */
export interface IListFlag {
  flag: string;
  value: string;
}

const LIST_FLAGS = new Set<string>([EventFlags.STEP, EventFlags.CHECK, EventFlags.APP]);
const BARE_MOVES = new Set<string>([EventFlags.TOP, EventFlags.END]);

/** The arguments of `vulcan event` and `vulcan flow`: the flags read, checked, and the folder they name. */
export class EventCommandArgs {
  static readonly SET_LIST_FLAGS = new Set<string>([
    ...LIST_FLAGS,
    EventFlags.DONE,
    EventFlags.DROP,
    EventFlags.OPEN,
  ]);

  /** The first of `--context` and `--next` that is given and blank. */
  static blankFlag(opts: { values: TFlagValues }): string | undefined {
    return [EventFlags.CONTEXT, EventFlags.NEXT].find(
      (flag) => opts.values[flag] !== undefined && opts.values[flag].trim() === '',
    );
  }

  /** What replaces a removed command or flag the arguments name; `undefined` when none does. */
  static removedOf(opts: { subcommand: string | undefined; args: string[] }): string | undefined {
    if (opts.subcommand !== EventSubcommands.ADD) {
      return undefined;
    }

    const isFlow = opts.args[opts.args.indexOf(EventFlags.TYPE) + 1] === EventTypes.FLOW;
    const flag = opts.args.find(
      (arg) => Object.hasOwn(RemovedFlowForms.OF, arg) && (arg !== EventFlags.FLOW || isFlow),
    );

    return flag === undefined
      ? undefined
      : `${flag} is gone${flag === EventFlags.FLOW ? ' from flow add' : ''}, use: ${RemovedFlowForms.OF[flag]}`;
  }

  /** Flags with a value, and `--json`; `undefined` for anything else (the router has already refused unknown flags). */
  static parse(opts: {
    args: string[];
    /** `set` takes several of each of its list flags, and its moves. */
    isSet: boolean;
  }): { values: TFlagValues; lists: IListFlag[]; json: boolean } | undefined {
    const values: TFlagValues = {};
    const lists: IListFlag[] = [];
    let json = false;

    for (let index = 0; index < opts.args.length; index++) {
      const arg = opts.args[index];

      if (arg === EventFlags.JSON) {
        json = true;
        continue;
      }

      if (opts.isSet && BARE_MOVES.has(arg)) {
        values[arg] = '';
        continue;
      }

      const value = opts.args[index + 1];
      const isList =
        LIST_FLAGS.has(arg) || (opts.isSet && EventCommandArgs.SET_LIST_FLAGS.has(arg));

      if (
        !arg.startsWith('--') ||
        value === undefined ||
        (!isList && Object.hasOwn(values, arg)) ||
        (isList && EventFlags.KNOWN.has(value))
      ) {
        return undefined;
      }

      if (isList) {
        lists.push({ flag: arg, value });
      } else {
        values[arg] = value;
      }

      index++;
    }

    return { values, lists, json };
  }

  /** The folder to use: `--dir`, else the manifest's `events.dir`, else the project's own. */
  static dirOf(opts: { cwd: string; values: TFlagValues }): string {
    return EventSettings.dirOf({
      root: EventSettings.rootOf({ cwd: opts.cwd }),
      ...(opts.values[EventFlags.DIR] === undefined
        ? {}
        : { dir: resolve(opts.cwd, opts.values[EventFlags.DIR]) }),
    });
  }

  /**
   * The lists of a flow line from the flags, in the order given, and the due date. They belong to a flow line only; a text
   * that is empty or over its limit, too many of them, or a due date that is not a day, is refused (the other texts are
   * cut, but a list an agent restates in full must not lose a word without a word said).
   */
  static itemsOf(opts: {
    lists: IListFlag[];
    due: string | undefined;
    isFlow: boolean;
  }):
    | { ok: true; steps: IEventItem[]; checks: IEventItem[]; apps: string[] }
    | { ok: false; message: string } {
    const steps: IEventItem[] = [];
    const checks: IEventItem[] = [];
    const apps: string[] = [];

    if (!opts.isFlow && (opts.lists.length > 0 || opts.due !== undefined)) {
      return {
        ok: false,
        message: `${[...LIST_FLAGS, EventFlags.DUE].join(', ')} belong to a flow line only`,
      };
    }

    for (const { flag, value } of opts.lists) {
      const isApp = flag === EventFlags.APP;
      const max = isApp ? EventConstants.APP_TEXT_MAX : EventConstants.ITEM_TEXT_MAX;

      // The text as it will be kept: a text of control characters only is as empty as a blank one.
      if (
        EventText.oneLine({ text: value, max }) === '' ||
        FlowSet.lengthOf({ text: value }) > max
      ) {
        return { ok: false, message: `${flag} needs a text of 1 to ${max} characters` };
      }

      if (flag === EventFlags.STEP) {
        steps.push({ text: value, done: false });
      } else if (flag === EventFlags.CHECK) {
        checks.push({ text: value, done: false });
      } else {
        apps.push(value);
      }
    }

    for (const [flag, count, limit] of [
      [EventFlags.STEP, steps.length, EventConstants.ITEM_COUNT_MAX],
      [EventFlags.CHECK, checks.length, EventConstants.ITEM_COUNT_MAX],
      [EventFlags.APP, apps.length, EventConstants.APP_COUNT_MAX],
    ] as const) {
      if (count > limit) {
        return { ok: false, message: `at most ${limit} of ${flag}, got ${count}` };
      }
    }

    if (opts.due !== undefined && !EventText.isDay({ value: opts.due })) {
      return {
        ok: false,
        message: `${EventFlags.DUE} must be a day such as 2026-11-08, got '${opts.due}'`,
      };
    }

    return { ok: true, steps, checks, apps };
  }
}
