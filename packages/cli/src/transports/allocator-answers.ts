import { z } from 'zod';
import { EventConstants } from '../events/common/index.ts';
import { FlowAliases } from '../events/flow-aliases.ts';

/** The 200 of a register call. */
const RegisterAnswerSchema = z.object({
  v: z.literal(1),
  status: z.literal(200),
  taken: z.array(z.number().int()),
  aliased: z.array(z.object({ from: z.string(), to: z.string() })),
});

/** The 200 or 409 of an allocate call. */
const FlowAnswerSchema = z.object({
  v: z.literal(1),
  status: z.union([z.literal(200), z.literal(409)]),
  id: z.string(),
});

/** A number of this call that the server moves to another id. */
export interface IMovedNumber {
  number: number;
  from: string;
  to: string;
}

export interface IRegisterAnswer {
  taken: number[];
  aliased: IMovedNumber[];
}

/** What the allocating server may say. Anything else is a call that failed: a proxy's page marks nothing. */
export class AllocatorAnswers {
  /** The register answer, when every part of it speaks of a number that was sent and of this project. */
  static register(opts: {
    body: unknown;
    key: string;
    sent: number[];
  }): IRegisterAnswer | undefined {
    const read = RegisterAnswerSchema.safeParse(opts.body);

    if (!read.success) {
      return undefined;
    }

    const { taken } = read.data;
    const numbers = new Map(
      opts.sent.map((number) => {
        return [`${EventConstants.FLOW_PREFIX}-${opts.key}-${number}`, number];
      }),
    );
    const aliased = read.data.aliased.flatMap(({ from, to }) => {
      const number = numbers.get(from);

      return number !== undefined &&
        !taken.includes(number) &&
        FlowAliases.isPair({ from, to, project: opts.key })
        ? [{ number, from, to }]
        : [];
    });

    if (aliased.length !== read.data.aliased.length) {
      return undefined;
    }

    return taken.every((number) => {
      return opts.sent.includes(number);
    })
      ? { taken, aliased }
      : undefined;
  }

  /** The numbered id of this project the answer gives. A 409 has the body of a 200, so its `status` may say either. */
  static flow(opts: { body: unknown; key: string }): string | undefined {
    const read = FlowAnswerSchema.safeParse(opts.body);

    if (!read.success) {
      return undefined;
    }

    const { id } = read.data;

    return id.startsWith(`${EventConstants.FLOW_PREFIX}-${opts.key}-`) &&
      FlowAliases.isNumber({ id })
      ? id
      : undefined;
  }
}
