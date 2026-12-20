import { NetworkTLSTCPServer } from '@venizia/ignis-helpers';
import { TransportLimits } from '@venizia/vulcan/ingest';
import type { Database } from 'bun:sqlite';
import type { Socket } from 'node:net';
import { IngestAddress } from './address.ts';
import type { IngestBatches } from './batches.ts';
import { IngestConstants } from './constants.ts';
import { IngestTcpPeer } from './tcp-peer.ts';
import type { ITcpShared } from './tcp-peer.ts';
import { IngestTlsFile } from './tls-file.ts';
import type { IIngestTcpConfig } from './types.ts';

/** The bounds of a listener; default those of `IngestConstants`. */
export interface ITcpLimits {
  handshakeMs?: number;
  authMs?: number;
  frameMs?: number;
  lingerMs?: number;
  lifeMs?: number;
  connections?: number;
  perToken?: number;
}

/**
 * The tcp listener of an ingest server: TLS 1.3 here, no proxy. A source holds only so many connections, counted from before the
 * handshake; no connection outlives `lifeMs`, and one with no token by `authMs` is told to try again.
 */
export class IngestTcp {
  private server: NetworkTLSTCPServer | undefined;
  private isClosed = false;
  private readonly shared: ITcpShared;
  private readonly peers = new Map<string, IngestTcpPeer>();
  /** Every connection, also one still in its handshake, which the server below does not know yet. */
  private readonly sockets = new Set<Socket>();
  private readonly sources = new Map<string, number>();
  /** The connections still in their handshake. Bun hands the same socket to `connection` and to `secureConnection`. */
  private readonly shaking = new Map<Socket, ReturnType<typeof setTimeout>>();
  /** Settled by the server, or by a close that comes first. */
  private readonly ready = Promise.withResolvers<void>();

  constructor(
    private readonly opts: {
      config: IIngestTcpConfig;
      db: Database;
      batches: IngestBatches;
      limits?: ITcpLimits;
    },
  ) {
    this.shared = {
      db: opts.db,
      batches: opts.batches,
      held: new Map(),
      perToken: opts.limits?.perToken ?? IngestConstants.MAX_READING_PER_TOKEN,
    };
  }

  /** The port it listens on; 0 when it was closed before. */
  async listen(): Promise<number> {
    if (this.isClosed) {
      return 0;
    }

    const { config, limits = {} } = this.opts;
    const { ready } = this;
    const clientCa =
      config.clientCa === undefined
        ? undefined
        : IngestTlsFile.certificate({ file: config.clientCa });
    const server = new NetworkTLSTCPServer({
      identifier: 'ingest-tcp',
      serverOptions: {
        cert: IngestTlsFile.certificate({ file: config.certificate }),
        key: IngestTlsFile.key({ file: config.key }),
        minVersion: TransportLimits.TLS_FLOOR.NAME,
        ...(clientCa === undefined
          ? {}
          : { ca: clientCa, requestCert: true, rejectUnauthorized: true }),
      },
      listenOptions: { host: config.host, port: config.port },
      authenticateOptions: { required: false },
      onClientConnected: ({ id, socket }) => {
        return this.connected({ id, socket });
      },
      onClientData: ({ id, data }) => {
        return this.peers.get(id)?.take(Buffer.isBuffer(data) ? data : Buffer.from(data));
      },
      onClientClose: ({ id }) => {
        this.peers.get(id)?.release();
        this.peers.delete(id);
      },
      onServerReady: () => {
        return ready.resolve();
      },
      onServerError: ({ error }) => {
        return ready.reject(error);
      },
    });
    const inner = server.getServer();

    inner.maxConnections = limits.connections ?? IngestConstants.TCP_CONNECTIONS;
    inner.on('connection', (socket: Socket) => {
      return this.admit({ socket });
    });
    this.server = server;

    await ready.promise;

    if (this.isClosed) {
      return 0;
    }

    const address = inner.address();

    return typeof address === 'object' && address !== null ? address.port : config.port;
  }

  /** What it holds now: the connections, the sources they come from and the tokens they showed. */
  counts(): { sockets: number; sources: number; tokens: number } {
    return {
      sockets: this.sockets.size,
      sources: this.sources.size,
      tokens: this.shared.held.size,
    };
  }

  async close(): Promise<void> {
    this.isClosed = true;
    this.ready.resolve();

    for (const socket of this.sockets) {
      socket.destroy();
    }

    const { server } = this;

    this.server = undefined;
    await server?.shutdown();
  }

  private admit(opts: { socket: Socket }): void {
    const { socket } = opts;
    const { remoteAddress } = socket;

    // Reset before it was seen here: there is no source to count.
    if (remoteAddress === undefined || socket.destroyed) {
      socket.destroy();

      return;
    }

    const source = IngestAddress.sourceOf({ address: remoteAddress });
    const held = this.sources.get(source) ?? 0;

    if (held >= this.opts.config.perSource) {
      socket.destroy();

      return;
    }

    const life = setTimeout(() => {
      return socket.destroy();
    }, this.opts.limits?.lifeMs ?? IngestConstants.TCP_LIFE_MS);

    // Bun takes the `handshakeTimeout` of `node:tls` and does not keep it.
    this.shaking.set(
      socket,
      setTimeout(() => {
        return socket.destroy();
      }, this.opts.limits?.handshakeMs ?? IngestConstants.TCP_HANDSHAKE_MS),
    );
    this.sources.set(source, held + 1);
    this.sockets.add(socket);
    socket.once('close', () => {
      const left = (this.sources.get(source) ?? 1) - 1;

      clearTimeout(life);
      this.shaken({ socket });
      this.sockets.delete(socket);

      if (left === 0) {
        this.sources.delete(source);
      } else {
        this.sources.set(source, left);
      }
    });
  }

  /** The handshake is done. */
  private connected(opts: { id: string; socket: Socket }): void {
    const { id, socket } = opts;

    this.shaken({ socket });

    const peer: IngestTcpPeer = new IngestTcpPeer({
      ...this.shared,
      frameMs: this.opts.limits?.frameMs ?? IngestConstants.BODY_MS,
      write: (frame) => {
        socket.write(frame);

        // A peer that sends and never reads would have the answers pile up here.
        if (socket.writableLength > TransportLimits.MAX_ANSWER_BYTES) {
          peer.release();
          socket.destroy();
        }
      },
      end: () => {
        return this.end({ socket });
      },
    });
    const late = setTimeout(() => {
      return peer.late();
    }, this.opts.limits?.authMs ?? IngestConstants.TCP_AUTH_MS);

    socket.once('close', () => {
      return clearTimeout(late);
    });
    this.peers.set(id, peer);
  }

  /**
   * Closes after what was written is sent, and cuts the connection soon after: a client that never closes its side would hold
   * its places. Not at once, which would lose the answer of a client still sending.
   */
  private end(opts: { socket: Socket }): void {
    const { socket } = opts;

    socket.end();

    const cut = setTimeout(() => {
      return socket.destroy();
    }, this.opts.limits?.lingerMs ?? IngestConstants.TCP_LINGER_MS);

    socket.once('close', () => {
      return clearTimeout(cut);
    });
  }

  private shaken(opts: { socket: Socket }): void {
    clearTimeout(this.shaking.get(opts.socket));
    this.shaking.delete(opts.socket);
  }
}
