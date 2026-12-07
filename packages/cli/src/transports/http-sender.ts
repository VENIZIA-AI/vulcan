import { BatchAck } from './batch-ack.ts';
import type { IShipBatch } from './batch-ack.ts';
import { ShipStatuses, ShipperConstants, TransportLimits } from './constants.ts';
import { ServerPins } from './server-pins.ts';
import type { IShipRow, IShipSender, TShipOutcome } from './types.ts';

/** What an http shipper needs: the address, the secrets already read, how the server is trusted, and the wait. */
export interface IHttpSenderOptions {
  url: string;
  origin: string;
  timeoutMs: number;
  /** The bearer token, read by the caller; sent only to `url`. */
  token?: string;
  tls: {
    /** The text of the CA file trusted instead of the system's. */
    ca?: string;
    /** sha256 of the SPKI DER of the leaf certificate, hex; the connection fails when none matches. */
    pins?: string[];
    /** The text of the client certificate and its key. */
    cert?: string;
    key?: string;
  };
  /** A test replaces the network. */
  fetcher?: (url: string, init: BunFetchRequestInit) => Promise<Response>;
}

/** Posts a batch to an http(s) address and reads the ack of the contract: one request is one batch, with no state on the server. */
export class HttpSender implements IShipSender {
  private batch = 0;

  constructor(private readonly opts: IHttpSenderOptions) {}

  async send(opts: { rows: IShipRow[] }): Promise<TShipOutcome> {
    const batch = BatchAck.of(opts);

    if (batch.events.length === 0) {
      return { status: ShipStatuses.SENT, ackedSeq: batch.last, dead: batch.dead };
    }

    this.batch += 1;

    const sent = this.batch;
    const response = await this.post({
      body: JSON.stringify({ v: 1, origin: this.opts.origin, batch: sent, events: batch.events }),
    });

    if ('outcome' in response) {
      return response.outcome;
    }

    return this.read({ response: response.response, sent, batch });
  }

  /** One request to another address of the same server, with the same token and trust; the body of a 200 or 409 comes back. */
  async call(opts: {
    url: string;
    body: unknown;
    timeoutMs: number;
  }): Promise<{ status: number; body: unknown } | { error: string }> {
    const sent = await this.post({ ...opts, body: JSON.stringify(opts.body) });

    if ('outcome' in sent) {
      return { error: 'error' in sent.outcome ? sent.outcome.error : 'no answer' };
    }

    const { status } = sent.response;

    if (status !== 200 && status !== 409) {
      return { status, body: undefined };
    }

    const body = await HttpSender.json({ response: sent.response });

    return { status, body };
  }

  private async post(opts: {
    body: string;
    url?: string;
    timeoutMs?: number;
  }): Promise<{ response: Response } | { outcome: TShipOutcome }> {
    const { token, tls } = this.opts;
    const pins = tls.pins ?? [];
    const floor = { minVersion: TransportLimits.TLS_MIN_VERSION };
    let isPinWrong = false;

    try {
      const response = await (this.opts.fetcher ?? fetch)(opts.url ?? this.opts.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        },
        body: opts.body,
        // The token must never follow a redirect to another host.
        redirect: 'error',
        signal: AbortSignal.timeout(opts.timeoutMs ?? this.opts.timeoutMs),
        tls: {
          // Said here, or `NODE_TLS_REJECT_UNAUTHORIZED=0` in the environment turns verification and the pin check off.
          rejectUnauthorized: true,
          ...floor,
          ...(tls.ca === undefined ? {} : { ca: tls.ca }),
          ...(tls.cert === undefined ? {} : { cert: tls.cert }),
          ...(tls.key === undefined ? {} : { key: tls.key }),
          ...(pins.length === 0
            ? {}
            : {
                checkServerIdentity: ServerPins.check({
                  pins,
                  onMismatch: () => {
                    isPinWrong = true;
                  },
                }),
              }),
        },
      });

      return { response };
    } catch (error) {
      const text = this.redact({ text: error instanceof Error ? error.message : String(error) });

      return {
        outcome: isPinWrong
          ? {
              status: ShipStatuses.HALT,
              error: 'the certificate of the server matches none of the pins',
            }
          : { status: ShipStatuses.RETRY, error: text },
      };
    }
  }

  private async read(opts: {
    response: Response;
    sent: number;
    batch: IShipBatch;
  }): Promise<TShipOutcome> {
    const { status } = opts.response;

    if (status === 200) {
      const body = await HttpSender.json({ response: opts.response });

      return BatchAck.taken({ body, sent: opts.sent, batch: opts.batch });
    }

    // Nothing of the body is kept: it is the server's text and may echo what was sent.
    await opts.response.body?.cancel();

    return BatchAck.refused({
      status,
      said: `HTTP ${status}`,
      ...(status === 429 ? HttpSender.waitOf({ response: opts.response }) : {}),
    });
  }

  /** The body as JSON, read up to the limit; a body that is longer, none or unreadable comes back as something no ack is. */
  private static async json(opts: { response: Response }): Promise<unknown> {
    const reader = opts.response.body?.getReader();

    if (reader === undefined) {
      return undefined;
    }

    const chunks: Uint8Array[] = [];
    let size = 0;

    try {
      for (;;) {
        // oxlint-disable-next-line no-await-in-loop -- one chunk at a time, so a long answer is dropped early
        const { done, value } = await reader.read();

        if (done) {
          const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));

          return body;
        }

        size += value.byteLength;

        if (size > TransportLimits.MAX_ANSWER_BYTES) {
          // oxlint-disable-next-line no-await-in-loop -- the last step of the loop
          await reader.cancel();

          return undefined;
        }

        chunks.push(value);
      }
    } catch (error) {
      return { unreadable: String(error) };
    }
  }

  /** `Retry-After` in seconds, capped; an unreadable value is left to the backoff. */
  private static waitOf(opts: { response: Response }): { retryMs?: number } {
    const seconds = Number(opts.response.headers.get('retry-after'));

    return Number.isFinite(seconds) && seconds > 0
      ? {
          retryMs: Math.min(
            Math.max(seconds * 1000, TransportLimits.RETRY_AFTER_MIN_MS),
            ShipperConstants.BACKOFF_CAP_MS,
          ),
        }
      : {};
  }

  private redact(opts: { text: string }): string {
    const { token } = this.opts;

    return (token === undefined ? opts.text : opts.text.split(token).join('[token]')).slice(0, 200);
  }
}
