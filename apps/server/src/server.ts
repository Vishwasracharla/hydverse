import { createReadStream, statSync } from 'node:fs';
import { createServer as createSecure } from 'node:https';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@colyseus/core';
import { ROOM_NAME } from '@hydverse/protocol';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { IpLimiter } from './limits';
import { BridgeRoom, playerCount, roomCount, setDraining, stepTimes, type RoomConfig } from './room';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.bin': 'application/octet-stream', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.jpg': 'image/jpeg',
};

const HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  // Invite codes are in the address, so it is never passed on to other sites.
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'microphone=(self), camera=(), geolocation=()',
  'content-security-policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

/** Serves the built game, so a friend needs one address and one port. */
function serveFile(root: string, req: IncomingMessage, res: ServerResponse): void {
  let name: string;
  let versioned = false;
  try {
    const url = new URL(req.url ?? '/', 'http://x');
    name = decodeURIComponent(url.pathname);
    // The game asks for map files by the map's hash.
    versioned = name.startsWith('/assets/') || (name.startsWith('/maps/') && url.searchParams.has('v'));
  } catch {
    res.writeHead(400).end();
    return;
  }
  const file = path.join(root, name === '/' ? 'index.html' : name);
  const inside = file.startsWith(root + path.sep) && !name.includes('\0');
  const info = inside ? statSync(file, { throwIfNoEntry: false }) : undefined;
  if (!info?.isFile() || (req.method !== 'GET' && req.method !== 'HEAD')) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    return;
  }
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'content-length': info.size,
    ...HEADERS,
    'cache-control': versioned ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (req.method === 'HEAD') res.end();
  else createReadStream(file).pipe(res);
}

const ERROR_BYTES = 4096;
/** Takes a short crash note from a browser. Addresses are cut at the question mark, where invite codes live. */
function readError(req: IncomingMessage, res: ServerResponse, onError: (note: unknown) => void): void {
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (part: string) => {
    body += part;
    if (body.length > ERROR_BYTES) req.destroy();
  });
  req.on('error', () => {});
  req.on('end', () => {
    try {
      const { message, stack, build } = JSON.parse(body) as Record<string, unknown>;
      const clean = (text: unknown, most: number) => String(text ?? '').replace(/\?[^\s):]*/g, '').slice(0, most);
      onError({ build: clean(build, 40), message: clean(message, 300), stack: clean(stack, 2000) });
      res.writeHead(204).end();
    } catch {
      res.writeHead(400).end();
    }
  });
}

export interface ServerOptions extends RoomConfig {
  host: string;
  port: number;
  web?: string;
  tls?: { key: string; cert: string } | null;
  /** The only site allowed to use this server from a browser. Any site when missing. */
  origin?: string | null;
  /** True behind our own proxy, which adds the visitor's address */
  proxied?: boolean;
  /** Join attempts allowed from one address each minute. No limit when missing. */
  joinsPerMinute?: number;
  onClientError?: (note: unknown) => void;
}

export interface RunningServer {
  port: number;
  colyseus: Server;
  /** Everything sent to browsers so far, for load tests */
  bytesSent(): number;
  /** Tells everyone, waits, then stops. */
  close(warnSeconds?: number): Promise<void>;
}

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  BridgeRoom.config = options;
  setDraining(false);
  let closedBytes = 0;
  const sockets = new Set<Socket>();
  const http = options.tls ? createSecure(options.tls) : createServer();
  const colyseus = new Server({ transport: new WebSocketTransport({ server: http, maxPayload: 16_384 }), greet: false, gracefullyShutdown: false });
  http.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => {
      sockets.delete(socket);
      closedBytes += socket.bytesWritten;
    });
  });
  colyseus.define(ROOM_NAME, BridgeRoom);
  await colyseus.listen(options.port, options.host);

  const web = options.web ?? fileURLToPath(new URL('../../web/dist', import.meta.url));
  const rooms = http.listeners('request') as ((req: IncomingMessage, res: ServerResponse) => void)[];
  http.removeAllListeners('request');
  const joins = new IpLimiter(options.joinsPerMinute ?? Infinity);
  const errors = new IpLimiter(10);
  const visitor = (req: IncomingMessage) =>
    (options.proxied ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)!.trim() : '') || (req.socket.remoteAddress ?? '');
  const foreign = (req: IncomingMessage) => !!options.origin && !!req.headers.origin && req.headers.origin !== options.origin;
  const upgrades = http.listeners('upgrade') as ((...args: unknown[]) => void)[];
  http.removeAllListeners('upgrade');
  http.on('upgrade', (req: IncomingMessage, socket, head) => {
    if (foreign(req)) return void socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    for (const listener of upgrades) listener(req, socket, head);
  });
  let stopping = false;
  http.on('request', (req, res) => {
    if (req.url?.startsWith('/matchmake/')) {
      if (foreign(req)) return void res.writeHead(403).end();
      if (req.method === 'POST' && !joins.take(visitor(req))) {
        res.writeHead(429, { 'content-type': 'application/json' });
        return void res.end(JSON.stringify({ code: 429, error: 'Too many attempts. Wait a minute, then try again.' }));
      }
      for (const listener of rooms) listener(req, res);
    } else if (req.url === '/error' && req.method === 'POST') {
      if (foreign(req) || !errors.take(visitor(req))) return void res.writeHead(429).end();
      readError(req, res, (note) => options.onClientError?.(note));
    } else if (req.url === '/health') {
      res.writeHead(stopping ? 503 : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: !stopping, build: options.build, voice: options.voice?.running ?? false }));
    } else if (req.url === '/stats') {
      // For the operator. The public proxy does not pass this on.
      const sorted = [...stepTimes].sort((a, b) => a - b);
      const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
      res.writeHead(200, { 'content-type': 'application/json' });
      const cpu = process.cpuUsage();
      void (options.voice?.cpuSeconds() ?? Promise.resolve(0)).catch(() => 0).then((voiceCpu) => res.end(JSON.stringify({
        rooms: roomCount(), players: playerCount(), stepMsP95: Math.round(p95 * 1000) / 1000, stepMsMax: Math.round((sorted.at(-1) ?? 0) * 1000) / 1000,
        memoryMb: Math.round(process.memoryUsage().rss / 1e6), cpuSeconds: (cpu.user + cpu.system) / 1e6, voiceCpuSeconds: voiceCpu,
      })));
    } else {
      serveFile(web, req, res);
    }
  });
  const address = http.address();
  return {
    port: typeof address === 'object' && address ? address.port : options.port,
    colyseus,
    bytesSent: () => [...sockets].reduce((sum, s) => sum + s.bytesWritten, closedBytes),
    close: async (warnSeconds = 0) => {
      stopping = true;
      setDraining(true);
      if (warnSeconds && roomCount()) {
        for (const room of BridgeRoom.all) room.warn(`The server restarts in ${warnSeconds} seconds. This room will close.`);
        await new Promise((done) => setTimeout(done, warnSeconds * 1000));
      }
      await colyseus.gracefullyShutdown(false);
      options.voice?.close();
    },
  };
}
