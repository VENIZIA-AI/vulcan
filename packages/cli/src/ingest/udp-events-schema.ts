import { z } from 'zod';
import { RecordValue } from '../common/record.ts';
import { UdpConstants } from '../transports/constants.ts';
import type { TUdpUnit } from '../transports/types.ts';

const SeqSchema = z.number().int().min(0);

const OrdinalSchema = z.number().int().positive();

const PartSchema = z.object({
  seq: SeqSchema,
  project: z.string().regex(UdpConstants.PART_PROJECT),
  id: z.string().regex(UdpConstants.PART_ID),
  index: OrdinalSchema,
  of: OrdinalSchema.min(2).max(UdpConstants.MAX_PARTS),
  round: OrdinalSchema,
  data: z.string(),
});

const EventsSchema = z
  .array(z.object({ seq: SeqSchema, event: z.unknown() }))
  .min(1)
  .max(UdpConstants.MAX_BATCH_EVENTS);

const BodySchema = z
  .object({
    origin: z.string().regex(/^[0-9a-f]{16}$/),
    batch: OrdinalSchema,
    events: EventsSchema.optional(),
    part: PartSchema.optional(),
  })
  .refine((body) => {
    return (body.events === undefined) !== (body.part === undefined);
  })
  .transform(({ origin, batch, events, part }) => {
    return {
      origin,
      batch,
      unit: part === undefined ? { events: events ?? [] } : { part },
    };
  });

/** The one reading of an EVENTS payload, for every listener. */
export class UdpEventsPayload {
  /**
   * The payload of a client as `UdpBatchLedger.receive` takes it, whole events or one part of a long one. The version is
   * read first: another one is answered `status` 426 under the batch number it named (0 when it named none), so the client
   * halts. `undefined` is a payload of this version that is not well formed: it gets no answer.
   */
  static read(opts: {
    body: unknown;
  }):
    | { origin: string; batch: number; unit: TUdpUnit }
    | { status: 426; supported: number[]; batch: number }
    | undefined {
    const { body } = opts;

    if (!RecordValue.isRecord(body)) {
      return undefined;
    }

    if (body['v'] !== UdpConstants.VERSION) {
      const named = OrdinalSchema.safeParse(body['batch']);

      return {
        status: 426,
        supported: [UdpConstants.VERSION],
        batch: named.success ? named.data : 0,
      };
    }

    return BodySchema.safeParse(body).data;
  }
}
