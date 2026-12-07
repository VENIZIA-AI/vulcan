import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** The 12 hours a live check stamps itself for. */
const STAMP_MS = 12 * 60 * 60 * 1000;

export type TSpend = 'yes' | 'again' | undefined;

/** What the live target does on this run: go, or say why not and with which exit code. */
export interface IParityGate {
  isGo: boolean;
  exitCode: number;
  message: string;
}

/** The guard of a live run: it needs `SPEND=yes`, and a second run inside 12 hours needs `SPEND=again`. Never from CI. */
export class ParityGate {
  /** `yes`, `again` or nothing; any other value is nothing. */
  static spendOf(opts: { value: string | undefined }): TSpend {
    return opts.value === 'yes' || opts.value === 'again' ? opts.value : undefined;
  }

  static decide(opts: {
    spend: TSpend;
    stamp: string;
    now: number;
    isCi: boolean;
    plan: string;
  }): IParityGate {
    if (opts.isCi) {
      return { isGo: false, exitCode: 2, message: 'a live parity check never runs from CI' };
    }

    if (opts.spend === undefined) {
      return {
        isGo: false,
        exitCode: 2,
        message: `${opts.plan}\nnothing was run: this calls a model; run again with SPEND=yes`,
      };
    }

    const last = ParityGate.stampedAt({ stamp: opts.stamp });

    if (last !== undefined && opts.now - last < STAMP_MS && opts.spend !== 'again') {
      return {
        isGo: false,
        exitCode: 2,
        message: `a live check ran ${Math.round((opts.now - last) / 60_000)} minutes ago (stamp ${opts.stamp}); a second one inside 12 hours needs SPEND=again`,
      };
    }

    return { isGo: true, exitCode: 0, message: opts.plan };
  }

  /** The time the last live run began, from the stamp; `undefined` when there is none or it is not a time. */
  static stampedAt(opts: { stamp: string }): number | undefined {
    if (!existsSync(opts.stamp)) {
      return undefined;
    }

    const time = Number(readFileSync(opts.stamp, 'utf8').trim());

    return Number.isFinite(time) ? time : undefined;
  }

  static writeStamp(opts: { stamp: string; now: number }): void {
    mkdirSync(dirname(opts.stamp), { recursive: true });
    writeFileSync(opts.stamp, `${opts.now}\n`);
  }
}
