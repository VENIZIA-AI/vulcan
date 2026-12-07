import { z } from 'zod';
import { UdpConstants } from '../transports/constants.ts';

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

/**
 * The EVENTS payload of a client, whole events or one part of a long one, as `UdpBatchLedger.receive` takes it. A listener
 * reads every payload through this and drops what it refuses.
 */
export const UdpEventsSchema = z
  .object({
    v: z.literal(UdpConstants.VERSION),
    origin: z.string().regex(/^[0-9a-f]{16}$/),
    batch: OrdinalSchema,
    events: EventsSchema.optional(),
    part: PartSchema.optional(),
  })
  .refine((body) => (body.events === undefined) !== (body.part === undefined))
  .transform(({ origin, batch, events, part }) => ({
    origin,
    batch,
    unit: part === undefined ? { events: events ?? [] } : { part },
  }));
