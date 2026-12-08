import type { Database } from 'bun:sqlite';
import { readFileSync, statSync } from 'node:fs';
import type { Socket } from 'node:net';
import { NetworkTlsTcpServer } from '@venizia/ignis-helpers';
import { getError } from '@venizia/ignis-helpers/core';
import { TransportLimits } from '@venizia/vulcan/ingest';
import type { IngestBatches } from './batches.ts';
import { IngestConstants } from './constants.ts';
import { IngestTcpPeer } from './tcp-peer.ts';
import type { ITcpShared } from './tcp-peer.ts';
import type { IIngestTcpConfig } from './types.ts';

/** The bounds of a listener; default those of `IngestConstants`. */
export interface ITcpLimits {
  handshakeMs?: number;
  authMs?: number;
  frameMs?: number;
  lifeMs?: number;
  connections?: number;
  perToken?: number;
}

/**
 * The tcp listener of an ingest server: TLS 1.3 here, no proxy. A source holds only so many connections, counted from before the
 * handshake; no connection outlives `lifeMs`, and one with no token by `authMs` is told to try again.
 */
export class IngestTcp {
  private server: NetworkTlsTcpServer | undefined;
  private isClosed = false;
  private readonly shared: ITcpShared;
  private readonly peers = new Map<string, IngestTcpPeer>();
  /** Every connection, also one still in its handshake, which the server below does not know yet. */
  private readonly sockets = new Set<Socket>();
  private readonly sources = new Map<string, number>();
  /** The connections still in their handshake, by address and port. */
  private readonly shaking = new Map<string, ReturnType<typeof setTimeout>>();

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
    const ready = Promise.withResolvers<void>();
    const clientCa =
      config.clientCa === undefined ? undefined : readFileSync(config.clientCa, 'utf8');
    const server = new NetworkTlsTcpServer({
      identifier: 'ingest-tcp',
      serverOptions: {
        cert: readFileSync(config.certificate, 'utf8'),
        key: IngestTcp.keyOf({ file: config.key }),
        minVersion: TransportLimits.TLS_FLOOR.NAME,
        ...(clientCa === undefined
          ? {}
          : { ca: clientCa, requestCert: true, rejectUnauthorized: true }),
      },
      listenOptions: { host: config.host, port: config.port },
      authenticateOptions: { required: false },
      onClientConnected: ({ id, socket }) => this.connected({ id, socket }),
      onClientData: ({ id, data }) => this.peers.get(id)?.take(Buffer.from(data)),
      onClientClose: ({ id }) => {
        this.peers.get(id)?.release();
        this.peers.delete(id);
      },
      onServerReady: () => ready.resolve(),
      onServerError: ({ error }) => ready.reject(error),
    });
    const inner = server.getServer();

    inner.maxConnections = limits.connections ?? IngestConstants.TCP_CONNECTIONS;
    inner.on('connection', (socket: Socket) => this.admit({ socket }));
    this.server = server;

    await ready.promise;

    const address = inner.address();

    return typeof address === 'object' && address !== null ? address.port : config.port;
  }

  async close(): Promise<void> {
    this.isClosed = true;

    for (const socket of this.sockets) {
      socket.destroy();
    }

    const { server } = this;

    this.server = undefined;
    await server?.shutdown();
  }

  private admit(opts: { socket: Socket }): void {
    const { socket } = opts;
    const source = socket.remoteAddress ?? '';
    const held = this.sources.get(source) ?? 0;

    if (held >= this.opts.config.perSource) {
      socket.destroy();

      return;
    }

    const life = setTimeout(
      () => socket.destroy(),
      this.opts.limits?.lifeMs ?? IngestConstants.TCP_LIFE_MS,
    );

    // Bun takes the `handshakeTimeout` of `node:tls` and does not keep it.
    const peer = IngestTcp.peerOf({ socket });

    this.shaking.set(
      peer,
      setTimeout(
        () => socket.destroy(),
        this.opts.limits?.handshakeMs ?? IngestConstants.TCP_HANDSHAKE_MS,
      ),
    );
    this.sources.set(source, held + 1);
    this.sockets.add(socket);
    socket.once('close', () => {
      const left = (this.sources.get(source) ?? 1) - 1;

      clearTimeout(life);
      this.shaken({ peer });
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

    this.shaken({ peer: IngestTcp.peerOf({ socket }) });

    const peer = new IngestTcpPeer({
      ...this.shared,
      frameMs: this.opts.limits?.frameMs ?? IngestConstants.BODY_MS,
      write: (frame) => {
        socket.write(frame);

        // A peer that sends and never reads would have the answers pile up here.
        if (socket.writableLength > TransportLimits.MAX_ANSWER_BYTES) {
          socket.destroy();
        }
      },
      end: () => socket.end(),
    });
    const late = setTimeout(
      () => peer.late(),
      this.opts.limits?.authMs ?? IngestConstants.TCP_AUTH_MS,
    );

    socket.once('close', () => clearTimeout(late));
    this.peers.set(id, peer);
  }

  private shaken(opts: { peer: string }): void {
    clearTimeout(this.shaking.get(opts.peer));
    this.shaking.delete(opts.peer);
  }

  private static peerOf(opts: { socket: Socket }): string {
    return `${opts.socket.remoteAddress} ${opts.socket.remotePort}`;
  }

  /** The private key of the certificate, closed to other users. A link is followed: certificate tools keep keys behind one. */
  private static keyOf(opts: { file: string }): string {
    const stat = statSync(opts.file);

    if (!stat.isFile()) {
      throw getError({ message: `${opts.file} is not a file` });
    }

    if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
      throw getError({ message: `${opts.file} is open to other users: chmod 600 ${opts.file}` });
    }

    return readFileSync(opts.file, 'utf8');
  }
}
