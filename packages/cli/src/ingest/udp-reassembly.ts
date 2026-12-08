import { UdpConstants } from '../transports/constants.ts';
import type { IUdpPart } from '../transports/types.ts';
import { IngestUdpLimits, PartAnswers } from './constants.ts';
import type { TPartAnswer } from './types.ts';

interface IOpenEvent {
  id: string;
  project: string;
  seq: number;
  of: number;
  round: number;
  parts: Map<number, Buffer>;
  /** The batch of the last part, waiting for the others. */
  held: number | undefined;
  /** When the last part came. */
  at: number;
}

const DATA = /^[A-Za-z0-9+/]*={0,2}$/;

/** The reassembly of one session as the protocol asks of a server. */
export class UdpReassembly {
  line: string | undefined;
  /** The batch of a last part that was held, once its event is whole. */
  released: number | undefined;

  private open: IOpenEvent | undefined;
  /** The event last completed, until it is committed or revoked. */
  private completed: IOpenEvent | undefined;
  /** The last events stored or refused whole: their late parts open nothing. */
  private readonly committed = new Set<string>();
  /** A dropped event with the round that was lost: only a later round starts it afresh. Only the latest are kept. */
  private readonly dropped = new Map<string, number>();

  feed(opts: { part: IUdpPart; batch: number; now?: number }): TPartAnswer {
    const { part, batch, now = 0 } = opts;
    const bytes = UdpReassembly.bytesOf({ part });

    this.released = undefined;

    if (bytes === undefined) {
      return PartAnswers.IGNORED;
    }

    const key = UdpReassembly.keyOf(part);

    // The timeout runs from the last new part received: a copy of one already there puts nothing off.
    if (this.open !== undefined && now - this.open.at > IngestUdpLimits.REASSEMBLY_MS) {
      this.drop();
    }

    if (this.committed.has(key)) {
      return PartAnswers.BUFFERED;
    }

    if (part.round <= (this.dropped.get(key) ?? 0)) {
      return PartAnswers.LOST;
    }

    // A round replaced by a later one is dropped like any other, so its late parts open nothing.
    if (
      this.open !== undefined &&
      UdpReassembly.keyOf(this.open) === key &&
      part.round > this.open.round
    ) {
      this.drop();
    }

    this.open ??= { ...part, parts: new Map(), held: undefined, at: now };

    const { open } = this;

    if (UdpReassembly.keyOf(open) !== key) {
      return PartAnswers.IGNORED;
    }

    if (part.round < open.round) {
      return PartAnswers.LOST;
    }

    const had = open.parts.get(part.index);

    if (part.of !== open.of || part.seq !== open.seq || (had !== undefined && !had.equals(bytes))) {
      this.drop();

      return PartAnswers.LOST;
    }

    if (had === undefined) {
      open.parts.set(part.index, bytes);
      open.at = now;
    }

    if (open.parts.size === open.of) {
      this.line = Buffer.concat(
        Array.from({ length: open.of }, (_, at) => open.parts.get(at + 1) ?? Buffer.alloc(0)),
      ).toString('utf8');
      UdpReassembly.remember({ in: this.committed, key: UdpReassembly.keyOf(open) });
      this.released = open.held;
      this.completed = open;
      this.open = undefined;

      return PartAnswers.COMPLETE;
    }

    if (part.index !== part.of) {
      return PartAnswers.BUFFERED;
    }

    open.held ??= batch;

    return PartAnswers.HELD;
  }

  /** The event just completed is stored or refused: its bytes are let go. */
  settle(): void {
    this.completed = undefined;
    this.line = undefined;
  }

  /**
   * The commit of the event just completed failed: it is not stored, so it is forgotten as such and dropped with its round.
   * A re-send of a part is then `lost`, and the next round sends every part.
   */
  revoke(): void {
    if (this.completed === undefined) {
      return;
    }

    this.committed.delete(UdpReassembly.keyOf(this.completed));
    this.open = this.completed;
    this.settle();
    this.released = undefined;
    this.drop();
  }

  /** The store took nothing of the event just completed and said why: nothing of it is kept, as stored or as lost. */
  forget(): void {
    if (this.completed !== undefined) {
      this.committed.delete(UdpReassembly.keyOf(this.completed));
      this.released = undefined;
      this.settle();
    }
  }

  /** What a timeout or a rotation does with the event on the way. */
  drop(): void {
    if (this.open !== undefined) {
      const key = UdpReassembly.keyOf(this.open);

      UdpReassembly.remember({ in: this.dropped, key });
      this.dropped.set(key, this.open.round);
      this.open = undefined;
    }
  }

  get isOpen(): boolean {
    return this.open !== undefined;
  }

  /** One project must not stand for another: an event is its project and its id. */
  static keyOf(opts: { project: string; id: string }): string {
    return `${opts.project} ${opts.id}`;
  }

  /** Makes room for `key`, so that only the latest are kept. */
  private static remember(opts: { in: Set<string> | Map<string, number>; key: string }): void {
    opts.in.delete(opts.key);

    const [oldest] = opts.in.keys();

    if (opts.in.size >= IngestUdpLimits.REMEMBERED && oldest !== undefined) {
      opts.in.delete(oldest);
    }

    if (opts.in instanceof Set) {
      opts.in.add(opts.key);
    }
  }

  private static bytesOf(opts: { part: IUdpPart }): Buffer | undefined {
    const { index, of, round, seq, data, project, id } = opts.part;

    if (
      !UdpConstants.PART_PROJECT.test(project) ||
      !UdpConstants.PART_ID.test(id) ||
      ![index, of, round, seq].every(Number.isSafeInteger) ||
      round < 1 ||
      of < 2 ||
      of > UdpConstants.MAX_PARTS ||
      index < 1 ||
      index > of ||
      !DATA.test(data)
    ) {
      return undefined;
    }

    const bytes = Buffer.from(data, 'base64');
    const isRightLength =
      index === of
        ? bytes.length >= 1 && bytes.length <= UdpConstants.PART_BYTES
        : bytes.length === UdpConstants.PART_BYTES;

    return isRightLength && bytes.toString('base64') === data ? bytes : undefined;
  }
}
